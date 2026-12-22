import { Injectable } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { HOURS_MAX_RANGE_DAYS, localDateOf } from '../access/hours-report';
import { HoursService, type Caller } from '../access/hours.service';
import type { Db } from '../pay/pay-hours';
import { addDays } from '../pay/pay-periods';
import { byWorkDay, marksOf, NO_MARKS, type Marks, type TappedStretch } from './day-marks';
import type { HolidayDay } from './holidays';
import { datesBetween, isWorkingDay, loadPlan } from './plan';
import { canReach, employedFrom, employedTo, personName, reachOf, workPeople } from './reach';

export interface WorkDay extends Marks {
  memberId: string;
  /** YYYY-MM-DD in Manila: the day the work begins. */
  date: string;
  /** Null: a rest day, no schedule, flexible hours, or not employed. Still there on a holiday and on leave. */
  schedule: { startsAt: string; endsAt: string; breakMinutes: number; graceMinutes: number; workMinutes: number } | null;
  restDay: boolean;
  holidays: Pick<HolidayDay, 'name' | 'kind'>[];
  leave: { name: string; paid: boolean; share: 1 | 0.5 } | null;
}

/** What a day was for someone: their schedule, rest day, holidays and leave, and what their taps say about it. */
@Injectable()
export class WorkDaysService {
  constructor(private prisma: PrismaService) {}

  /**
   * One entry per person and day, by person and then by date. For staff, and for everyone at time-clock
   * places; other people, and days someone wasn't employed, come back empty. Reads every branch.
   */
  async daysFor(
    tenantId: string,
    memberIds: string[],
    from: string,
    to: string,
    { db = this.prisma, now = new Date() }: { db?: Db; now?: Date } = {},
  ): Promise<WorkDay[]> {
    // A shift can belong to the day before or after the one of its taps
    const [first, last] = [addDays(from, -1), addDays(to, 1)];
    const plan = await loadPlan(db, tenantId, memberIds, first, last);
    const [leave, stretches] = await Promise.all([
      this.leaveDays(db, tenantId, memberIds, from, to),
      plan.hasSchedules ? this.stretches(db, tenantId, memberIds, first, last) : new Map<string, TappedStretch[]>(),
    ]);
    const today = localDateOf(now);
    return memberIds.flatMap((memberId) => {
      const person = plan.people.get(memberId);
      const isHere = (date: string) =>
        !!person && !person.flexibleHours && date >= (employedFrom(person) ?? date) && date <= (employedTo(person) ?? date);
      const worked = byWorkDay(
        stretches.get(memberId) ?? [],
        (date) => plan.dayOf(memberId, date).times,
        (date) => [addDays(date, -1), addDays(date, 1)],
      );
      return datesBetween(from, to).map((date): WorkDay => {
        const day = plan.dayOf(memberId, date);
        const { times } = day;
        const off = (isHere(date) && leave.get(`${memberId}|${date}`)) || null;
        return {
          memberId,
          date,
          schedule: times && {
            startsAt: times.startsAt.toISOString(),
            endsAt: times.endsAt.toISOString(),
            breakMinutes: times.breakMinutes,
            graceMinutes: times.graceMinutes,
            workMinutes: times.workMinutes,
          },
          restDay: day.restDay,
          holidays: day.holidays.map(({ name, kind }) => ({ name, kind })),
          leave: off,
          ...(times && isWorkingDay(day) ? marksOf(times, worked.get(date) ?? [], off?.share ?? 0, now, date < today) : NO_MARKS),
        };
      });
    });
  }

  /** For Hours: only days with something to show, of the people this login sees there. */
  async marks(caller: Caller, tenantId: string, query: { from: string; to: string; memberId?: string }) {
    const [reach, everyone] = await Promise.all([
      reachOf(this.prisma, caller, tenantId),
      workPeople(this.prisma, tenantId, query.memberId ? [query.memberId] : undefined),
    ]);
    const people = everyone.filter((p) => canReach(reach, p.primaryBranchId));
    const days = await this.daysFor(tenantId, people.map((p) => p.userId), query.from, query.to);
    const byId = new Map(people.map((p) => [p.userId, p]));
    return {
      days: days
        // Without a schedule a place looks as it did before there were any
        .filter((d) => d.schedule || d.restDay || d.leave)
        .filter((d) => d.restDay || d.leave || d.holidays.length || d.lateMinutes || d.leftEarlyMinutes || d.absent)
        .map((d) => {
          const p = byId.get(d.memberId)!;
          return { ...d, name: personName(p), isStaff: p.isStaff, branchId: p.primaryBranchId };
        }),
    };
  }

  private async leaveDays(db: Db, tenantId: string, memberIds: string[], from: string, to: string) {
    const rows = await db.leaveDay.findMany({
      where: { memberId: { in: memberIds }, date: { gte: from, lte: to }, leave: { tenantId } },
      include: { leave: { select: { paid: true, kind: { select: { name: true } } } } },
    });
    return new Map(
      rows.map((r) => [
        `${r.memberId}|${r.date}`,
        { name: r.leave.kind.name, paid: r.leave.paid, share: r.share === 0.5 ? (0.5 as const) : (1 as const) },
      ]),
    );
  }

  /** From tap in to tap out, per person, as Hours has them with every correction. */
  private async stretches(db: Db, tenantId: string, memberIds: string[], from: string, to: string) {
    // It only reads, so a transaction does as well. As the owner: someone can work at two branches in a day.
    const hours = new HoursService(db as PrismaService);
    const wanted = new Set(memberIds);
    const found = new Map<string, TappedStretch[]>();
    for (let start = from; start <= to; start = addDays(start, HOURS_MAX_RANGE_DAYS)) {
      const end = addDays(start, HOURS_MAX_RANGE_DAYS - 1);
      const { rows } = await hours.getHours(
        { id: '', role: Role.OWNER, tenantId },
        { from: start, to: end < to ? end : to, ...(memberIds.length === 1 && { memberId: memberIds[0] }) },
      );
      for (const r of rows) {
        if (!wanted.has(r.memberId)) continue;
        const own = found.get(r.memberId) ?? [];
        for (let i = 0; i < r.taps.length; i += 2)
          own.push({ date: r.date, start: new Date(r.taps[i].at), end: r.taps[i + 1] ? new Date(r.taps[i + 1].at) : null });
        found.set(r.memberId, own);
      }
    }
    return found;
  }
}
