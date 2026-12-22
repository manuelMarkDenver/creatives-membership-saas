import type { Prisma } from '@prisma/client';
import { passDate } from '../gym/passes/pass-dates';
import { ignoresExpiry } from '../place-types/place-types';

type Db = Prisma.TransactionClient;

/**
 * THE count of people a place is billed for: distinct active people across all its branches.
 *
 * - Members only (role CLIENT): owners, managers, staff and super admins never count.
 * - Not deleted (on the web or by a tablet) and not switched off (suspended).
 * - Where passes expire (gyms): only people whose pass is valid now, the same test a tap uses, and
 *   the staff who tap for their hours (they need no pass).
 * - Where nobody expires (office, home...): everyone active. A cancelled person counts only while
 *   they still have a working card.
 */
export async function countBillablePeople(
  db: Db,
  tenantId: string,
  now: Date = new Date(),
): Promise<number> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { placeType: true, featureOverrides: true },
  });
  if (!tenant) return 0;
  const everyone = ignoresExpiry(tenant.placeType, tenant.featureOverrides);
  // A pass is good through its whole end date, Manila time: the same rule as a tap.
  const today = passDate(now);
  return db.user.count({
    where: {
      role: 'CLIENT',
      deletedAt: null,
      gymMemberProfile: {
        is: {
          tenantId,
          deletedAt: null,
          status: { not: 'SUSPENDED' },
        },
      },
      ...(everyone
        ? {
            OR: [
              {
                gymMemberProfile: {
                  is: { status: { notIn: ['CANCELLED', 'INACTIVE'] } },
                },
              },
              { cards: { some: { active: true } } },
            ],
          }
        : {
            OR: [
              { gymMemberProfile: { is: { isStaff: true } } },
              {
                gymMemberSubscriptions: {
                  some: {
                    tenantId,
                    status: 'ACTIVE',
                    startDate: { lte: today },
                    endDate: { gte: today },
                  },
                },
              },
            ],
          }),
    },
  });
}
