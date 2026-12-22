import { SyncPullService } from './sync-pull.service';
import { SyncPushService } from './sync-push.service';
import { fakeActivityPrisma } from '../activities/activities.fake';

const at = new Date('2026-12-22T00:00:00Z');
const row = (uid: string, memberId: string | null, type = 'MONTHLY') => ({ tenantId: 't1', uid, type, memberId, updatedAt: at });

describe('our own test cards', () => {
  it("a place gets its own rows, also on a sync after the first, and the card's real place doesn't matter", async () => {
    const none = { findMany: jest.fn(async () => []) };
    const testCard = { findMany: jest.fn(async (_: any) => [row('1', 'ana'), row('2', null), row('3', null, 'SUPER_ADMIN')]) };
    const prisma = {
      ...fakeActivityPrisma([]).prisma,
      tenant: { findUnique: async () => ({}) },
      branch: { findMany: async () => [{ id: 'b1', name: 'Home', isMainBranch: true, deletedAt: null, updatedAt: at, dailyWalkInAmount: 0 }] },
      gymMemberProfile: none, card: none, inventoryCard: none, memberPayment: none, gymMembershipPlan: none, gymMemberSubscription: none, user: none, testCard,
    };
    const pull = new SyncPullService(prisma as any);
    const first = await pull.pull('t1', null);
    const seen = (r: typeof first) => r.changes.cards.map((c) => [c.uid, c.memberId, c.status, c.type, c.branchId]);
    const expected = [
      ['1', 'ana', 'ASSIGNED', 'MONTHLY', 'b1'],
      ['2', null, 'AVAILABLE', 'MONTHLY', 'b1'],
      ['3', null, 'ASSIGNED', 'SUPER_ADMIN', 'b1'],
    ];
    expect(seen(first)).toEqual(expected);
    expect(seen(await pull.pull('t1', first.nextCursor))).toEqual(expected);
    expect(testCard.findMany).toHaveBeenCalledWith({ where: { tenantId: 't1' } });
  });

  function push(card: ReturnType<typeof row> | null) {
    const real = { findUnique: jest.fn(async () => null), update: jest.fn(), upsert: jest.fn() };
    const testCard = { findUnique: jest.fn(async () => card), update: jest.fn() };
    const tx = {
      branch: { findFirst: async () => ({ id: 'b1' }), findMany: async () => [{ id: 'b1' }] },
      gymMemberProfile: { findFirst: async ({ where }: any) => ({ id: 'p', userId: where.userId }) },
      card: real, inventoryCard: real, testCard,
      syncEvent: { create: jest.fn() },
    };
    const prisma = { syncEvent: { findUnique: async () => null, create: async () => ({}) }, $transaction: async (fn: any) => fn(tx) };
    const send = (type: string, memberId: string | null) =>
      new SyncPushService(prisma as any).push({ tenantId: 't1', terminalId: 'x' }, [
        { id: 'e1', type, entityId: '1', createdAt: 1, deviceCreatedAt: 1, payload: { cardUid: '1', memberId, branchId: 'b1', staffId: null } },
      ]);
    return { send, testCard, real };
  }

  it('giving a spare one or turning one off changes only this place', async () => {
    const spare = push(row('1', null));
    expect((await spare.send('CARD_ASSIGNED', 'ana')).accepted).toEqual(['e1']);
    expect(spare.testCard.update.mock.calls[0][0]).toMatchObject({ where: { tenantId_uid: { tenantId: 't1', uid: '1' } }, data: { memberId: 'ana' } });
    const given = push(row('1', 'ana'));
    expect((await given.send('CARD_DISABLED', 'ana')).accepted).toEqual(['e1']);
    expect(given.testCard.update.mock.calls[0][0].data).toEqual({ memberId: null });
    for (const { real } of [spare, given]) expect([...real.update.mock.calls, ...real.upsert.mock.calls]).toEqual([]);
  });

  it("someone else's card or the admin card can't be given away", async () => {
    for (const card of [row('1', 'ben'), row('1', null, 'SUPER_ADMIN')]) {
      const { send, testCard } = push(card);
      expect((await send('CARD_ASSIGNED', 'ana')).rejected[0]?.code).toBe('CARD_NOT_AVAILABLE');
      expect(testCard.update).not.toHaveBeenCalled();
    }
  });

  it('any other card goes the normal way', async () => {
    const { send } = push(null);
    expect((await send('CARD_ASSIGNED', 'ana')).rejected[0]?.message).toBe('Card is not in inventory');
  });
});
