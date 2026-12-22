import { Role } from '@prisma/client';
import { HoursService } from './hours.service';
import { fakeActivityPrisma } from '../activities/activities.fake';

const at = (local: string) => new Date(`${local}:00+08:00`);

function hoursPrisma(seed: Parameters<typeof fakeActivityPrisma>[0], activityEvents: any[]) {
  const { prisma: act, rows } = fakeActivityPrisma(seed);
  const taps = [
    { id: 'tap-1', memberId: 'ana', gymId: 'b1', createdAt: at('2026-12-21T09:00') },
    { id: 'tap-2', memberId: 'ana', gymId: 'b1', createdAt: at('2026-12-21T17:00') },
  ];
  const prisma = {
    ...act,
    branch: { findMany: jest.fn(async () => [{ id: 'b1', name: 'Main' }]) },
    tenant: { findUnique: async () => ({ placeType: 'home' }) },
    gymMemberProfile: {
      findMany: jest.fn(async () => [{ userId: 'ana', profileMetadata: {}, user: { firstName: 'Test', lastName: 'Person' } }]),
    },
    event: {
      findMany: jest.fn(async ({ where }: any) => (where.type === 'ACCESS_ALLOW' ? taps : activityEvents)),
    },
    user: { findMany: jest.fn(async () => []) },
    eventCorrection: { findMany: jest.fn(async () => []) },
  };
  return { prisma, rows };
}

const caller = { id: 'owner', role: Role.OWNER, tenantId: 't1' };
const query = { from: '2026-12-21', to: '2026-12-21' };
let nextEv = 1;
const ev = (type: string, local: string, meta: Record<string, unknown>) => ({
  id: `ev-${nextEv++}`,
  memberId: 'ana',
  gymId: 'b1',
  type,
  createdAt: at(local),
  meta,
});

describe('HoursService activities and labels', () => {
  it('labels are IN / OUT by default and follow a rename', async () => {
    const { prisma } = hoursPrisma([], []);
    const svc = new HoursService(prisma as any);
    expect((await svc.getHours(caller, query)).labels).toEqual({ in: 'IN', out: 'OUT' });
    const outRow = (await prisma.activity.findMany({ where: { code: 'out' } }))[0];
    await prisma.activity.update({ where: { id: outRow.id }, data: { name: 'Away' } });
    expect((await svc.getHours(caller, query)).labels).toEqual({ in: 'IN', out: 'Away' });
  });

  it('keys by id, falls back to code, never the name; a removed one still shows under its current name', async () => {
    const { prisma } = hoursPrisma(
      [{ id: 'lunch-id', code: 'lunch', name: 'Long lunch', archivedAt: new Date() }],
      [
        // Stored name is old and the id unknown (e.g. made elsewhere): the code finds it.
        ev('ACTIVITY_START', '2026-12-21T12:00', { activityId: 'other-id', activityCode: 'lunch', activityName: 'Lunch' }),
        ev('ACTIVITY_END', '2026-12-21T13:00', { activityId: 'lunch-id', activityName: 'Something else' }),
      ],
    );
    const report = await new HoursService(prisma as any).getHours(caller, query);
    expect(report.activities).toEqual([{ id: 'lunch-id', code: 'lunch', name: 'Long lunch', archived: true, paid: true }]);
    expect(report.rows[0].activities).toEqual([{ activityId: 'lunch-id', name: 'Long lunch', seconds: 3600 }]);
  });

  it('an activity no longer in the catalog shows with the name stored in its events', async () => {
    const { prisma } = hoursPrisma(
      [],
      [
        ev('ACTIVITY_START', '2026-12-21T12:00', { activityId: 'gone', activityName: 'Old one' }),
        ev('ACTIVITY_END', '2026-12-21T12:30', { activityId: 'gone', activityName: 'Old one' }),
      ],
    );
    const report = await new HoursService(prisma as any).getHours(caller, query);
    expect(report.activities).toEqual([{ id: 'gone', code: null, name: 'Old one', archived: true, paid: true }]);
  });
});
