import type { GymMemberSubscription, Prisma } from '@prisma/client';
import { addDays, isPassCurrent, passDate } from './pass-dates';
import { FROZEN, isHidden } from './pass-changes';

/**
 * Where each member stands. A member has one row per period they bought, so counting rows counts
 * people who renew several times over; lists and counts of members go through here instead.
 */
const FIELDS = {
  id: true,
  memberId: true,
  branchId: true,
  status: true,
  startDate: true,
  endDate: true,
  createdAt: true,
  cancellationReason: true,
} satisfies Prisma.GymMemberSubscriptionSelect;

export type Period = Pick<GymMemberSubscription, keyof typeof FIELDS>;

export interface MemberStanding {
  memberId: string;
  standing: 'ACTIVE' | 'EXPIRED' | 'CANCELLED' | 'FROZEN';
  /** The period that says so: the one the pass runs to, or the last one they had. */
  period: Period;
  /** First day of their first period: when they became a member. */
  since: Date;
}

export function standingsOf(
  periods: Period[],
  at: Date | number = Date.now(),
): MemberStanding[] {
  const byMember = new Map<string, Period[]>();
  for (const p of periods) {
    if (isHidden(p)) continue; // a sale that never was, or an old copy
    const list = byMember.get(p.memberId);
    if (list) list.push(p);
    else byMember.set(p.memberId, [p]);
  }
  return [...byMember].map(([memberId, list]) => {
    const running = list.filter(
      (p) => p.status === 'ACTIVE' && isPassCurrent(p.endDate, at),
    );
    const latest = (a: Period, b: Period) => (b.endDate > a.endDate ? b : a);
    const newest = list.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    const since = list.reduce(
      (a, p) => (p.startDate < a ? p.startDate : a),
      list[0].startDate,
    );
    if (running.length > 0) {
      const period = running.reduce(latest);
      return { memberId, standing: 'ACTIVE', period, since };
    }
    if (newest.status === 'CANCELLED') {
      const standing = newest.cancellationReason === FROZEN ? 'FROZEN' : 'CANCELLED';
      return { memberId, standing, period: newest, since };
    }
    const kept = list.filter((p) => p.status !== 'CANCELLED');
    return {
      memberId,
      standing: 'EXPIRED',
      period: kept.reduce(latest),
      since,
    };
  });
}

/** Everyone who has or had a pass, except staff and people who were deleted. */
export async function memberStandings(
  db: Pick<Prisma.TransactionClient, 'gymMemberSubscription'>,
  tenantId: string | undefined,
): Promise<MemberStanding[]> {
  return standingsOf(
    await db.gymMemberSubscription.findMany({
      where: {
        tenantId,
        member: {
          role: 'CLIENT',
          deletedAt: null,
          gymMemberProfile: { deletedAt: null, isStaff: false },
        },
      },
      select: FIELDS,
    }),
  );
}

/** Members whose pass is still good but ends within `days` days, soonest first. */
export function endingSoon(
  members: MemberStanding[],
  days: number,
): MemberStanding[] {
  const until = addDays(passDate(), days);
  return members
    .filter((m) => m.standing === 'ACTIVE' && m.period.endDate <= until)
    .sort(soonestFirst);
}

export const soonestFirst = (a: MemberStanding, b: MemberStanding): number =>
  a.period.endDate.getTime() - b.period.endDate.getTime() ||
  a.memberId.localeCompare(b.memberId);
