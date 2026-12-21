import { SyncPushService } from './sync-push.service';

/** Just enough of Prisma for the ACTIVITY path. */
function fakePrisma(opts: { activityExists?: boolean } = {}) {
  const syncEvents = new Map<string, any>();
  const events: any[] = [];
  const tx = {
    branch: { findFirst: jest.fn(async ({ where }: any) => (where.id === 'branch-a' ? { id: 'branch-a' } : null)) },
    gymMemberProfile: {
      findFirst: jest.fn(async ({ where }: any) => (where.userId === 'ana' ? { id: 'p1', userId: 'ana' } : null)),
    },
    activity: {
      findFirst: jest.fn(async ({ where }: any) => {
        if (opts.activityExists === false) return null;
        const all = [
          { id: 'dota', code: 'dota', name: 'Dota', kind: 'CUSTOM' },
          { id: 'in-id', code: 'in', name: 'IN', kind: 'DEFAULT' },
        ];
        return all.find((a) => (where.id ? a.id === where.id : a.code === where.code)) ?? null;
      }),
    },
    event: { create: jest.fn(async ({ data }: any) => events.push(data)) },
    syncEvent: { create: jest.fn(async ({ data }: any) => syncEvents.set(data.id, data)) },
  };
  const prisma = {
    syncEvent: {
      findUnique: jest.fn(async ({ where }: any) => syncEvents.get(where.id) ?? null),
      create: jest.fn(async ({ data }: any) => syncEvents.set(data.id, data)),
    },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  return { prisma, events, syncEvents };
}

const ctx = { tenantId: 't1', terminalId: 'term-1' };
const activityEvent = (over: Record<string, unknown> = {}) => ({
  id: 'ev-1',
  type: 'ACTIVITY',
  entityId: 'act-1',
  createdAt: Date.parse('2026-12-20T02:00:00Z'),
  deviceCreatedAt: Date.parse('2026-12-20T02:00:00Z'),
  payload: {
    id: 'act-1',
    tenantId: 't1',
    branchId: 'branch-a',
    deviceId: 'term-1',
    cardUid: 'CARD-TEST-1',
    memberId: 'ana',
    activityId: 'dota',
    activityName: 'Dota',
    action: 'START',
    at: Date.parse('2026-12-20T02:00:00Z'),
    deviceWallClockAt: Date.parse('2026-12-20T02:00:00Z'),
    ...over,
  },
});

describe('SyncPushService ACTIVITY events', () => {
  it('stores a START as an ACTIVITY_START event (never ACCESS_ALLOW) and accepts it', async () => {
    const { prisma, events } = fakePrisma();
    const svc = new SyncPushService(prisma as any);
    const res = await svc.push(ctx, [activityEvent()]);
    expect(res.accepted).toEqual(['ev-1']);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'ACTIVITY_START',
      gymId: 'branch-a',
      memberId: 'ana',
      meta: expect.objectContaining({ activityId: 'dota', activityCode: 'dota', activityName: 'Dota' }),
    });
  });

  it('is idempotent: the same event id again is accepted without a second write', async () => {
    const { prisma, events } = fakePrisma();
    const svc = new SyncPushService(prisma as any);
    await svc.push(ctx, [activityEvent()]);
    const again = await svc.push(ctx, [activityEvent()]);
    expect(again.accepted).toEqual(['ev-1']);
    expect(events).toHaveLength(1);
  });

  it('refuses an unknown activity or a bad action as INVALID_EVENT instead of stalling', async () => {
    const { prisma, syncEvents } = fakePrisma({ activityExists: false });
    const svc = new SyncPushService(prisma as any);
    const res = await svc.push(ctx, [
      activityEvent(),
      { ...activityEvent({ action: 'PAUSE' }), id: 'ev-2' },
      { ...activityEvent(), id: 'ev-3', type: 'TAP', payload: { nope: true } },
    ]);
    expect(res.accepted).toEqual([]);
    expect(res.rejected.map((r) => [r.id, r.code])).toEqual([
      ['ev-1', 'INVALID_EVENT'],
      ['ev-2', 'INVALID_EVENT'],
      ['ev-3', 'INVALID_EVENT'],
    ]);
    expect(syncEvents.get('ev-1')?.status).toBe('REJECTED');
  });

  it('a member not (yet) on the server is rejected without being stored, so a resend is judged again', async () => {
    const { prisma, syncEvents } = fakePrisma();
    const svc = new SyncPushService(prisma as any);
    const res = await svc.push(ctx, [activityEvent({ memberId: 'someone-else' })]);
    expect(res.rejected[0].code).toBe('MEMBER_NOT_FOUND');
    expect(syncEvents.has('ev-1')).toBe(false);
  });

  it('finds the activity by code when the id is unknown (code is stable)', async () => {
    const { prisma, events } = fakePrisma();
    const svc = new SyncPushService(prisma as any);
    const res = await svc.push(ctx, [activityEvent({ activityId: 'gone', activityCode: 'dota' })]);
    expect(res.accepted).toEqual(['ev-1']);
    expect(events[0].meta).toMatchObject({ activityId: 'dota', activityCode: 'dota' });
  });

  it('an older tablet without activityCode still works; the server fills in the code', async () => {
    const { prisma, events } = fakePrisma();
    const svc = new SyncPushService(prisma as any);
    const ev = activityEvent();
    delete (ev.payload as any).activityCode;
    await svc.push(ctx, [ev]);
    expect(events[0].meta.activityCode).toBe('dota');
  });

  it('refuses IN / OUT as an activity (those are plain taps)', async () => {
    const { prisma, events } = fakePrisma();
    const svc = new SyncPushService(prisma as any);
    const res = await svc.push(ctx, [activityEvent({ activityId: 'in-id' })]);
    expect(res.rejected.map((r) => r.code)).toEqual(['INVALID_EVENT']);
    expect(events).toHaveLength(0);
  });
});
