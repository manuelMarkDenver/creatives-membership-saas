import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DemoService as RealDemoService } from './demo.service';

/** Places here have no Staff pay, so nothing may be locked. */
class DemoService extends RealDemoService {
  constructor(prisma: any) {
    super(prisma, { lock: () => { throw new Error('locked'); } } as any, {} as any, {} as any);
  }
}

const NOW = new Date('2026-12-21T07:30:00.000Z');

/** Just enough prisma for a reset: records every write so a refused reset can be shown to write nothing. */
function fakePrisma(tenants: { id: string; isDemo: boolean; placeType?: string }[]) {
  const writes: string[] = [];
  const created: any[] = [];
  const write = (name: string) =>
    jest.fn(async (args?: any) => {
      writes.push(name);
      if (name === 'event.createMany') created.push(...args.data);
      return {
        count:
          name === 'event.deleteMany'
            ? 5
            : name === 'eventCorrection.deleteMany'
              ? 2
              : 0,
      };
    });
  const tx: any = {
    branch: {
      findMany: jest.fn(async () => [
        { id: 'b1', isMainBranch: true, deletedAt: null },
      ]),
    },
    eventCorrection: { deleteMany: write('eventCorrection.deleteMany') },
    event: {
      deleteMany: write('event.deleteMany'),
      createMany: write('event.createMany'),
    },
    tapCooldown: { deleteMany: write('tapCooldown.deleteMany') },
    activity: {
      findMany: jest.fn(async (args: any) =>
        args.where.kind === 'DEFAULT'
          ? [{ code: 'in' }, { code: 'out' }]
          : [{ id: 'a1', code: 'meeting', name: 'Meeting' }],
      ),
      createMany: write('activity.createMany'),
    },
    $executeRaw: jest.fn(async () => 1),
    payRecordLine: { deleteMany: write('payRecordLine.deleteMany') },
    payRecord: { deleteMany: write('payRecord.deleteMany') },
    payAcceptedDay: { deleteMany: write('payAcceptedDay.deleteMany') },
    payAmount: { deleteMany: write('payAmount.deleteMany') },
    payOvertimeTick: { deleteMany: write('payOvertimeTick.deleteMany') },
    payThirteenthLine: { deleteMany: write('payThirteenthLine.deleteMany') },
    payThirteenthPayment: { deleteMany: write('payThirteenthPayment.deleteMany') },
    payThirteenthAmount: { deleteMany: write('payThirteenthAmount.deleteMany') },
    payThirteenthEarlier: { deleteMany: write('payThirteenthEarlier.deleteMany') },
    payPayday: { deleteMany: write('payPayday.deleteMany') },
    holidayList: { findMany: jest.fn(async () => []) },
    gymMemberProfile: {
      findMany: jest.fn(async () => [
        { userId: 'u1', cardUid: '99000001', primaryBranchId: 'b1' },
        { userId: 'u2', cardUid: null, primaryBranchId: null },
      ]),
    },
    // Anything that would touch people, cards or settings fails the test.
    user: {
      update: write('user.update'),
      delete: write('user.delete'),
      deleteMany: write('user.deleteMany'),
    },
    card: { deleteMany: write('card.deleteMany') },
    tenant: {
      findUnique: jest.fn(
        async ({ where }: any) =>
          tenants.find((t) => t.id === where.id) ?? null,
      ),
      update: write('tenant.update'),
    },
  };
  const prisma: any = {
    ...tx,
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  return { prisma, writes, created };
}

describe('DemoService.reset', () => {
  it('refuses a place that is not a demo place, and writes nothing', async () => {
    const { prisma, writes } = fakePrisma([{ id: 't-real', isDemo: false }]);
    const service = new DemoService(prisma);
    await expect(
      service.reset('t-real', { now: NOW, seed: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes).toEqual([]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('404s an unknown place', async () => {
    const { prisma, writes } = fakePrisma([]);
    await expect(
      new DemoService(prisma).reset('nope', { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(writes).toEqual([]);
  });

  it('wipes and rebuilds the history of a demo place in one transaction, people untouched', async () => {
    const { prisma, writes, created } = fakePrisma([
      { id: 't-demo', isDemo: true, placeType: 'home' },
    ]);
    const result = await new DemoService(prisma).reset('t-demo', {
      now: NOW,
      seed: 1,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result.lockedPeriods).toBe(0);
    expect(writes).toEqual([
      'payRecordLine.deleteMany',
      'payRecord.deleteMany',
      'payAcceptedDay.deleteMany',
      'payAmount.deleteMany',
      'payOvertimeTick.deleteMany',
      'payThirteenthLine.deleteMany',
      'payThirteenthPayment.deleteMany',
      'payThirteenthAmount.deleteMany',
      'payThirteenthEarlier.deleteMany',
      'payPayday.deleteMany',
      'eventCorrection.deleteMany',
      'event.deleteMany',
      'tapCooldown.deleteMany',
      'event.createMany',
    ]);
    expect(result.deleted).toEqual({ events: 5, corrections: 2 });
    expect(result.people).toBe(2);
    expect(result.created.taps).toBeGreaterThan(0);
    expect(result.created.taps + result.created.activityEvents).toBe(
      created.length,
    );
    expect(created.every((e) => e.gymId === 'b1' && e.createdAt <= NOW)).toBe(
      true,
    );
    expect(result.to).toBe('2026-12-21');
    expect(result.from).toBe('2026-12-08');
  });
});
