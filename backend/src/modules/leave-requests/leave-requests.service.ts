import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { LeaveRequest, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Caller } from '../access/hours.service';
import { nameOf } from '../official-rates/official-rates.service';
import { LeaveService } from '../work-days/leave.service';
import { datesBetween } from '../work-days/plan';
import { canReach, personFor, reachOf, workPeople, personName, type Reach } from '../work-days/reach';
import type { ListQueryDto } from './leave-requests.dto';

const PAGE_SIZE = 30;

/** What the owner and managers do with requests. A manager only sees those of people of their own branches. */
@Injectable()
export class LeaveRequestsService {
  constructor(
    private prisma: PrismaService,
    private leave: LeaveService,
  ) {}

  /** For the menu. */
  async count(caller: Caller, tenantId: string) {
    const page = await this.prisma.leavePage.findUnique({ where: { tenantId }, select: { isOn: true } });
    if (!page?.isOn) return { isOn: false, waiting: 0 };
    return { isOn: true, waiting: await this.waiting(caller, tenantId) };
  }

  async waiting(caller: Caller, tenantId: string) {
    const reach = await reachOf(this.prisma, caller, tenantId);
    return this.prisma.leaveRequest.count({ where: { ...inReach(tenantId, reach), status: 'WAITING' } });
  }

  async list(caller: Caller, tenantId: string, { show, page = 1 }: ListQueryDto) {
    const reach = await reachOf(this.prisma, caller, tenantId);
    const isWaiting = show === 'waiting';
    const where: Prisma.LeaveRequestWhereInput = { ...inReach(tenantId, reach), ...(isWaiting && { status: 'WAITING' }) };
    const [total, rows] = await Promise.all([
      this.prisma.leaveRequest.count({ where }),
      this.prisma.leaveRequest.findMany({
        where,
        include: {
          kind: { select: { name: true } },
          leave: { select: { removedAt: true, removedByName: true } },
          member: { select: { firstName: true, lastName: true, gymMemberProfile: { select: { isStaff: true } } } },
        },
        // Who waits longest first
        orderBy: [{ createdAt: isWaiting ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
    return {
      total,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      requests: rows.map((r) => ({
        id: r.id, memberId: r.memberId, name: `${r.member.firstName} ${r.member.lastName}`.trim(), isStaff: !!r.member.gymMemberProfile?.isStaff,
        kind: r.kind.name, from: r.from, to: r.to, half: r.half, days: r.dayCount, note: r.note, status: r.status,
        askedAt: r.createdAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null, decidedBy: r.decidedByName, reason: r.declineReason,
        removed: r.leave?.removedAt ? { by: r.leave.removedByName, at: r.leave.removedAt.toISOString() } : null,
      })),
    };
  }

  /** What approving it would do now, not when it was asked: schedules, holidays, leave and locked pay can have changed. */
  async look(caller: Caller, tenantId: string, id: string) {
    const { request, reach } = await this.find(caller, tenantId, id);
    let problem: string | null = null;
    let found: Pick<Awaited<ReturnType<LeaveService['preview']>>, 'days' | 'dates' | 'balances' | 'warnings'> | null = null;
    try {
      await this.assertKind(tenantId, request);
      const { days, dates, balances, warnings } = await this.leave.preview(caller, tenantId, leaveOf(request));
      found = { days, dates, balances, warnings };
      await this.leave.assertOpen(tenantId, request.memberId, dates);
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      problem = e.message;
    }
    return {
      found, problem, askedDays: request.dayCount, seesAll: reach.all,
      others: await this.othersOff(tenantId, reach, request.memberId, found?.dates ?? datesBetween(request.from, request.to)),
    };
  }

  /** The normal leave and the answer, both or neither. `seen`: the days on the screen of who approves. */
  async approve(caller: Caller, tenantId: string, id: string, seen: string[]) {
    const { request } = await this.find(caller, tenantId, id);
    if (request.status !== 'WAITING') throw answered();
    await this.assertKind(tenantId, request);
    const now = await this.leave.preview(caller, tenantId, leaveOf(request));
    if (now.dates.join() !== [...seen].sort().join())
      throw new ConflictException({ statusCode: 409, code: 'DAYS_CHANGED', message: 'The working days changed. Look at the days again, then approve.' });
    await this.prisma.$transaction(
      async (tx) => {
        // First the request: a second approval, a decline or a cancel waits here and then finds it answered
        const { count } = await tx.leaveRequest.updateMany({
          where: { id, tenantId, status: 'WAITING' },
          data: { status: 'APPROVED', ...(await answerOf(tx, caller)) },
        });
        if (!count) throw answered();
        const leave = await this.leave.addIn(tx, caller, tenantId, leaveOf(request), now.dates);
        await tx.leaveRequest.update({ where: { id }, data: { leaveId: leave.id } });
      },
      { timeout: 20_000 },
    );
    return { approved: true, days: now.days };
  }

  async decline(caller: Caller, tenantId: string, id: string, reason: string) {
    await this.find(caller, tenantId, id);
    const { count } = await this.prisma.leaveRequest.updateMany({
      where: { id, tenantId, status: 'WAITING' },
      data: { status: 'DECLINED', declineReason: reason, ...(await answerOf(this.prisma, caller)) },
    });
    if (!count) throw answered();
    return { declined: true };
  }

  private async find(caller: Caller, tenantId: string, id: string): Promise<{ request: LeaveRequest; reach: Reach }> {
    const request = await this.prisma.leaveRequest.findFirst({ where: { id, tenantId } });
    if (!request) throw new NotFoundException('This request is no longer here');
    const reach = await reachOf(this.prisma, caller, tenantId);
    await personFor(this.prisma, tenantId, reach, request.memberId);
    return { request, reach };
  }

  private async assertKind(tenantId: string, { kindId }: LeaveRequest) {
    const kind = await this.prisma.leaveKind.findFirst({ where: { id: kindId, tenantId } });
    if (kind?.archivedAt)
      throw new BadRequestException(`"${kind.name}" was removed from the kinds of leave. Bring it back first, or decline this.`);
  }

  /** Who else has leave on these days, as far as this login may see them. */
  private async othersOff(tenantId: string, reach: Reach, memberId: string, dates: string[]) {
    const days = await this.prisma.leaveDay.findMany({
      where: { date: { in: dates }, memberId: { not: memberId }, leave: { tenantId } },
      orderBy: { date: 'asc' },
      select: { memberId: true, date: true },
    });
    const people = days.length ? await workPeople(this.prisma, tenantId, [...new Set(days.map((d) => d.memberId))]) : [];
    return people
      .filter((p) => canReach(reach, p.primaryBranchId))
      .map((p) => ({ name: personName(p), dates: days.filter((d) => d.memberId === p.userId).map((d) => d.date) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}

const answered = () => new ConflictException('This request was answered or cancelled already');

const answerOf = async (db: Prisma.TransactionClient, caller: Caller) => ({
  decidedAt: new Date(), decidedById: caller.id, decidedByName: await nameOf(db, caller.id),
});

const leaveOf = (r: LeaveRequest) => ({ memberId: r.memberId, kindId: r.kindId, from: r.from, to: r.to, half: r.half, note: r.note ?? undefined });

/** The same people as canReach(). */
const inReach = (tenantId: string, reach: Reach): Prisma.LeaveRequestWhereInput => ({
  tenantId,
  ...(!reach.all && { member: { gymMemberProfile: { primaryBranchId: { in: [...reach.branchIds] } } } }),
});
