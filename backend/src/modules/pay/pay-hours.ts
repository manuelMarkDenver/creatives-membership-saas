import { NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { localDateOf } from '../access/hours-report';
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
  const nicknames = new Map(report.people.map((p) => [p.id, p.nickname]));
  const known = new Map<string, PayPerson>(
    profiles.map((p) => [
      p.userId,
      {
        memberId: p.userId,
        name: `${p.user.firstName ?? ''} ${p.user.lastName ?? ''}`.trim() || 'Unknown',
        nickname: nicknames.get(p.userId) ?? null,
        employeeCode: p.externalMemberId,
        startsOn: p.joinedDate ? localDateOf(p.joinedDate) : null,
        endsOn: p.endedOn ?? (p.deletedAt ? localDateOf(p.deletedAt) : null),
        isRemoved: !p.endedOn && !!p.deletedAt,
        flexible: p.flexibleHours,
      },
    ]),
  );
  const people = new Map<string, PayPerson>();
  for (const p of profiles) {
    const person = known.get(p.userId)!;
    const { startsOn, endsOn } = person;
    if (
      isPaid(p) &&
      (!startsOn || startsOn <= period.to) &&
      (!endsOn || endsOn >= period.from) &&
      // A last day before the first one is a mistake: they are on no day then
      (!startsOn || !endsOn || employedOn(person, startsOn))
    )
      people.set(p.userId, person);
  }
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
    });
  }
  return {
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
    days: days.sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/** Changes when the hours of a day do. */
export const dayMark = (day: Pick<PayDay, 'taps' | 'paidSeconds'>) =>
  `${day.paidSeconds}|${day.taps.map((t) => t.at).join()}`;
