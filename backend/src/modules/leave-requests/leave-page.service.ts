import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, OnModuleInit } from '@nestjs/common';
import type { LeavePage, Prisma } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import { LEAVE_PAGE_MINUTES, signLeavePageToken, verifyLeavePageToken } from '../../core/auth/auth-tokens';
import { EmailService } from '../../core/email/email.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { isPlaceStopped } from '../billing/place-stop';
import { todayInManila } from '../pay/pay-hours';
import { addDays } from '../pay/pay-periods';
import { hashKioskPinAsync, verifyKioskPinAsync } from '../sync/kiosk-pin';
import { LeaveService } from '../work-days/leave.service';
import { isStillHere, personName, workPeople, type WorkPerson } from '../work-days/reach';
import {
  blocked, codeKey, isWeakPin, LeavePageLimits, noPage, plainCode, plainOneTimeCode, signedOut, takeTry, wrongSignIn,
} from './leave-page-security';
import type { AskDto, SetPinDto, SignInDto } from './leave-requests.dto';

export const MAX_WAITING = 5;
/** Asking and cancelling again and again would send an email each time. */
const MAX_A_DAY = 10;
export const DAYS_AFTERWARDS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

interface SignedIn {
  page: LeavePage;
  person: WorkPerson;
}

/**
 * The page where people ask for leave without a login. Two things are needed: the link of the place, and an employee
 * code with its PIN. Everything here is about the one person who signed in: their own requests and leave, no hours,
 * no pay, nobody else.
 */
@Injectable()
export class LeavePageService implements OnModuleInit {
  /** Compared with when there is nothing to compare with, so that takes as long. */
  private nobodysHash: string;

  constructor(
    private prisma: PrismaService,
    private leave: LeaveService,
    private limits: LeavePageLimits,
    private email: EmailService,
  ) {}

  async onModuleInit() {
    this.nobodysHash = await hashKioskPinAsync(randomBytes(16).toString('hex'));
  }

  /** Before signing in: only whose page it is. */
  async place(link: string) {
    const { tenantId } = await this.openPage(link);
    const { name } = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } });
    return { placeName: name };
  }

  async signIn(link: string, address: string, body: SignInDto) {
    const page = await this.openPage(link);
    const access = await this.prove(page, address, body.code, 'pinHash', body.pin);
    return this.tokenFor(page, access);
  }

  /** The one-time code works once: then their own PIN does. */
  async setPin(link: string, address: string, body: SetPinDto) {
    const page = await this.openPage(link);
    if (isWeakPin(body.pin)) throw new BadRequestException('That PIN is too easy to guess. Pick another one.');
    const access = await this.prove(page, address, body.code, 'codeHash', plainOneTimeCode(body.oneTimeCode));
    const session = randomUUID();
    const pinHash = await hashKioskPinAsync(body.pin);
    const { count } = await this.prisma.leaveAccess.updateMany({
      where: { id: access.id, session: access.session, codeHash: access.hash, codeExpiresAt: { gt: new Date() } },
      data: { pinHash, codeHash: null, codeExpiresAt: null, session },
    });
    if (!count) throw wrongSignIn(true); // used, or replaced by a new one, at the same moment
    return this.tokenFor(page, { id: access.id, session });
  }

  async mine(link: string, token: string | undefined) {
    const { page, person } = await this.signedIn(link, token);
    const today = todayInManila();
    const [balances, kinds, requests] = await Promise.all([
      this.leave.balances(this.prisma, page.tenantId, person.userId, Number(today.slice(0, 4))),
      this.prisma.leaveKind.findMany({ where: { tenantId: page.tenantId, archivedAt: null }, orderBy: { createdAt: 'asc' } }),
      this.prisma.leaveRequest.findMany({
        where: { tenantId: page.tenantId, memberId: person.userId },
        include: { kind: { select: { name: true } }, leave: { select: { removedAt: true } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    return {
      firstName: person.user.firstName,
      today,
      year: Number(today.slice(0, 4)),
      daysAfterwards: DAYS_AFTERWARDS,
      kinds: kinds.map((k) => {
        const { used, left } = balances.find((b) => b.id === k.id) ?? { used: 0, left: k.daysPerYear };
        return { id: k.id, name: k.name, askAfterwards: k.askAfterwards, used, left };
      }),
      requests: requests.map((r) => ({
        id: r.id, kind: r.kind.name, from: r.from, to: r.to, half: r.half, days: r.dayCount, note: r.note,
        status: r.status === 'APPROVED' && (!r.leave || r.leave.removedAt) ? ('REMOVED' as const) : r.status,
        reason: r.declineReason, askedAt: r.createdAt.toISOString(),
      })),
    };
  }

  async preview(link: string, token: string | undefined, body: AskDto) {
    const { page, person } = await this.signedIn(link, token);
    await this.assertMayAsk(this.prisma, page.tenantId, person, body);
    const { days, dates, balances, warnings } = await this.leave.previewFor(page.tenantId, person, this.leaveOf(person, body), true);
    return { days, dates, balances: balances.map(({ year, left }) => ({ year, left })), warnings };
  }

  async ask(link: string, token: string | undefined, body: AskDto) {
    const { page, person } = await this.signedIn(link, token);
    const { tenantId } = page;
    const memberId = person.userId;
    await this.prisma.$transaction(async (tx) => {
      // One at a time for each person, or two sent together would both fit
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`leave-requests:${memberId}`}, 0))`;
      await this.assertMayAsk(tx, tenantId, person, body);
      const { dates, share } = await this.leave.check(tx, tenantId, person, this.leaveOf(person, body), true);
      const [waiting, lately] = await Promise.all([
        tx.leaveRequest.count({ where: { memberId, status: 'WAITING' } }),
        tx.leaveRequest.count({ where: { memberId, createdAt: { gt: new Date(Date.now() - DAY_MS) } } }),
      ]);
      if (waiting >= MAX_WAITING)
        throw new BadRequestException(`You have ${MAX_WAITING} requests waiting already. Wait for an answer, or cancel one.`);
      if (lately >= MAX_A_DAY)
        throw new HttpException('You asked many times today. Try again tomorrow, or ask your manager.', HttpStatus.TOO_MANY_REQUESTS);
      await tx.leaveRequest.create({
        data: { tenantId, memberId, kindId: body.kindId, from: body.from, to: body.to, half: body.half, dayCount: dates.length * share, note: body.note || null },
      });
    });
    // Never waited for: the request is there with or without the email
    if (page.sendEmail) void this.email.sendLeaveRequestAlert(tenantId, { person: personName(person), from: body.from, to: body.to });
    return { asked: true };
  }

  async cancel(link: string, token: string | undefined, id: string) {
    const { page, person } = await this.signedIn(link, token);
    const { count } = await this.prisma.leaveRequest.updateMany({
      where: { id, tenantId: page.tenantId, memberId: person.userId, status: 'WAITING' },
      data: { status: 'CANCELLED', decidedAt: new Date() },
    });
    if (!count) throw new ConflictException('This request is not waiting any more.');
    return { cancelled: true };
  }

  /** The link works only while the place has the page on, and its plan runs. */
  private async openPage(link: string): Promise<LeavePage> {
    if (!/^[0-9a-f]{64}$/.test(link)) throw noPage();
    const page = await this.prisma.leavePage.findUnique({ where: { token: link } });
    if (!page?.isOn || (await isPlaceStopped(this.prisma, page.tenantId))) throw noPage();
    return page;
  }

  /** Does the same whatever is wrong, and gives the same answer. */
  private async prove(page: LeavePage, address: string, code: string, what: 'pinHash' | 'codeHash', typed: string) {
    const { tenantId } = page;
    const giveBack = this.limits.tryToSignIn(address, tenantId);
    const key = codeKey(tenantId, code);
    const { allowed, isLast } = await takeTry(this.prisma, tenantId, key);
    if (!allowed) {
      giveBack(); // nothing was compared, and one stopped code must not use up the tries of the whole place
      throw blocked();
    }

    // lower() against one spelling: a LIKE would read % and _ in a code as wildcards
    const [found] = await this.prisma.$queryRaw<{ userId: string }[]>`
      SELECT "userId" FROM "GymMemberProfile"
      WHERE "tenantId" = ${tenantId} AND lower("externalMemberId") = ${plainCode(code)}
      ORDER BY ("externalMemberId" = ${code}) DESC LIMIT 1`;
    const memberId = found?.userId ?? 'nobody';
    const [[person], access] = await Promise.all([
      workPeople(this.prisma, tenantId, [memberId]),
      this.prisma.leaveAccess.findFirst({
        where: { memberId, tenantId },
        select: { id: true, session: true, pinHash: true, codeHash: true, codeExpiresAt: true },
      }),
    ]);
    const isGood = !!person && isStillHere(person, todayInManila()) && (what === 'pinHash' || (!!access?.codeExpiresAt && access.codeExpiresAt > new Date()));
    const hash = (isGood && access?.[what]) || null;
    const isRight = await verifyKioskPinAsync(typed, hash ?? this.nobodysHash);
    if (!access || !hash || !isRight) throw isLast ? blocked() : wrongSignIn(what === 'codeHash');

    giveBack();
    await this.prisma.leaveSignInTry.deleteMany({
      where: { OR: [{ tenantId, codeKey: key }, { lastTryAt: { lt: new Date(Date.now() - DAY_MS) } }] },
    });
    return { id: access.id, session: access.session, hash };
  }

  private tokenFor(page: LeavePage, access: { id: string; session: string }) {
    return { token: signLeavePageToken({ accessId: access.id, session: access.session, round: page.round }), minutes: LEAVE_PAGE_MINUTES };
  }

  /** Looks everything up again each time, so a new PIN, access taken away, a last day or a new link ends it at once. */
  private async signedIn(link: string, token: string | undefined): Promise<SignedIn> {
    const page = await this.openPage(link);
    let claims: ReturnType<typeof verifyLeavePageToken>;
    try {
      claims = verifyLeavePageToken(token ?? '');
    } catch {
      throw signedOut();
    }
    const access = await this.prisma.leaveAccess.findUnique({ where: { id: claims.accessId } });
    if (!access || access.tenantId !== page.tenantId || access.session !== claims.session || page.round !== claims.round) throw signedOut();
    const [person] = await workPeople(this.prisma, page.tenantId, [access.memberId]);
    if (!person || !isStillHere(person, todayInManila())) throw signedOut();
    return { page, person };
  }

  private leaveOf = (person: WorkPerson, body: AskDto) => ({ ...body, memberId: person.userId });

  /** From today on, or up to a week back for the kinds that allow it, and not over something they asked for already. */
  private async assertMayAsk(db: Prisma.TransactionClient, tenantId: string, person: WorkPerson, body: AskDto) {
    const today = todayInManila();
    if (body.from < today) {
      const kind = await db.leaveKind.findFirst({ where: { id: body.kindId, tenantId, archivedAt: null } });
      if (!kind?.askAfterwards) throw new BadRequestException('Pick days from today on. For days that are over, ask your manager.');
      if (body.from < addDays(today, -DAYS_AFTERWARDS))
        throw new BadRequestException(`You can ask for up to ${DAYS_AFTERWARDS} days back. For older days, ask your manager.`);
    }
    const same = await db.leaveRequest.findFirst({
      where: { tenantId, memberId: person.userId, status: 'WAITING', from: { lte: body.to }, to: { gte: body.from } },
    });
    if (same) throw new ConflictException('You asked for one of these days already. Cancel that request first.');
  }
}
