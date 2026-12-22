import { NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { localDateOf } from '../access/hours-report';
import { HoursService } from '../access/hours.service';
import { worksShifts } from '../access/shift-days';
import { resolvePlaceConfig } from '../place-types/place-types';
import type { Period } from './pay-periods';

/**
 * The only way the pay module reads hours and places. Another product could feed it by writing its own
 * version of this file. Pay uses paid time only, never total time.
 */
export interface PayPerson {
  memberId: string;
  name: string;
  nickname: string | null;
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
  /** Whose pay this place works out, by name: the people now, and anyone else with taps in these days. */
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
  const people = new Map<string, PayPerson>();
  for (const p of report.people)
    if (isPaid(p) && (!memberId || p.id === memberId))
      people.set(p.id, { memberId: p.id, name: p.name, nickname: p.nickname });
  const days: PayDay[] = [];
  for (const r of report.rows) {
    if (r.tapCount === 0) continue; // all its taps were cancelled
    if (!people.has(r.memberId) && isPaid(r))
      people.set(r.memberId, {
        memberId: r.memberId,
        name: r.name,
        nickname: r.nickname,
      });
    days.push({
      memberId: r.memberId,
      date: r.date,
      taps: r.taps.map(({ at, direction }) => ({ at, direction })),
      paidSeconds: r.paidSeconds,
      missingTapOut: r.missingTapOut && !r.atWork,
      inNow: r.atWork,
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
