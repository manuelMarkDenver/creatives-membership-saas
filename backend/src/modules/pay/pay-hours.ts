import { NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { localDateOf, type HoursDay } from '../access/hours-report';
import { HoursService } from '../access/hours.service';
import { worksShifts } from '../access/shift-days';
import { resolvePlaceConfig } from '../place-types/place-types';
import type { Period } from './pay-periods';
import { employedOn } from './pay-salary';

/**
 * The only way the pay module reads hours and places. Another product could feed it by writing its own
 * version of this file. Pay uses paid time only, never total time.
 */
export interface PayPerson {
  memberId: string;
  name: string;
  nickname: string | null;
  employeeCode: string | null;
  /** First and last day employed, YYYY-MM-DD. Null = not known, and still here. */
  startsOn: string | null;
  endsOn: string | null;
  /** Taken off the list without a last day: `endsOn` is the day that was done. */
  isRemoved: boolean;
  /** No fixed hours: nothing is ever missing, and pay never comes from the hours. */
  flexible: boolean;
}

export interface PayDay {
  memberId: string;
  date: string;
  taps: { at: string; direction: 'IN' | 'OUT' }[];
  paidSeconds: number;
  /** Tapped in and never out. */
  missingTapOut: boolean;
  /** Tapped in and working right now, so nothing is missing yet. */
  inNow: boolean;
  stretches: PayStretch[];
}

/** From a tap in to its tap out, and the paid parts of it. */
export interface PayStretch {
  startsAt: string;
  /** Null = never tapped out, or still in. */
  endsAt: string | null;
  /** Without the unpaid breaks. Together they are the day's paid time. */
  paid: { startsAt: string; endsAt: string }[];
}

export interface PayHours {
  /** Whose pay this place works out, by name: employed on any of these days, or with taps in them. */
  people: PayPerson[];
  /** Everyone's days, oldest first, also of people who aren't in `people` (any more). */
  days: PayDay[];
}

/** Prisma, or one of its transactions. */
export type Db = PrismaService | Prisma.TransactionClient;

export const todayInManila = () => localDateOf(new Date());

/** Who is paid here: everyone at time-clock places, else the staff. */
export async function payPlace(db: Db, tenantId: string) {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { placeType: true, featureOverrides: true },
  });
  if (!tenant) throw new NotFoundException('Place not found');
  const { features } = resolvePlaceConfig(
    tenant.placeType,
    tenant.featureOverrides,
  );
  const everyone = worksShifts(tenant.placeType, false);
  return {
    isOn: features.staffPay,
    isPaid: (p: { isStaff: boolean }) =>
      everyone || (features.staffHours && p.isStaff),
  };
}

/** Everyone with a profile here, removed ones too. Without nicknames: those come with the hours. */
async function readProfiles(db: Db, tenantId: string, memberId?: string): Promise<{ person: PayPerson; isStaff: boolean }[]> {
  const profiles = await db.gymMemberProfile.findMany({
    where: { tenantId, ...(memberId && { userId: memberId }) },
    select: {
      userId: true,
      isStaff: true,
      externalMemberId: true,
      joinedDate: true,
      endedOn: true,
      deletedAt: true,
      flexibleHours: true,
      user: { select: { firstName: true, lastName: true } },
    },
  });
  return profiles.map((p) => ({
    isStaff: p.isStaff,
    person: {
      memberId: p.userId,
      name: `${p.user.firstName ?? ''} ${p.user.lastName ?? ''}`.trim() || 'Unknown',
      nickname: null,
      employeeCode: p.externalMemberId,
      startsOn: p.joinedDate ? localDateOf(p.joinedDate) : null,
      endsOn: p.endedOn ?? (p.deletedAt ? localDateOf(p.deletedAt) : null),
      isRemoved: !p.endedOn && !!p.deletedAt,
      flexible: p.flexibleHours,
    },
  }));
}

/** On any day of a period. A last day before the first one is a mistake: they are on no day then. */
const employedIn = (person: PayPerson, period: Period) => {
  const { startsOn, endsOn } = person;
  return (
    (!startsOn || startsOn <= period.to) &&
    (!endsOn || endsOn >= period.from) &&
    (!startsOn || !endsOn || employedOn(person, startsOn))
  );
};

/** Who is or was paid here on any day of a period, without reading any hours. */
export async function readPeople(db: Db, tenantId: string, period: Period): Promise<PayPerson[]> {
  const { isPaid } = await payPlace(db, tenantId);
  return (await readProfiles(db, tenantId)).filter((p) => isPaid(p) && employedIn(p.person, period)).map((p) => p.person);
}

export async function readHours(
  db: Db,
  tenantId: string,
  period: Period,
  memberId?: string,
): Promise<PayHours> {
  const { isPaid } = await payPlace(db, tenantId);
  // It only reads, so a transaction does as well.
  const report = await new HoursService(db as PrismaService).getHours(
    { id: '', role: Role.OWNER, tenantId },
    { ...period, memberId },
  );
  const nicknames = new Map(report.people.map((p) => [p.id, p.nickname]));
  const profiles = (await readProfiles(db, tenantId, memberId)).map(({ person, isStaff }) => ({
    person: { ...person, nickname: nicknames.get(person.memberId) ?? null },
    isStaff,
  }));
  const known = new Map<string, PayPerson>(profiles.map(({ person }) => [person.memberId, person]));
  const people = new Map<string, PayPerson>();
  for (const p of profiles) if (isPaid(p) && employedIn(p.person, period)) people.set(p.person.memberId, p.person);
  const days: PayDay[] = [];
  for (const r of report.rows) {
    if (r.tapCount === 0) continue; // all its taps were cancelled
    if (!people.has(r.memberId) && isPaid(r))
      people.set(
        r.memberId,
        known.get(r.memberId) ?? {
          memberId: r.memberId,
          name: r.name,
          nickname: r.nickname,
          employeeCode: null,
          startsOn: null,
          endsOn: null,
          isRemoved: false,
          flexible: false,
        },
      );
    const flexible = known.get(r.memberId)?.flexible ?? false;
    days.push({
      memberId: r.memberId,
      date: r.date,
      taps: r.taps.map(({ at, direction }) => ({ at, direction })),
      paidSeconds: r.paidSeconds,
      missingTapOut: r.missingTapOut && !r.atWork && !flexible,
      inNow: r.atWork && !flexible,
      stretches: stretchesOf(r),
    });
  }
  return {
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
    days: days.sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/** The same time as `paidSeconds` (hours-report.ts), as from and to. */
function stretchesOf({ taps, activityPeriods, lastOut }: Pick<HoursDay, 'taps' | 'activityPeriods' | 'lastOut'>): PayStretch[] {
  const breaks = activityPeriods
    .filter((p) => !p.paid && p.end && lastOut && p.end <= lastOut)
    .map((p) => ({ from: p.start, to: p.end as string }))
    .sort((a, b) => a.from.localeCompare(b.from));
  const found: PayStretch[] = [];
  for (let i = 0; i < taps.length; i += 2) {
    const startsAt = taps[i].at;
    const endsAt = taps[i + 1]?.at ?? null;
    const paid: PayStretch['paid'] = [];
    if (endsAt) {
      let at = startsAt;
      for (const b of breaks) {
        if (b.to <= at || b.from >= endsAt) continue;
        if (b.from > at) paid.push({ startsAt: at, endsAt: b.from });
        at = b.to;
      }
      if (at < endsAt) paid.push({ startsAt: at, endsAt });
    }
    found.push({ startsAt, endsAt, paid });
  }
  return found;
}

/** Changes when the hours of a day do. */
export const dayMark = (day: Pick<PayDay, 'taps' | 'paidSeconds'>) =>
  `${day.paidSeconds}|${day.taps.map((t) => t.at).join()}`;
