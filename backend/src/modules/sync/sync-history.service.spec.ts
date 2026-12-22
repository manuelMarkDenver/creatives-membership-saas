import { HISTORY_DAYS, HISTORY_PAGE, SyncHistoryService } from './sync-history.service';

const NOW = Date.now();
const tap = (id: string, minutesAgo: number, more: Record<string, unknown> = {}) => ({
  id,
  type: 'ACCESS_ALLOW',
  cardUid: '0000000001',
  memberId: 'm1',
  createdAt: new Date(NOW - minutesAgo * 60_000),
  meta: { syncEventId: `tablet-${id}`, reason: 'OK' },
  ...more,
});
function service(rows: any[]) {
  const findMany = jest.fn(async (_args: any) => rows);
  return { findMany, svc: new SyncHistoryService({ event: { findMany } } as any) };
}

describe('SyncHistoryService', () => {
  it("sends taps and activities with the tablet's own ids", async () => {
    const { svc } = service([
      tap('e3', 1, { type: 'ACTIVITY_START', meta: { syncEventId: 'a1', activityId: 'lunch', activityCode: 'lunch', activityName: 'Lunch' } }),
      tap('e2', 2, { type: 'ACCESS_DENY_UNKNOWN', memberId: null, meta: null }),
      tap('e1', 3),
    ]);
    const res = await svc.history('t1', 'b1');
    expect(res.nextBefore).toBeNull();
    expect(res.taps.map((t) => [t.id, t.result, t.reason, t.memberId])).toEqual([
      ['e2', 'DENY_UNKNOWN', null, null],
      ['tablet-e1', 'ALLOW', 'OK', 'm1'],
    ]);
    expect(res.activities).toEqual([
      expect.objectContaining({ id: 'a1', memberId: 'm1', activityId: 'lunch', activityName: 'Lunch', action: 'START', at: NOW - 60_000 }),
    ]);
  });

  it("asks only for this branch of this place, the last 30 days, and nothing that isn't a tap", async () => {
    const { svc, findMany } = service([]);
    await svc.history('t1', 'b1', 'not a cursor');
    const { where } = findMany.mock.calls[0][0];
    expect(where).toMatchObject({ gymId: 'b1', gym: { tenantId: 't1' } });
    expect(where.OR).toBeUndefined();
    expect(where.type.in).toContain('ACCESS_ADMIN_CARD');
    expect(where.type.in).not.toContain('CARD_ASSIGNED');
    const days = (Date.now() - where.createdAt.gte.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(HISTORY_DAYS, 2);
  });

  it('works for a made-up tap of a sample place and sends no other details', async () => {
    const { svc } = service([tap('e1', 1, { meta: { source: 'demo', leaveReason: 'sick', pay: 100 } })]);
    const { taps } = await svc.history('t1', 'b1');
    expect(taps).toEqual([{ id: 'e1', cardUid: '0000000001', memberId: 'm1', result: 'ALLOW', reason: null, at: NOW - 60_000 }]);
  });

  it('goes on after the last one sent', async () => {
    const rows = Array.from({ length: HISTORY_PAGE + 1 }, (_, i) => tap(`e${i}`, i));
    const { svc, findMany } = service(rows);
    const first = await svc.history('t1', 'b1');
    expect(first.taps).toHaveLength(HISTORY_PAGE);
    const last = rows[HISTORY_PAGE - 1];
    expect(first.nextBefore).toBe(`${last.createdAt.getTime()}_${last.id}`);
    await svc.history('t1', 'b1', first.nextBefore);
    expect(findMany.mock.calls[1][0].where.OR).toEqual([
      { createdAt: { lt: last.createdAt } },
      { createdAt: last.createdAt, id: { lt: last.id } },
    ]);
  });
});
