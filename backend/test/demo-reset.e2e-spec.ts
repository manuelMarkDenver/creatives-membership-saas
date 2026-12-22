/**
 * Reset demo data with payroll: a demo place always comes back the same way, a real one is refused.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { DEFAULT_STAFF_BREAKS } from '../src/modules/activities/activity-defaults';
import { DemoService } from '../src/modules/demo/demo.service';
import { endedPeriods } from '../src/modules/demo/demo-pay';
import { PayService } from '../src/modules/pay/pay.service';

describe('Reset demo data (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    const user = await prisma.user.create({
      data: { firstName: 'Super', lastName: 'Admin', email: `${randomUUID()}@example.test`, role: 'SUPER_ADMIN', emailVerified: true },
    });
    admin = signLoginToken(user);
  });
  afterAll(() => app.close());

  async function office(isDemo: boolean) {
    const tenant = await prisma.tenant.create({
      data: { name: 'Reset Test', slug: `reset-${randomUUID()}`, category: 'GYM', placeType: 'office', isDemo, featureOverrides: { staffPay: true } },
    });
    const branch = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Main', isMainBranch: true } });
    await prisma.activity.createMany({
      data: DEFAULT_STAFF_BREAKS.map((b, i) => ({ ...b, tenantId: tenant.id, kind: 'CUSTOM' as const, forStaff: true, sortOrder: i })),
    });
    const pays = [{ unit: 'MONTH', centavos: 2_000_000, cashAdvanceCentavos: 50_000 }, { unit: 'DAY', centavos: 70_000, philhealthCentavos: 19_250 }];
    for (const [i, demoPay] of pays.entries())
      await prisma.user.create({
        data: {
          firstName: `Worker ${i}`, lastName: 'Sample', role: 'CLIENT', tenantId: tenant.id,
          gymMemberProfile: {
            create: { tenantId: tenant.id, primaryBranchId: branch.id, joinedDate: new Date('2024-01-01'), profileMetadata: { demoPay } },
          },
        },
      });
    return { id: tenant.id, branchId: branch.id };
  }
  const reset = (id: string) => request(app.getHttpServer()).post(`/api/v1/admin/demo/${id}/reset`).set('Authorization', `Bearer ${admin}`);

  it('makes taps and locked payroll, and undoes whatever was changed', async () => {
    const { id } = await office(true);
    const ended = endedPeriods(new Date());
    expect((await reset(id).expect(200)).body.lockedPeriods).toBe(ended.length);

    const pay = app.get(PayService);
    const last = ended[ended.length - 1];
    const record = (await pay.period(id, last)).record!;
    expect(record.status).toBe('APPROVED');
    await pay.reopen('x', id, record.id, 'showing it').catch(() => undefined);
    await prisma.payRate.updateMany({ where: { tenantId: id }, data: { centavos: 1 } });
    await prisma.payBenefit.deleteMany({ where: { tenantId: id, name: 'Rice allowance' } });

    await reset(id).expect(200);
    const view = await pay.period(id, last);
    expect(view.record).toMatchObject({ status: 'APPROVED', version: 1 });
    expect(view.versions).toHaveLength(1);
    expect(view.changedSince).toEqual([]);
    expect(view.notices).toEqual([]);
    expect(view.people.map((p) => p.rates[0].centavos).sort()).toEqual([2_000_000, 70_000]);
    expect(view.people.every((p) => p.items.some((i) => i.name === 'Rice allowance'))).toBe(true);
  });

  it('works on any day of the month', async () => {
    const { id } = await office(true);
    const demo = app.get(DemoService);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'performance', 'hrtime'] });
    try {
      for (const day of ['2026-11-30T23:30', '2026-12-01T00:10', '2026-12-15T12:00', '2026-12-16T07:00', '2026-12-28T18:00', '2026-12-31T20:00']) {
        const now = new Date(`${day}:00+08:00`);
        jest.setSystemTime(now);
        expect((await demo.reset(id, { now, seed: 7 })).lockedPeriods).toBe(endedPeriods(now).length);
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('refuses a place that is not a demo, and leaves its taps and pay alone', async () => {
    const { id, branchId } = await office(false);
    await prisma.event.create({ data: { gymId: branchId, type: 'ACCESS_ALLOW' } });
    await prisma.payRecord.create({ data: { tenantId: id, from: '2026-01-01', to: '2026-01-15', version: 1, approvedById: 'x', approvedByName: 'x' } });
    await reset(id).expect(403);
    expect(await prisma.event.count({ where: { gymId: branchId } })).toBe(1);
    expect(await prisma.payRecord.count({ where: { tenantId: id } })).toBe(1);
  });
});
