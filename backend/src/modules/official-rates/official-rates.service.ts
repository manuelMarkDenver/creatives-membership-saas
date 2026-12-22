import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { OfficialBenefit, Prisma, type OfficialRate } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OFFICIAL_BENEFITS, type OfficialRule } from '../pay/contribution-tables';
import { addMonths, isMonth, monthName, today } from './months';
import type { DraftDto } from './official-rates.dto';
import { pageAddress } from './page-reader';
import {
  examples,
  FIRST_NUMBERS,
  inWords,
  readNumbers,
  ruleOf,
  type NumbersRule,
  type RateNumbers,
} from './rate-numbers';

export type OfficialKey = keyof typeof OFFICIAL_BENEFITS;
export const KEYS = ['sss', 'philhealth', 'pagibig'] as const satisfies readonly OfficialKey[];
export const BENEFIT = {
  sss: OfficialBenefit.SSS,
  philhealth: OfficialBenefit.PHILHEALTH,
  pagibig: OfficialBenefit.PAGIBIG,
} as const;

/** What contribution-tables.ts says was not confirmed about the first rates. */
const FIRST_NOTES: Partial<Record<OfficialKey, string>> = {
  philhealth: 'How parts of a centavo are rounded is not in the circular. Ask an accountant.',
  pagibig:
    "Read from a copy of the circular, because Pag-IBIG's website turns programs away. Compare it with the official one. How parts of a centavo are rounded is not in it either.",
};

/** A rate as it counts: `through` is cut off where the next one starts. */
type Counting = OfficialRate & { through: string };

export interface Admin {
  id: string;
}

const byStart = (a: OfficialRate, b: OfficialRate) =>
  a.fromMonth.localeCompare(b.fromMonth) || Number(a.confirmedAt) - Number(b.confirmedAt);

/**
 * Confirmed rates as they count for pay. Nothing is changed when a new one comes: the older one simply ends
 * where the newer starts, and of two with the same start only the one confirmed last counts.
 */
export function counting(confirmed: OfficialRate[]): Counting[] {
  const rows = [...confirmed].sort(byStart);
  const last = rows.filter((r, i) => rows[i + 1]?.fromMonth !== r.fromMonth);
  return last.map((r, i) => {
    const next = last[i + 1];
    const end = next && addMonths(next.fromMonth, -1);
    return { ...r, through: end && end < r.throughMonth ? end : r.throughMonth };
  });
}

/**
 * What is missing, from the last covered month (null = not even this one): this month, next year (asked in
 * December, for the whole year), or next month. Null: nothing yet.
 */
export function missingFrom(through: string | null, month: string): 'NOW' | 'NEXT_YEAR' | 'NEXT_MONTH' | null {
  if (!through) return 'NOW';
  if (month.endsWith('-12')) return through < addMonths(month, 1) ? 'NEXT_YEAR' : null;
  return through === month ? 'NEXT_MONTH' : null;
}

/** The official rates every place uses. Only super admins change them, and only a person confirms them. */
@Injectable()
export class OfficialRatesService implements OnApplicationBootstrap {
  constructor(private prisma: PrismaService) {}

  /** The first confirmed rates come from contribution-tables.ts, once. */
  async onApplicationBootstrap() {
    const there = await this.prisma.officialRate.groupBy({ by: ['benefit'], where: { status: 'CONFIRMED' } });
    const missing = KEYS.filter((key) => !there.some((t) => t.benefit === BENEFIT[key]));
    if (missing.length === 0) return;
    await this.prisma.officialRate.createMany({
      // The same ids on every server, so two starting together make them once
      skipDuplicates: true,
      data: missing.map((key) => {
        const [{ from, through, issuance, source, checkedOn }] = OFFICIAL_BENEFITS[key].rules;
        const numbers = FIRST_NUMBERS[BENEFIT[key]];
        return {
          id: `first-${key}`,
          benefit: BENEFIT[key],
          status: 'CONFIRMED' as const,
          fromMonth: from,
          throughMonth: through,
          issuance,
          source,
          checkedOn,
          checkedByName: 'Tap1k',
          confirmedByName: 'Tap1k',
          confirmedAt: new Date(`${checkedOn}T00:00:00Z`),
          note: FIRST_NOTES[key],
          numbers: json(numbers),
          rule: json(ruleOf(BENEFIT[key], numbers)),
        };
      }),
    });
  }

  /** What Staff pay calculates with: confirmed rates only, oldest first, never two for one month. */
  async rulesFor(key: OfficialKey): Promise<OfficialRule[]> {
    return (await this.countingFor(key)).map((r) => ({
      ...(r.rule as unknown as NumbersRule),
      from: r.fromMonth,
      through: r.through,
      issuance: r.issuance,
      source: r.source,
      checkedOn: r.checkedOn ?? '',
    }));
  }

  async overview(now = new Date()) {
    const month = today(now).slice(0, 7);
    const rows = await this.prisma.officialRate.findMany();
    return {
      today: today(now),
      benefits: KEYS.map((key) => {
        const own = rows.filter((r) => r.benefit === BENEFIT[key]);
        const confirmed = counting(own.filter((r) => r.status === 'CONFIRMED'));
        const ids = new Set(confirmed.map((c) => c.id));
        return {
          key,
          name: OFFICIAL_BENEFITS[key].name,
          /** The one that counts this month. Null: none does, places type the amount. */
          current: this.oneOf(confirmed.find((r) => r.fromMonth <= month && month <= r.through)),
          upcoming: confirmed.filter((r) => r.fromMonth > month).map((r) => this.shape(r)),
          past: confirmed.filter((r) => r.through < month).map((r) => this.shape(r)),
          /** Confirmed once, then replaced by one with the same start. */
          replaced: own
            .filter((r) => r.status === 'CONFIRMED' && !ids.has(r.id))
            .sort(byStart)
            .map((r) => this.shape({ ...r, through: r.throughMonth })),
          drafts: own
            .filter((r) => r.status === 'DRAFT')
            .sort(byStart)
            .map((r) => this.shape({ ...r, through: r.throughMonth })),
          /** The rate "Still valid" is about. */
          latestId: confirmed.at(-1)?.id ?? null,
        };
      }),
    };
  }

  async addDraft(admin: Admin, body: DraftDto) {
    const row = await this.prisma.officialRate.create({
      data: { ...this.draftData(BENEFIT[body.benefit], body), benefit: BENEFIT[body.benefit], createdById: admin.id },
    });
    return this.shape({ ...row, through: row.throughMonth });
  }

  async changeDraft(id: string, body: DraftDto) {
    const draft = await this.draft(id);
    if (draft.benefit !== BENEFIT[body.benefit]) throw new BadRequestException('This draft is for another benefit');
    // Only while it is still a draft: it can be confirmed at the same moment
    const { count } = await this.prisma.officialRate.updateMany({
      where: { id, status: 'DRAFT' },
      data: this.draftData(draft.benefit, body),
    });
    if (!count) throw NO_DRAFT();
    return { saved: true };
  }

  async removeDraft(id: string) {
    const { count } = await this.prisma.officialRate.deleteMany({ where: { id, status: 'DRAFT' } });
    if (!count) throw NO_DRAFT();
    return { removed: true };
  }

  /** Old and new side by side, before anyone confirms. */
  async compare(id: string, now = new Date()) {
    const draft = await this.draft(id);
    return this.comparison(this.prisma, draft, now);
  }

  /**
   * From here on every place uses it. `seen` is the code of the comparison that was on the screen, so nobody
   * confirms numbers that changed after they looked.
   */
  async confirm(admin: Admin, id: string, seen: string, now = new Date(), how: Prisma.InputJsonObject = {}) {
    return this.prisma.$transaction(async (tx) => {
      const draft = await this.draft(id, tx);
      await lockBenefit(tx, draft.benefit);
      const comparison = await this.comparison(tx, await this.draft(id, tx), now);
      if (comparison.seen !== seen) {
        throw new ConflictException('Something changed since you opened this. Look at the numbers again.');
      }
      if (comparison.blocked) throw new BadRequestException(comparison.blocked);
      const name = await nameOf(tx, admin.id);
      const { count } = await tx.officialRate.updateMany({
        where: { id, status: 'DRAFT' },
        data: {
          status: 'CONFIRMED',
          confirmedById: admin.id,
          confirmedByName: name,
          confirmedAt: now,
          checkedOn: today(now),
          checkedByName: name,
        },
      });
      if (!count) throw NO_DRAFT();
      await record(tx, admin.id, 'OFFICIAL_RATE_CONFIRMED', {
        rateId: id, benefit: draft.benefit, from: draft.fromMonth, through: draft.throughMonth, ...how,
      });
      return { confirmed: true };
    });
  }

  /**
   * Someone opened the source and nothing changed: the same numbers count for longer. Without opening it
   * (`onChecks`: our own look at the page found nothing new) an open question about them stays.
   */
  async stillValid(admin: Admin, key: OfficialKey, rateId: string, through: string, now = new Date(), onChecks = false) {
    this.assertThrough(through, now);
    return this.prisma.$transaction(async (tx) => {
      await lockBenefit(tx, BENEFIT[key]);
      const latest = (await this.countingFor(key, tx)).at(-1);
      if (!latest || latest.id !== rateId) {
        throw new ConflictException('There are newer rates. Load the page again.');
      }
      if (through < latest.throughMonth) {
        throw new BadRequestException(`These rates are already confirmed through ${monthName(latest.throughMonth)}`);
      }
      await tx.officialRate.update({
        where: { id: rateId },
        data: { throughMonth: through, checkedOn: today(now), checkedByName: await nameOf(tx, admin.id), ...(!onChecks && { note: null }) },
      });
      await record(tx, admin.id, 'OFFICIAL_RATE_STILL_VALID', {
        rateId, benefit: BENEFIT[key], before: latest.throughMonth, through, ...(onChecks && { onChecks }),
      });
      return { through };
    });
  }

  /** The last month each benefit can be calculated for, counted from this month on. Null: not even this one. */
  async coveredThrough(now = new Date()) {
    const month = today(now).slice(0, 7);
    return Promise.all(
      KEYS.map(async (key) => {
        let through: string | null = null;
        for (const r of await this.countingFor(key)) {
          const next: string = through ? addMonths(through, 1) : month;
          if (r.fromMonth <= next && r.through >= next) through = r.through;
        }
        return { key, name: OFFICIAL_BENEFITS[key].name, through };
      }),
    );
  }

  private async countingFor(key: OfficialKey, db: Prisma.TransactionClient = this.prisma) {
    return counting(await db.officialRate.findMany({ where: { benefit: BENEFIT[key], status: 'CONFIRMED' } }));
  }

  private async draft(id: string, db: Prisma.TransactionClient = this.prisma) {
    const row = await db.officialRate.findUnique({ where: { id } });
    if (row?.status !== 'DRAFT') throw NO_DRAFT();
    return row;
  }

  private draftData(benefit: OfficialBenefit, body: DraftDto) {
    if (!isMonth(body.from)) throw new BadRequestException('Pick the month it starts');
    this.assertThrough(body.through);
    if (body.through < body.from) throw new BadRequestException('The last month must not be before the first');
    if (body.from < '2020-01') throw new BadRequestException('The first month is too long ago');
    const numbers = readNumbers(benefit, body.numbers);
    return {
      fromMonth: body.from,
      throughMonth: body.through,
      issuance: body.issuance,
      source: pageAddress(body.source).href,
      numbers: json(numbers),
      rule: json(ruleOf(benefit, numbers)),
    };
  }

  /** Nobody can know rates further ahead than next year, and every year needs a new look. */
  private assertThrough(through: string, now = new Date()) {
    if (!isMonth(through)) throw new BadRequestException('Pick the last month you checked');
    const last = `${Number(today(now).slice(0, 4)) + 1}-12`;
    if (through > last) throw new BadRequestException(`At most through ${monthName(last)}`);
  }

  private async comparison(db: Prisma.TransactionClient, draft: OfficialRate, now: Date) {
    const confirmed = counting(await db.officialRate.findMany({ where: { benefit: draft.benefit, status: 'CONFIRMED' } }));
    const before = confirmed.filter((r) => r.fromMonth <= draft.fromMonth).at(-1);
    const later = confirmed.find((r) => r.fromMonth > draft.fromMonth);
    const [was, is] = [before && this.shape(before), this.shape({ ...draft, through: draft.throughMonth })];
    const old = before && examples(before.rule as unknown as NumbersRule);
    const month = today(now).slice(0, 7);

    const same = !!before && JSON.stringify(sorted(before.rule)) === JSON.stringify(sorted(draft.rule));
    const warnings: string[] = [];
    if (draft.fromMonth <= month) {
      warnings.push(
        `It starts in ${monthName(draft.fromMonth)}. Pay that is not locked yet will use it. Locked pay stays as it is.`,
      );
    }
    if (before?.fromMonth === draft.fromMonth) {
      warnings.push(`It replaces the rates already confirmed from ${monthName(before.fromMonth)}.`);
    }
    if (before && before.fromMonth < draft.fromMonth && addMonths(before.through, 1) < draft.fromMonth) {
      warnings.push(
        `No rates are confirmed for ${monthName(addMonths(before.through, 1))} to ${monthName(addMonths(draft.fromMonth, -1))}. Places type those amounts.`,
      );
    }
    if (later && later.fromMonth <= draft.throughMonth) {
      warnings.push(`It counts only until the rates that start in ${monthName(later.fromMonth)}.`);
    }
    const rows = examples(draft.rule as unknown as NumbersRule).map((e, i) => ({
      payCentavos: e.payCentavos,
      before: old ? { employeeCentavos: old[i].employeeCentavos, employerCentavos: old[i].employerCentavos } : null,
      after: { employeeCentavos: e.employeeCentavos, employerCentavos: e.employerCentavos },
      /** More than a quarter up or down: a typing mistake, or a big change of the law. */
      big: !!old && (far(old[i].employeeCentavos, e.employeeCentavos) || far(old[i].employerCentavos, e.employerCentavos)),
    }));
    if (rows.some((r) => r.big)) {
      warnings.push('Some amounts change by more than a quarter. Check the marked ones for a typing mistake.');
    }
    const result = {
      before: was ?? null,
      after: is,
      lines: is.lines.map((l, i) => ({
        name: l.name, before: was?.lines[i].value ?? null, after: l.value, changed: !!was && was.lines[i].value !== l.value,
      })),
      examples: rows,
      warnings,
      blocked: same && before.fromMonth !== draft.fromMonth
        ? 'These are the same numbers as before. Remove this draft and use "Still valid" instead.'
        : null,
    };
    return { ...result, seen: createHash('sha256').update(JSON.stringify(result)).digest('hex') };
  }

  private oneOf(r: Counting | undefined) {
    return r ? this.shape(r) : null;
  }

  private shape(r: Counting) {
    const numbers = r.numbers as unknown as RateNumbers;
    return {
      id: r.id,
      status: r.status,
      from: r.fromMonth,
      through: r.through,
      issuance: r.issuance,
      source: r.source,
      note: r.note,
      checkedOn: r.checkedOn,
      checkedBy: r.checkedByName,
      confirmedBy: r.confirmedByName,
      lines: inWords(r.benefit, numbers),
      numbers,
    };
  }
}

const NO_DRAFT = () => new NotFoundException('This draft is no longer here');
const json = (value: object) => value as unknown as Prisma.InputJsonObject;
const far = (a: number, b: number) => Math.abs(a - b) * 4 > Math.max(a, 1);

/** The database keeps the keys of JSON in its own order. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, sorted(v)]),
  );
}

/** One change per benefit at a time. */
const lockBenefit = (tx: Prisma.TransactionClient, benefit: OfficialBenefit) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`official-rate-${benefit}`}))`;

export async function nameOf(db: Prisma.TransactionClient, userId: string): Promise<string> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, email: true } });
  return `${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim() || u?.email || 'Super admin';
}

/** The same log as sign-ins, "view as owner" and the pay permission. */
export const record = (db: Prisma.TransactionClient, userId: string, type: string, meta: Prisma.InputJsonObject) =>
  db.authEvent.create({ data: { type, userId, meta } });
