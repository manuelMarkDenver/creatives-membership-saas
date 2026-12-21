import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DemoService } from './demo.service';

const NOW = new Date('2026-12-21T07:30:00.000Z');

/** Just enough prisma for a reset: records every write so a refused reset can be shown to write nothing. */
function fakePrisma(tenants: { id: string; isDemo: boolean }[]) {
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
      { id: 't-demo', isDemo: true },
    ]);
    const result = await new DemoService(prisma).reset('t-demo', {
      now: NOW,
      seed: 1,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([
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
