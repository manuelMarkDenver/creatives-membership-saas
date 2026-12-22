import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type LeaveKind } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Caller } from '../access/hours.service';
import { nameOf } from '../official-rates/official-rates.service';
import { payPlace, todayInManila, type Db } from '../pay/pay-hours';
import { assertHoursOpen } from '../pay/pay-lock';
import { dayNumber } from '../pay/pay-periods';
import { countingLists } from './holidays';
import { datesBetween, isWorkingDay, loadPlan } from './plan';
import { assertWholePlace, personFor, personName, reachOf, type WorkPerson } from './reach';
import { readDay } from './schedule-rules';
import type { ChangeLeaveKindDto, LeaveDto, LeaveKindDto } from './work-days.dto';

const MAX_KINDS = 30;
/** Maternity leave is 105 days. */
const MAX_LEAVE_DAYS = 200;
type Tx = Prisma.TransactionClient;

/** A place's kinds of leave, and the leave of its people. */
@Injectable()
export class LeaveService {
  constructor(private prisma: PrismaService) {}

  async kinds(caller: Caller, tenantId: string) {
    const [reach, rows] = await Promise.all([
      reachOf(this.prisma, caller, tenantId),
      this.prisma.leaveKind.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } }),
    ]);
    return { canChange: reach.all, kinds: rows.map(shapeKind) };
  }

  async addKind(caller: Caller, tenantId: string, body: LeaveKindDto) {
    assertWholePlace(await reachOf(this.prisma, caller, tenantId));
    checkDays(body.daysPerYear);
    return this.prisma.$transaction(async (tx) => {
      await holdKinds(tx, tenantId);
      if ((await tx.leaveKind.count({ where: { tenantId } })) >= MAX_KINDS)
        throw new BadRequestException(`At most ${MAX_KINDS} kinds of leave`);
      await assertNameFree(tx, tenantId, body.name);
      const { name, paid, daysPerYear, askAfterwards } = body;
      return shapeKind(await tx.leaveKind.create({ data: { tenantId, name, paid, daysPerYear, askAfterwards } }));
    });
  }

  /** Leave that was given stays paid or not paid as it was. */
  async changeKind(caller: Caller, tenantId: string, id: string, body: ChangeLeaveKindDto) {
    assertWholePlace(await reachOf(this.prisma, caller, tenantId));
    if (body.daysPerYear !== undefined) checkDays(body.daysPerYear);
    return this.prisma.$transaction(async (tx) => {
      await holdKinds(tx, tenantId);
      const kind = await tx.leaveKind.findFirst({ where: { id, tenantId } });
      if (!kind) throw new NotFoundException('Leave not found');
      const stays = body.archived === undefined ? !kind.archivedAt : !body.archived;
      if (stays) await assertNameFree(tx, tenantId, body.name ?? kind.name, id);
      const { archived, name, paid, daysPerYear, askAfterwards } = body;
      return shapeKind(
        await tx.leaveKind.update({
          where: { id },
          data: { name, paid, daysPerYear, askAfterwards, ...(archived !== undefined && { archivedAt: archived ? (kind.archivedAt ?? new Date()) : null }) },
        }),
      );
    });
  }

  /** Someone's leave that touches a year, also what was removed, and what is left of each kind. */
  async person(caller: Caller, tenantId: string, memberId: string, year: number) {
    await personFor(this.prisma, tenantId, await reachOf(this.prisma, caller, tenantId), memberId);
    const rows = await this.prisma.leave.findMany({
      where: { tenantId, memberId, from: { lte: `${year}-12-31` }, to: { gte: `${year}-01-01` } },
      include: { kind: { select: { name: true } } },
      orderBy: [{ from: 'desc' }, { createdAt: 'desc' }],
    });
    return {
      year,
      balances: await this.balances(this.prisma, tenantId, memberId, year),
      leaves: rows.map((l) => ({
        id: l.id, name: l.kind.name, paid: l.paid, from: l.from, to: l.to, half: l.half, days: l.dayCount, note: l.note,
        by: l.createdByName, at: l.createdAt.toISOString(),
        removed: l.removedAt && { by: l.removedByName, at: l.removedAt.toISOString() },
      })),
    };
  }

  /** What adding it would do, before anything is saved. */
  async preview(caller: Caller, tenantId: string, body: LeaveDto) {
    const person = await personFor(this.prisma, tenantId, await reachOf(this.prisma, caller, tenantId), body.memberId);
    return this.previewFor(tenantId, person, body);
  }

  /** The same without a login: whoever calls this has made sure that they may see this person's leave. */
  async previewFor(tenantId: string, person: WorkPerson, body: LeaveDto, isSelf = false) {
    const { kind, share, dates } = await this.check(this.prisma, tenantId, person, body, isSelf);
    const years = [...new Set(dates.map((d) => Number(d.slice(0, 4))))];
    const confirmed = countingLists(await this.prisma.holidayList.findMany({ where: { status: 'CONFIRMED', year: { in: years } } }));
    const balances = await Promise.all(
      years.map(async (year) => {
        const { used, left } = (await this.balances(this.prisma, tenantId, person.userId, year, kind.id))[0];
        const days = dates.filter((d) => d.startsWith(`${year}-`)).length * share;
        return { year, days, used: used + days, left: left === null ? null : left - days };
      }),
    );
    return {
      name: personName(person),
      days: dates.length * share,
      dates,
      balances,
      warnings: balances.flatMap((b) => [
        ...(b.left !== null && b.left < 0
          ? [`This is ${inDays(-b.left)} more than the ${inDays(kind.daysPerYear!)} a year of ${kind.name}, in ${b.year}.`]
          : []),
        ...(confirmed.has(b.year) ? [] : [`The holidays of ${b.year} are not confirmed yet, so a holiday can still be counted as leave.`]),
      ]),
    };
  }

  async add(caller: Caller, tenantId: string, body: LeaveDto) {
    const preview = await this.preview(caller, tenantId, body);
    const { id } = await this.prisma.$transaction((tx) => this.addIn(tx, caller, tenantId, body, preview.dates), SLOW);
    return { id, days: preview.days, balances: preview.balances, warnings: preview.warnings };
  }

  /** Adds it inside a transaction, also when a request is approved. `seen`: the days it was said to take. */
  async addIn(tx: Tx, caller: Caller, tenantId: string, body: LeaveDto, seen: string[]) {
    // First the lock, then the days: a period can be locked, or a schedule changed, at the same moment
    await assertDaysOpen(tx, tenantId, body.memberId, seen);
    const person = await personFor(tx, tenantId, await reachOf(tx, caller, tenantId), body.memberId);
    const { dates, kind, share } = await this.check(tx, tenantId, person, body);
    if (dates.join() !== seen.join()) throw new ConflictException('Their working days just changed. Try again.');
    try {
      return await tx.leave.create({
        data: {
          tenantId, memberId: body.memberId, kindId: kind.id, paid: kind.paid, from: body.from, to: body.to, half: body.half,
          dayCount: dates.length * share, note: body.note || null, createdById: caller.id, createdByName: await nameOf(tx, caller.id),
          days: { create: dates.map((date) => ({ date, memberId: body.memberId, share })) },
        },
        select: { id: true },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('They are on leave on one of these days already');
      throw e;
    }
  }

  /** Refuses when pay for one of these days is locked. */
  assertOpen(tenantId: string, memberId: string, dates: string[]) {
    return this.prisma.$transaction((tx) => assertDaysOpen(tx, tenantId, memberId, dates), SLOW);
  }

  async remove(caller: Caller, tenantId: string, id: string) {
    const leave = await this.prisma.leave.findFirst({ where: { id, tenantId }, include: { days: true } });
    if (!leave || leave.removedAt) throw new NotFoundException('This leave is no longer here');
    await personFor(this.prisma, tenantId, await reachOf(this.prisma, caller, tenantId), leave.memberId);
    await this.prisma.$transaction(async (tx) => {
      await assertDaysOpen(tx, tenantId, leave.memberId, leave.days.map((d) => d.date).sort());
      const { count } = await tx.leave.updateMany({
        where: { id, removedAt: null },
        data: { removedAt: new Date(), removedById: caller.id, removedByName: await nameOf(tx, caller.id) },
      });
      if (!count) throw new NotFoundException('This leave is no longer here');
      await tx.leaveDay.deleteMany({ where: { leaveId: id } });
    }, SLOW);
    return { removed: true };
  }

  /** Checks what was asked and finds the working days in it. `isSelf`: the answer is for the person, not about them. */
  async check(db: Db, tenantId: string, person: WorkPerson, body: LeaveDto, isSelf = false) {
    const today = todayInManila();
    const [from, to] = [readDay(body.from, today), readDay(body.to, today, 366 + MAX_LEAVE_DAYS)];
    if (to < from) throw new BadRequestException('The last day is before the first');
    if (dayNumber(to) - dayNumber(from) >= MAX_LEAVE_DAYS) throw new BadRequestException(`At most ${MAX_LEAVE_DAYS} days at once`);
    const kind = await db.leaveKind.findFirst({ where: { id: body.kindId, tenantId, archivedAt: null } });
    if (!kind) throw new BadRequestException('Pick a kind of leave');
    const { userId: memberId } = person;
    const name = isSelf ? 'You' : personName(person);
    const is = (one: string, you: string) => `${name} ${isSelf ? you : one}`;
    if (person.flexibleHours) throw new BadRequestException(`${is('has', 'have')} flexible hours, so no day counts as leave`);
    const plan = await loadPlan(db, tenantId, [memberId], from, to);
    const days = datesBetween(from, to).map((date) => ({ date, day: plan.dayOf(memberId, date) }));
    if (!days.some(({ day }) => day.times || day.restDay))
      throw new BadRequestException(`${is('has', 'have')} no work schedule on these days. ${isSelf ? 'Ask your manager.' : 'Give them one first.'}`);
    const dates = days.filter(({ day }) => isWorkingDay(day)).map(({ date }) => date);
    if (!dates.length) throw new BadRequestException(`${is('does', 'do')} not work on these days`);
    const taken = await db.leaveDay.findFirst({ where: { memberId, date: { in: dates } }, orderBy: { date: 'asc' } });
    if (taken) throw new ConflictException(`${is('is', 'are')} on leave on ${taken.date} already`);
    return { kind, dates, share: body.half ? 0.5 : 1 };
  }

  /** What is used and left of each kind. */
  async balances(db: Db, tenantId: string, memberId: string, year: number, onlyKind?: string) {
    const [kinds, days] = await Promise.all([
      db.leaveKind.findMany({ where: { tenantId, ...(onlyKind && { id: onlyKind }) }, orderBy: { createdAt: 'asc' } }),
      db.leaveDay.findMany({
        where: { memberId, date: { gte: `${year}-01-01`, lte: `${year}-12-31` }, leave: { tenantId } },
        select: { share: true, leave: { select: { kindId: true } } },
      }),
    ]);
    return kinds
      .map((k) => {
        const used = days.filter((d) => d.leave.kindId === k.id).reduce((sum, d) => sum + d.share, 0);
        return { ...shapeKind(k), used, left: k.daysPerYear === null ? null : k.daysPerYear - used };
      })
      .filter((k) => onlyKind || !k.archived || k.used > 0);
  }
}

/** Half a year of days is many questions to the lock. */
const SLOW = { timeout: 20_000 };

/**
 * The lock of hours corrections, for every day of a leave. The first call holds it until the transaction ends,
 * so after that only the days inside a locked period still have to be asked about.
 */
async function assertDaysOpen(tx: Tx, tenantId: string, memberId: string, dates: string[]) {
  if (!dates.length) return;
  await assertHoursOpen(tx, tenantId, memberId, dates[0]);
  if (!(await payPlace(tx, tenantId)).isOn) return;
  const locked = await tx.payRecord.findMany({
    where: { tenantId, status: 'APPROVED', from: { lte: dates[dates.length - 1] }, to: { gte: dates[0] } },
    select: { from: true, to: true },
  });
  for (const date of dates.slice(1))
    if (locked.some((r) => r.from <= date && date <= r.to)) await assertHoursOpen(tx, tenantId, memberId, date);
}

const holdKinds = (tx: Tx, tenantId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`leave-kinds:${tenantId}`}, 0))`;

const inDays = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

function checkDays(days: number | null) {
  if (days !== null && !Number.isInteger(days * 2)) throw new BadRequestException('Type whole or half days');
}

async function assertNameFree(tx: Tx, tenantId: string, name: string, butId?: string) {
  const taken = await tx.leaveKind.count({
    where: { tenantId, archivedAt: null, name: { equals: name, mode: 'insensitive' }, ...(butId && { id: { not: butId } }) },
  });
  if (taken) throw new BadRequestException(`There is already a leave called "${name}"`);
}

const shapeKind = (k: LeaveKind) => ({
  id: k.id, name: k.name, paid: k.paid, daysPerYear: k.daysPerYear, askAfterwards: k.askAfterwards, archived: !!k.archivedAt,
});
