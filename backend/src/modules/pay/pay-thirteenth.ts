import type { PayRecordStatus } from '@prisma/client';
import type { PayPerson } from './pay-hours';
import { addDays, type Period } from './pay-periods';
import { employedOn } from './pay-salary';
import { dayRange, pesos } from './pay-text';
import { thirteenthMonth } from './thirteenth-month';

/**
 * One person's 13th month in one year, from what is in the database. The rule itself is in thirteenth-month.ts.
 *
 * - It goes by the day pay was earned: a pay period that crosses New Year is cut there (pay-basic.ts).
 * - Only locked periods count. A reopened one stops counting until it is locked again, and nobody is asked again
 *   for the pay before it.
 * - Nothing is guessed: what isn't known makes the whole amount unknown, with a reason, until someone types it.
 */
export interface EarnedPart extends Period {
  /** Null = nobody knows: days without a rate, or amounts nobody typed. */
  basicCentavos: number | null;
}

export interface TypedBy {
  by: string;
  at: string;
}

/** Basic pay from before their first pay period here. Null when nothing is missing before it. */
export interface EarlierBasic {
  /** Everything before this day. */
  before: string;
  centavos: number | null;
  typed: TypedBy | null;
  /** Typed while their first period was another one. Not used. */
  old: { centavos: number; before: string } | null;
}

export interface ThirteenthPerson {
  memberId: string;
  name: string;
  employeeCode: string | null;
  startsOn: string | null;
  endsOn: string | null;
  earned: EarnedPart[];
  earlier: EarlierBasic | null;
  /** Locked and typed. */
  basicCentavos: number;
  /** Null = not known, `missing` says why. */
  thirteenthCentavos: number | null;
  paidCentavos: number;
  /** Below zero = more was paid than they earned so far. */
  leftCentavos: number | null;
  missing: string | null;
  how: string[];
  /** The payment being prepared. */
  now: { centavos: number | null; calculatedCentavos: number | null; typed: TypedBy | null };
}

/** Kept with a locked payment, so it never needs anything else again. */
export type LineDetail = Omit<ThirteenthPerson, 'memberId' | 'name' | 'employeeCode'>;
export interface PaymentDetail {
  placeName: string;
  notIncluded: string;
}

export interface PaymentView {
  id: string;
  year: number;
  number: number;
  paidOn: string;
  status: PayRecordStatus;
  lockedAt: string;
  lockedBy: string;
  reopenedAt: string | null;
  reopenedBy: string | null;
  reopenReason: string | null;
  people: number;
  totalCentavos: number;
}

/** Any day of a period is in the year. */
export const isInYear = (p: Period, year: number) => p.to >= `${year}-01-01` && p.from <= `${year}-12-31`;

export interface PersonInput {
  year: number;
  today: string;
  person: PayPerson;
  /** Every pay period that is or was locked, whatever the year. `has`: they are in it. */
  taken: (Period & { has: boolean })[];
  /** Theirs in this year, from the locked ones, oldest first. */
  locked: EarnedPart[];
  typedEarlier: { centavos: number; before: string; typed: TypedBy } | null;
  paidCentavos: number;
  typedNow: { centavos: number; typed: TypedBy } | null;
}

/** The first day they are in a pay period here, or the first day after all of them. Null = nothing was ever locked. */
function firstDayHere(taken: PersonInput['taken']): string | null {
  if (!taken.length) return null;
  const own = taken.filter((t) => t.has).map((t) => t.from).sort()[0];
  return own ?? addDays(taken.map((t) => t.to).sort().at(-1)!, 1);
}

export function thirteenthOf(input: PersonInput): ThirteenthPerson {
  const { year, person, typedEarlier, paidCentavos } = input;
  const { memberId, name, employeeCode, startsOn, endsOn } = person;
  const [first, next] = [`${year}-01-01`, `${year + 1}-01-01`];
  const here = firstDayHere(input.taken);
  const before = here !== null && here > next ? next : here;
  const startedOn = startsOn && startsOn > first ? startsOn : first;
  const isEarlier = before !== null && startedOn < before && (!endsOn || endsOn >= first);
  const fits = isEarlier && typedEarlier?.before === before;
  const earlier: EarlierBasic | null = isEarlier
    ? {
        before,
        centavos: fits ? typedEarlier.centavos : null,
        typed: fits ? typedEarlier.typed : null,
        old: typedEarlier && !fits ? { centavos: typedEarlier.centavos, before: typedEarlier.before } : null,
      }
    : null;

  const result = thirteenthMonth({
    year,
    today: input.today,
    startsOn,
    endsOn,
    earned: input.locked.map((e) => ({ ...e, isLocked: true })),
    earlierCentavos: earlier ? earlier.centavos : 0,
    paidCentavos,
  });
  // Locked without them while they worked here, after their first
  const without = input.taken
    .filter((t) => !t.has && here !== null && t.from > here && isInYear(t, year) && (employedOn(person, t.from) || employedOn(person, t.to)))
    .map((p) => dayRange(p.from, p.to));
  const missing =
    earlier && earlier.centavos === null && !startsOn
      ? `Type the basic pay earned before ${dayRange(before!, before!)}, or 0 if they started later.`
      : (result.missing ??
        (without.length ? `They are not in the locked period ${without.join(' and ')}. Reopen it to put it right, or type the amount to pay.` : null));
  const isKnown = missing === null && result.centavos !== null;
  const thirteenthCentavos = isKnown ? result.centavos : null;
  const leftCentavos = isKnown ? result.centavos! - paidCentavos : null;
  const calculatedCentavos = isKnown ? result.leftCentavos : null;
  return {
    memberId,
    name,
    employeeCode,
    startsOn,
    endsOn,
    earned: input.locked,
    earlier,
    basicCentavos: input.locked.reduce((n, e) => n + (e.basicCentavos ?? 0), 0) + (earlier?.centavos ?? 0),
    thirteenthCentavos,
    paidCentavos,
    leftCentavos,
    missing,
    how: [
      ...(isKnown ? result.how : []),
      ...(leftCentavos !== null && leftCentavos < 0 ? [`${pesos(-leftCentavos)} more was paid than the 13th month so far`] : []),
    ],
    now: { centavos: input.typedNow?.centavos ?? calculatedCentavos, calculatedCentavos, typed: input.typedNow?.typed ?? null },
  };
}
