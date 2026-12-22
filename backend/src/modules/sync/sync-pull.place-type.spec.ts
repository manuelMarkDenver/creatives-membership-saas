import { SyncPullService } from './sync-pull.service';
import { fakeActivityPrisma } from '../activities/activities.fake';

function pullPrisma(tenant: Record<string, unknown> | null) {
  const { prisma: act } = fakeActivityPrisma([]);
  const none = { findMany: jest.fn(async () => []) };
  return {
    ...act,
    tenant: { findUnique: jest.fn(async () => tenant) },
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
}

describe('SyncPullService place type', () => {
  it('a gym: gym words, passes, expiry checked', async () => {
    const res = await new SyncPullService(
      pullPrisma({ placeType: 'gym' }) as any,
    ).pull('t1', null);
    expect(res.placeType?.key).toBe('gym');
    expect(res.placeType?.words.person).toBe('Member');
    expect(res.policy?.ignoreExpiry).toBe(false);
  });

  it('a home: no money, nobody expires on the tablet', async () => {
    const res = await new SyncPullService(
      pullPrisma({
        placeType: 'home',
        featureOverrides: { expiry: true },
      }) as any,
    ).pull('t1', null);
    expect(res.placeType?.memberBilling).toBe('NONE');
    expect(res.placeType?.features.revenue).toBe(false);
    expect(res.policy?.ignoreExpiry).toBe(true);
  });

  it('a gym with expiry switched off sends ignoreExpiry', async () => {
    const res = await new SyncPullService(
      pullPrisma({
        placeType: 'gym',
        featureOverrides: { expiry: false },
      }) as any,
    ).pull('t1', null);
    expect(res.placeType?.features.expiry).toBe(false);
    expect(res.policy?.ignoreExpiry).toBe(true);
  });
});
