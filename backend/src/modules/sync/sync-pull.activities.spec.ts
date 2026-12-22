import { SyncPullService } from './sync-pull.service';
import { fakeActivityPrisma } from '../activities/activities.fake';

/** Just enough of Prisma for pull(): no branches, members, cards, payments or staff. */
function pullPrisma(seed: Parameters<typeof fakeActivityPrisma>[0]) {
  const { prisma: act, rows } = fakeActivityPrisma(seed);
  const none = { findMany: jest.fn(async () => []) };
  const prisma = {
    ...act,
    tenant: { findUnique: jest.fn(async () => ({ crossBranchAccessEnabled: false })) },
    branch: none,
    gymMemberProfile: none,
    card: none,
    inventoryCard: none,
    testCard: { findMany: async () => [] },
    memberPayment: none,
    gymMembershipPlan: { findMany: async () => [] },
    gymMemberSubscription: none,
    user: none,
  };
  return { prisma, rows };
}

describe('SyncPullService activities', () => {
  it('sends custom ones in activities (removed as archived) and IN / OUT only in activityDefaults', async () => {
    const { prisma } = pullPrisma([
      { code: 'lunch', name: 'Lunch', sortOrder: 0 },
      { code: 'nap', name: 'Nap', sortOrder: 1, archivedAt: new Date() },
    ]);
    const res = await new SyncPullService(prisma as any).pull('t1', null);
    expect(res.changes.activities.map((a) => [a.code, a.kind, a.archived])).toEqual([
      ['lunch', 'CUSTOM', false],
      ['nap', 'CUSTOM', true],
    ]);
    expect(res.changes.activityDefaults.map((a) => [a.code, a.kind, a.name])).toEqual([
      ['in', 'DEFAULT', 'IN'],
      ['out', 'DEFAULT', 'OUT'],
    ]);
  });

  it('a tenant without custom ones sends an empty menu (a 0.1.23 tablet shows no menu)', async () => {
    const { prisma } = pullPrisma([]);
    const res = await new SyncPullService(prisma as any).pull('t1', null);
    expect(res.changes.activities).toEqual([]);
    expect(res.changes.activityDefaults).toHaveLength(2);
  });
});
