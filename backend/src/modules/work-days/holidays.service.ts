import { BadRequestException, ConflictException, Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma, type HolidayList } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Caller } from '../access/hours.service';
import { nameOf, record } from '../official-rates/official-rates.service';
import { pageAddress } from '../official-rates/page-reader';
import { todayInManila } from '../pay/pay-hours';
import { byDate, countingLists, daysOf, forPlace, readHoliday, readHolidays, sameDay, type HolidayDay } from './holidays';
import { HOLIDAYS_TO_COME, philippineHolidays } from './philippine-holidays';
import { assertPayOpen, assertWholePlace, reachOf } from './reach';
import type { HolidayDraftDto, PlaceHolidayDto } from './work-days.dto';

const NO_DRAFT = () => new NotFoundException('This draft is no longer here');
const json = (days: HolidayDay[]) => days as unknown as Prisma.InputJsonArray;

/** One change per year at a time. */
const lockYear = (tx: Prisma.TransactionClient, year: number) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`holidays-${year}`}))`;
const isSame = (a: HolidayDay[], b: HolidayDay[]) =>
  a.length === b.length && a.every((x) => b.some((y) => sameDay(x, y) && x.kind === y.kind));

/** What a new draft starts from, when there is no confirmed list for that year yet. */
function suggestedDays(year: number) {
  const known = philippineHolidays(year);
  if (!known) return null;
  return {
    days: known.map(({ date, name, kind }) => ({ date, name, kind })),
    /** Every proclamation the days come from; the page of the first one. */
    issuance: [...new Set(known.map((h) => h.issuance).filter(Boolean))].join('; ').slice(0, 200),
    source: known.find((h) => h.source)?.source ?? '',
    /** Every nationwide day announced so far. False would be: days are missing. */
    isWhole: true,
    /** Announced later, each by its own proclamation. */
    toCome: HOLIDAYS_TO_COME.filter((h) => h.year === year).map((h) => h.name),
  };
}

/** The holidays every place uses (super admins only), and what a place changes for itself. */
@Injectable()
export class HolidaysService implements OnApplicationBootstrap {
  constructor(private prisma: PrismaService) {}

  // ---- For every place

  onApplicationBootstrap() {
    return this.draftKnownYears();
  }

  /**
   * A year without a confirmed list gets a draft of the days we know, ready to approve. A draft someone made
   * or changed is left alone; one that nobody touched follows the days we know.
   */
  async draftKnownYears(today = todayInManila()) {
    const thisYear = Number(today.slice(0, 4));
    for (const year of [thisYear, thisYear + 1]) {
      const known = suggestedDays(year);
      if (!known) continue;
      await this.prisma.$transaction(async (tx) => {
        await lockYear(tx, year);
        const lists = await tx.holidayList.findMany({ where: { year } });
        const isOurs = (l: HolidayList) => !l.createdById && Number(l.updatedAt) === Number(l.createdAt);
        if (lists.some((l) => l.status === 'CONFIRMED' || !isOurs(l))) return;
        if (lists.length === 1 && lists[0].issuance === known.issuance && isSame(daysOf(lists[0]), known.days)) return;
        await tx.holidayList.deleteMany({ where: { id: { in: lists.map((l) => l.id) } } });
        const at = new Date();
        await tx.holidayList.create({
          data: { year, days: json(known.days), issuance: known.issuance, source: known.source, createdAt: at, updatedAt: at },
        });
      });
    }
  }

  async overview(today = todayInManila()) {
    const year = Number(today.slice(0, 4));
    const lists = await this.prisma.holidayList.findMany({ orderBy: { createdAt: 'asc' } });
    const counting = countingLists(lists);
    const years = [...new Set([year, year + 1, ...lists.map((l) => l.year)])].sort();
    return {
      today,
      years: years.map((y) => {
        const own = lists.filter((l) => l.year === y);
        const current = counting.get(y) ?? null;
        return {
          year: y,
          current: current && shape(current),
          drafts: own.filter((l) => l.status === 'DRAFT').map(shape),
          /** Confirmed once, then replaced. */
          earlier: own.filter((l) => l.status === 'CONFIRMED' && l !== current).map(shape),
          /** To fill a first draft. Null: we don't have that year. */
          suggested: current ? null : suggestedDays(y),
        };
      }),
    };
  }

  /** What a super admin has to do, for the box on Places. */
  async notices(today = todayInManila()): Promise<string[]> {
    const year = Number(today.slice(0, 4));
    const confirmed = countingLists(await this.prisma.holidayList.findMany({ where: { status: 'CONFIRMED', year: { in: [year, year + 1] } } }));
    const notices: string[] = [];
    if (!confirmed.has(year)) notices.push(`The holidays of ${year} are not confirmed. No place has them yet.`);
    if (today.slice(5, 7) >= '11' && !confirmed.has(year + 1)) notices.push(`The holidays of ${year + 1} are not confirmed yet.`);
    return notices;
  }

  async addDraft(admin: { id: string }, body: HolidayDraftDto) {
    return shape(await this.prisma.holidayList.create({ data: { ...this.draftData(body), createdById: admin.id } }));
  }

  async changeDraft(id: string, body: HolidayDraftDto) {
    // Only while it is still a draft: it can be confirmed at the same moment
    const { count } = await this.prisma.holidayList.updateMany({ where: { id, status: 'DRAFT' }, data: this.draftData(body) });
    if (!count) throw NO_DRAFT();
    return { saved: true };
  }

  async removeDraft(id: string) {
    const { count } = await this.prisma.holidayList.deleteMany({ where: { id, status: 'DRAFT' } });
    if (!count) throw NO_DRAFT();
    return { removed: true };
  }

  async compare(id: string) {
    return this.comparison(this.prisma, await this.draft(this.prisma, id));
  }

  /** `seen` is the code of the comparison that was on the screen, so nobody confirms days they didn't see. */
  async confirm(admin: { id: string }, id: string, seen: string, now = new Date(), how: Prisma.InputJsonObject = {}) {
    return this.prisma.$transaction(async (tx) => {
      const { year } = await this.draft(tx, id);
      await lockYear(tx, year);
      const comparison = await this.comparison(tx, await this.draft(tx, id));
      if (comparison.seen !== seen) throw new ConflictException('Something changed since you opened this. Look at the days again.');
      if (comparison.blocked) throw new BadRequestException(comparison.blocked);
      await tx.holidayList.update({
        where: { id },
        data: { status: 'CONFIRMED', confirmedById: admin.id, confirmedByName: await nameOf(tx, admin.id), confirmedAt: now },
      });
      await record(tx, admin.id, 'HOLIDAYS_CONFIRMED', { listId: id, year, ...how });
      return { confirmed: true };
    });
  }

  private async draft(db: Prisma.TransactionClient, id: string) {
    const row = await db.holidayList.findUnique({ where: { id } });
    if (row?.status !== 'DRAFT') throw NO_DRAFT();
    return row;
  }

  private draftData(body: HolidayDraftDto) {
    const year = Number(todayInManila().slice(0, 4));
    if (Math.abs(body.year - year) > 1) throw new BadRequestException(`Pick ${year - 1}, ${year} or ${year + 1}`);
    return {
      year: body.year,
      days: json(readHolidays(body.days, body.year)),
      issuance: body.issuance,
      source: pageAddress(body.source).href,
    };
  }

  private async comparison(db: Prisma.TransactionClient, draft: HolidayList) {
    const current = countingLists(await db.holidayList.findMany({ where: { year: draft.year, status: 'CONFIRMED' } })).get(draft.year);
    const before = current ? daysOf(current) : [];
    const after = daysOf(draft);
    const rows = [...after, ...before.filter((b) => !after.some((a) => sameDay(a, b)))].sort(byDate).map((h) => {
      const [was, is] = [before.find((b) => sameDay(b, h)), after.find((a) => sameDay(a, h))];
      return { date: h.date, name: h.name, before: was?.kind ?? null, after: is?.kind ?? null, changed: was?.kind !== is?.kind };
    });
    const changed = rows.filter((r) => r.changed);
    const today = todayInManila();
    const warnings: string[] = [];
    if (current && changed.some((r) => r.date <= today))
      warnings.push('Days that have been change too. Pay that is not locked yet will use them. Locked pay stays as it is.');
    if (!current && after.some((h) => h.date <= today))
      warnings.push('Days that have been count too, for pay that is not locked yet.');
    const result = {
      list: shape(draft),
      current: current ? shape(current) : null,
      rows,
      warnings,
      blocked: !after.length
        ? 'There are no days on this list.'
        : current && !changed.length
          ? 'These are the same days as the confirmed list. Remove this draft.'
          : null,
    };
    return { ...result, seen: createHash('sha256').update(JSON.stringify(result)).digest('hex') };
  }

  // ---- For one place

  async place(caller: Caller, tenantId: string, year: number) {
    const span = { gte: `${year}-01-01`, lte: `${year}-12-31` };
    const [reach, lists, own] = await Promise.all([
      reachOf(this.prisma, caller, tenantId),
      this.prisma.holidayList.findMany({ where: { year, status: 'CONFIRMED' } }),
      this.prisma.placeHoliday.findMany({ where: { tenantId, removedAt: null, date: span } }),
    ]);
    const list = countingLists(lists).get(year);
    const official = list ? daysOf(list) : [];
    const added = own.filter((o) => o.kind);
    return {
      year,
      isConfirmed: !!list,
      canChange: reach.all,
      days: [
        ...official.map((h) => {
          const out = own.find((o) => !o.kind && sameDay(o, h));
          return { ...h, own: false, leftOut: !!out, id: out?.id ?? null };
        }),
        ...forPlace([], added).map((h) => ({ ...h, own: true, leftOut: false, id: added.find((o) => sameDay(o, h))!.id })),
      ].sort(byDate),
    };
  }

  /** Adds a day of the place's own (with a kind), or leaves out one of the list (without). */
  async addForPlace(caller: Caller, tenantId: string, { date, name, kind }: PlaceHolidayDto) {
    assertWholePlace(await reachOf(this.prisma, caller, tenantId));
    const day = readHoliday({ date, name, kind: kind ?? 'SPECIAL' });
    if (day.date > `${Number(todayInManila().slice(0, 4)) + 1}-12-31`) throw new BadRequestException('That day is too far ahead');
    return this.prisma.$transaction(async (tx) => {
      await assertPayOpen(tx, tenantId, { from: day.date, until: day.date });
      const { days } = await new HolidaysService(tx as PrismaService).place(caller, tenantId, Number(day.date.slice(0, 4)));
      const there = days.find((d) => sameDay(d, day));
      if (kind && there) throw new BadRequestException(`${there.name} is on the list already`);
      if (!kind && (!there || there.own)) throw new BadRequestException('That day is not on the list');
      if (there?.leftOut) return { id: there.id! };
      const { id } = await tx.placeHoliday.create({
        data: {
          tenantId, date: day.date, name: there?.name ?? day.name, kind: kind ?? null,
          createdById: caller.id, createdByName: await nameOf(tx, caller.id),
        },
      });
      return { id };
    });
  }

  /** Takes back a day of its own, or uses a day it left out again. */
  async removeForPlace(caller: Caller, tenantId: string, id: string) {
    assertWholePlace(await reachOf(this.prisma, caller, tenantId));
    return this.prisma.$transaction(async (tx) => {
      const day = await tx.placeHoliday.findFirst({ where: { id, tenantId, removedAt: null } });
      if (!day) throw new NotFoundException('This day is no longer here');
      await assertPayOpen(tx, tenantId, { from: day.date, until: day.date });
      await tx.placeHoliday.update({ where: { id }, data: { removedAt: new Date(), removedByName: await nameOf(tx, caller.id) } });
      return { removed: true };
    });
  }
}

const shape = (l: HolidayList) => ({
  id: l.id,
  year: l.year,
  days: daysOf(l),
  issuance: l.issuance,
  source: l.source,
  confirmedBy: l.confirmedByName,
  confirmedAt: l.confirmedAt?.toISOString() ?? null,
});
