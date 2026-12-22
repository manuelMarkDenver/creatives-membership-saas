/**
 * Reset demo data: a demo place always comes back complete and the same way, on any date, and a real one is refused.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { memberStandings } from '../src/modules/gym/passes/member-standing';
import { DEFAULT_STAFF_BREAKS } from '../src/modules/activities/activity-defaults';
import { DemoService } from '../src/modules/demo/demo.service';
import { endedPeriods } from '../src/modules/demo/demo-pay';
import { DEFAULT_SETTING, periodOf } from '../src/modules/pay/pay-periods';
import { PayService } from '../src/modules/pay/pay.service';
import { PayThirteenthService } from '../src/modules/pay/pay-thirteenth.service';
import { PHILIPPINE_HOLIDAYS } from '../src/modules/work-days/philippine-holidays';
import { WorkDaysService } from '../src/modules/work-days/work-days.service';

jest.setTimeout(60_000);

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

  const TWO = [{ unit: 'MONTH', centavos: 2_000_000, cashAdvanceCentavos: 50_000 }, { unit: 'DAY', centavos: 70_000, philhealthCentavos: 19_250 }];
  async function office(isDemo: boolean, pays: object[] = TWO) {
    const tenant = await prisma.tenant.create({
      data: { name: 'Reset Test', slug: `reset-${randomUUID()}`, category: 'GYM', placeType: 'office', isDemo, featureOverrides: { staffPay: true } },
    });
    const branch = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Main', isMainBranch: true } });
    await prisma.activity.createMany({
      data: DEFAULT_STAFF_BREAKS.map((b, i) => ({ ...b, tenantId: tenant.id, kind: 'CUSTOM' as const, forStaff: true, sortOrder: i })),
    });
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
  /** As prisma/seed-demo.js leaves it: 32 members with cards, three logins, nobody who works there. */
  async function gym(isDemo: boolean) {
    const tenant = await prisma.tenant.create({
      data: { name: 'Reset Gym', slug: `reset-gym-${randomUUID()}`, category: 'GYM', placeType: 'gym', isDemo },
    });
    const branch = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Main', isMainBranch: true } });
    const uid = () => randomUUID().slice(0, 12);
    for (const role of ['OWNER', 'MANAGER', 'STAFF'] as const)
      await prisma.user.create({ data: { firstName: role, lastName: 'Sample', role, tenantId: tenant.id, email: `${randomUUID()}@example.test` } });
    const memberIds: string[] = [];
    for (let i = 0; i < 32; i++) {
      const card = uid();
      const { id } = await prisma.user.create({
        data: {
          firstName: `Member ${i}`, lastName: 'Sample', role: 'CLIENT', tenantId: tenant.id,
          gymMemberProfile: {
            create: { tenantId: tenant.id, primaryBranchId: branch.id, cardUid: card, cardStatus: 'ACTIVE', profileMetadata: { demo: true } },
          },
        },
      });
      await prisma.inventoryCard.create({ data: { uid: card, allocatedGymId: branch.id, status: 'ASSIGNED' } });
      await prisma.card.create({ data: { uid: card, gymId: branch.id, memberId: id } });
      memberIds.push(id);
    }
    const daily = uid();
    await prisma.card.create({ data: { uid: daily, gymId: branch.id, type: 'DAILY' } });
    return { id: tenant.id, branchId: branch.id, memberIds };
  }
  /** Paid like prisma/seed-samples.js office: one flexible and five with fixed hours, so every story has someone. */
  const fullOffice = async () => {
    const place = await office(true, [
      { unit: 'MONTH', centavos: 6_000_000, locks: true }, { unit: 'MONTH', centavos: 2_800_000 }, { unit: 'MONTH', centavos: 2_400_000, cashAdvanceCentavos: 50_000 },
      { unit: 'MONTH', centavos: 2_100_000 }, { unit: 'HOUR', centavos: 11_500, philhealthCentavos: 25_300 }, { unit: 'DAY', centavos: 75_000, philhealthCentavos: 20_625 },
    ]);
    await prisma.gymMemberProfile.updateMany({ where: { tenantId: place.id, user: { firstName: 'Worker 0' } }, data: { flexibleHours: true } });
    return place;
  };

  async function confirmHolidays() {
    for (const year of [2026, 2027])
      if (!(await prisma.holidayList.count({ where: { year, status: 'CONFIRMED' } })))
        await prisma.holidayList.create({
          data: {
            year, status: 'CONFIRMED', issuance: 'test', source: 'test', confirmedAt: new Date(),
            days: PHILIPPINE_HOLIDAYS.filter((h) => h.date.startsWith(`${year}-`)).map(({ date, name, kind }) => ({ date, name, kind })),
          },
        });
  }

  /** Runs with the clock at a Manila time. */
  async function at<T>(time: string, run: (now: Date) => Promise<T>): Promise<T> {
    const now = new Date(`${time}:00+08:00`);
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'performance', 'hrtime'] });
    try {
      return await run(now);
    } finally {
      jest.useRealTimers();
    }
  }

  const sum = (numbers: (number | null | undefined)[]) => numbers.reduce<number>((n, x) => n + (x ?? 0), 0);
  /** Adds every person of a period up again. Gives the kinds of lines on their payslips. */
  async function checkPeriod(id: string, period: { from: string; to: string }, isLocked: boolean) {
    const view = await app.get(PayService).period(id, period);
    for (const p of view.people) {
      const premiums = p.premiums ?? [];
      expect(p.grossCentavos).toBe(p.basicCentavos! - (p.missed?.centavos ?? 0) + sum(premiums.map((i) => (i.direction === 'ADD' ? 1 : -1) * (i.centavos ?? 0))));
      const of = (direction: string) => sum(p.items.filter((i) => i.direction === direction).map((i) => i.employeeCentavos));
      expect(p.netCentavos).toBe(p.grossCentavos! + of('ADD') - of('TAKE'));
      expect(p.netCentavos).toBeGreaterThan(0);
      if (isLocked) expect([...premiums.filter((i) => i.missing), ...p.items.filter((i) => i.missing.length)]).toEqual([]);
    }
    expect(view.totals.grossCentavos).toBe(sum(view.people.map((p) => p.grossCentavos)));
    expect(view.totals.netCentavos).toBe(sum(view.people.map((p) => p.netCentavos)));
    expect(view.record?.status).toBe(isLocked ? 'APPROVED' : undefined);
    if (isLocked) expect(view.changedSince).toEqual([]);
    return { view, kinds: new Set(view.people.flatMap((p) => (p.premiums ?? []).map((i) => i.kind))) };
  }

  const reset = (id: string) => request(app.getHttpServer()).post(`/api/v1/admin/demo/${id}/reset`).set('Authorization', `Bearer ${admin}`);

  // First: once a list is confirmed it can't be taken back
  it('works without confirmed holidays, says so, and never confirms them', async () => {
    expect(await prisma.holidayList.count({ where: { status: 'CONFIRMED' } })).toBe(0);
    const { id } = await fullOffice();
    await at('2026-12-22T15:00', async (now) => {
      const result = await app.get(DemoService).reset(id, { now, seed: 3 });
      expect(result.holidaysToConfirm).toEqual([2026]);
      const { view, kinds } = await checkPeriod(id, { from: '2026-11-16', to: '2026-11-30' }, true);
      expect(view.people.length).toBe(6);
      const open = await checkPeriod(id, { from: '2026-12-16', to: '2026-12-31' }, false);
      expect(open.view.notices.join()).toContain('The holidays of 2026 are not confirmed yet');
      expect(kinds.has('HOLIDAY_NOT_WORKED')).toBe(false);
      // Nobody is absent on a day that is a holiday once the list counts
      const members = await prisma.gymMemberProfile.findMany({ where: { tenantId: id }, select: { userId: true } });
      const days = await app.get(WorkDaysService).daysFor(id, members.map((m) => m.userId), '2026-11-30', '2026-11-30');
      expect(days.filter((d) => d.absent)).toEqual([]);
    });
    expect(await prisma.holidayList.count({ where: { status: 'CONFIRMED' } })).toBe(0);
  });

  it('makes taps and locked payroll, and undoes whatever was changed', async () => {
    await confirmHolidays();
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

  it('shows every kind of pay, in a locked period and in the current one', async () => {
    await confirmHolidays();
    const everywhere = ['OVERTIME', 'LATE', 'ABSENT', 'PAID_LEAVE'];
    for (const [place, only] of [[await fullOffice(), []], [await gym(true), ['NIGHT', 'REST_DAY', 'SPECIAL_DAY']]] as const)
      await at('2026-12-22T15:00', async (now) => {
        await app.get(DemoService).reset(place.id, { now, seed: 3 });
        const locked = await checkPeriod(place.id, { from: '2026-12-01', to: '2026-12-15' }, true);
        const open = await checkPeriod(place.id, { from: '2026-12-16', to: '2026-12-31' }, false);
        const before = await checkPeriod(place.id, { from: '2026-11-16', to: '2026-11-30' }, true);
        for (const kind of [...everywhere, ...only]) expect(locked.kinds).toContain(kind);
        for (const kind of everywhere) expect(open.kinds).toContain(kind);
        expect(before.kinds).toContain('HOLIDAY_NOT_WORKED');
        for (const { view } of [locked, open]) {
          const overtime = view.people.flatMap((p) => p.overtime ?? []);
          expect(overtime.some((o) => o.ticked)).toBe(true);
          expect(overtime.some((o) => !o.ticked && o.minutes >= 60)).toBe(true);
          // Not an hour every day: lunch is tapped
          expect(overtime.filter((o) => o.minutes >= 60).length).toBeLessThan(8);
          const items = view.people.flatMap((p) => p.items);
          expect(items.some((i) => i.typed)).toBe(true);
          for (const name of ['SSS', 'PhilHealth', 'Pag-IBIG', 'Cash advance', 'Rice allowance']) expect(items.some((i) => i.name === name)).toBe(true);
        }
        // Four different payslips
        expect(new Set(open.view.people.map((p) => (p.flexible ? 'FLEXIBLE' : p.rates[0].unit)))).toEqual(new Set(['FLEXIBLE', 'MONTH', 'DAY', 'HOUR']));

        const people = open.view.people.map((p) => p.memberId);
        const days = await app.get(WorkDaysService).daysFor(place.id, people, '2026-12-16', '2026-12-22');
        for (const mark of [(d: any) => d.lateMinutes, (d: any) => d.leftEarlyMinutes, (d: any) => d.absent, (d: any) => d.leave?.share === 1, (d: any) => d.leave?.share === 0.5])
          expect(days.some(mark)).toBe(true);
        expect(open.view.people.flatMap((p) => p.days).filter((d) => d.missingTapOut && !d.inNow)).toHaveLength(1);
      });
  });

  it('has a 13th month half paid and the tax worked out, today and in January, and starts over each time', async () => {
    await confirmHolidays();
    const real = await office(false);
    await prisma.paySettings.create({ data: { tenantId: real.id, thirteenthMonth: true } });
    await prisma.payThirteenthPayment.create({ data: { tenantId: real.id, year: 2026, number: 1, paidOn: '2026-06-01', lockedById: 'x', lockedByName: 'x', detail: {} } });
    for (const place of [await fullOffice(), await gym(true)])
      for (const time of ['2026-12-22T15:00', '2027-01-10T15:00'])
        await at(time, async (now) => {
          await app.get(DemoService).reset(place.id, { now, seed: 3 });
          const year = await app.get(PayThirteenthService).view(place.id, 2026);
          expect(year.payments.map((p) => [p.number, p.status])).toEqual([[1, 'APPROVED']]);
          expect(year.people.filter((p) => p.paidCentavos > 0 && p.now.centavos! > 0).length).toBeGreaterThanOrEqual(4);
          expect(year.totals.missing).toBe(1); // one is left to show the question
          const { view } = await checkPeriod(place.id, { from: '2026-12-01', to: '2026-12-15' }, true);
          const tax = (p: (typeof view.people)[number]) => p.items.find((i) => i.benefitId === 'tax')!.employeeCentavos!;
          expect(view.people.filter((p) => p.tax?.minimumWage)).toHaveLength(1);
          expect(view.people.filter((p) => p.tax?.minimumWage).map(tax)).toEqual([0]);
          expect(view.people.some((p) => tax(p) > 0)).toBe(true);
          if (time < '2027') return;
          const december = (await checkPeriod(place.id, { from: '2026-12-16', to: '2026-12-31' }, true)).view;
          expect(december.people.every((p) => p.tax?.method === 'YEAR_END')).toBe(true);
          // Nobody confirmed the table of 2027, so it is typed
          const january = (await checkPeriod(place.id, { from: '2027-01-01', to: '2027-01-15' }, false)).view;
          expect(january.people.filter((p) => p.items.find((i) => i.benefitId === 'tax')!.typed).length).toBeGreaterThanOrEqual(4);
        });
    await reset(real.id).expect(403);
    expect(await prisma.payThirteenthPayment.count({ where: { tenantId: real.id } })).toBe(1);
  });

  it('switches on the leave page and makes its requests again, also when people changed, and never at a real place', async () => {
    const real = await office(false);
    const kind = await prisma.leaveKind.create({ data: { tenantId: real.id, name: 'Sick', paid: true } });
    const [worker] = await prisma.gymMemberProfile.findMany({ where: { tenantId: real.id } });
    await prisma.leaveRequest.create({ data: { tenantId: real.id, memberId: worker.userId, kindId: kind.id, from: '2027-01-04', to: '2027-01-04', dayCount: 1 } });

    for (const { id } of [await fullOffice(), await gym(true)]) {
      await reset(id).expect(200);
      const shape = async () => (await prisma.leaveRequest.findMany({ where: { tenantId: id }, include: { leave: true } })).map((r) => [r.status, !!r.leaveId, r.leave?.from === r.from]).sort();
      const before = await shape();
      expect(before).toEqual([['APPROVED', true, true], ['DECLINED', false, false], ['WAITING', false, false], ['WAITING', false, false]]);
      const page = await prisma.leavePage.findUniqueOrThrow({ where: { tenantId: id } });
      expect(page.isOn).toBe(true);

      // Answered, switched off, someone deleted, someone without a code
      const [first, second] = await prisma.leaveAccess.findMany({ where: { tenantId: id }, orderBy: { id: 'asc' } });
      await prisma.leaveRequest.updateMany({ where: { tenantId: id }, data: { status: 'CANCELLED' } });
      await prisma.leavePage.update({ where: { tenantId: id }, data: { isOn: false } });
      await prisma.gymMemberProfile.update({ where: { userId: first.memberId }, data: { deletedAt: new Date() } });
      await prisma.gymMemberProfile.update({ where: { userId: second.memberId }, data: { externalMemberId: null } });
      await reset(id).expect(200);
      const statuses = (await shape()).map(([status]) => status);
      expect(statuses).toEqual(expect.arrayContaining(['DECLINED', 'WAITING']));
      expect(statuses).not.toContain('CANCELLED');
      expect(await prisma.leavePage.findUniqueOrThrow({ where: { tenantId: id } })).toMatchObject({ isOn: true, token: page.token });
      expect((await prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId: second.memberId } })).externalMemberId).toBeTruthy();
    }

    await reset(real.id).expect(403);
    expect(await prisma.leaveRequest.count({ where: { tenantId: real.id } })).toBe(1);
    expect(await prisma.leavePage.count({ where: { tenantId: real.id } })).toBe(0);
  });

  it('gives a gym members in every state, and money that adds up', async () => {
    const { id, memberIds } = await gym(true);
    const first = (await reset(id).expect(200)).body;
    const shape = async () => {
      const standings = await memberStandings(prisma, id);
      const count = (s: string) => standings.filter((m) => m.standing === s).length;
      return {
        states: ['ACTIVE', 'EXPIRED', 'FROZEN', 'CANCELLED'].map(count),
        users: await prisma.user.count({ where: { tenantId: id } }),
        cards: await prisma.card.count({ where: { gym: { tenantId: id } } }),
        stock: await prisma.inventoryCard.count({ where: { gym: { tenantId: id } } }),
        branches: await prisma.branch.count({ where: { tenantId: id } }),
        plans: await prisma.gymMembershipPlan.count({ where: { tenantId: id } }),
        sales: await prisma.customerTransaction.count({ where: { tenantId: id } }),
        walkIns: await prisma.dailyEntry.count({ where: { gym: { tenantId: id } } }),
        schedules: await prisma.workSchedule.count({ where: { tenantId: id } }),
        uses: await prisma.workScheduleUse.count({ where: { tenantId: id } }),
        leaves: await prisma.leave.count({ where: { tenantId: id } }),
        holidays: await prisma.placeHoliday.count({ where: { tenantId: id } }),
        staff: await prisma.gymMemberProfile.count({ where: { tenantId: id, isStaff: true } }),
      };
    };
    const before = await shape();
    expect(before.states.every((n) => n > 0)).toBe(true);
    expect(before).toMatchObject({ branches: 2, staff: 6, schedules: 3, plans: 3, holidays: 2 });
    // One is voided
    expect(before.sales).toBe(first.passes + 1);

    // What someone does while showing it: a member goes, a pass is stopped, and somebody new gets in
    await prisma.gymMemberProfile.update({ where: { userId: memberIds[0] }, data: { deletedAt: new Date() } });
    await prisma.gymMemberSubscription.updateMany({ where: { memberId: memberIds[1] }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancellationReason: 'x' } });
    await prisma.gymMemberProfile.update({ where: { userId: memberIds[1] }, data: { cardStatus: 'NO_CARD', cardUid: null, status: 'CANCELLED' } });
    await prisma.card.updateMany({ where: { memberId: memberIds[1] }, data: { active: false } });
    const byHand = await prisma.user.create({
      data: { firstName: 'Added', lastName: 'By hand', role: 'CLIENT', tenantId: id, gymMemberProfile: { create: { tenantId: id } } },
    });
    await reset(id).expect(200);
    expect(await shape()).toEqual({ ...before, users: before.users + 1 });
    expect(await prisma.gymMemberProfile.findUnique({ where: { userId: memberIds[1] } })).toMatchObject({ cardStatus: 'ACTIVE', status: 'ACTIVE' });
    expect(await prisma.user.findUnique({ where: { id: byHand.id } })).toMatchObject({ firstName: 'Added', deletedAt: null });

    // A device adds up every pass it was sent, so the old ones must reach it as voided
    const old = await prisma.gymMemberSubscription.findMany({ where: { tenantId: id, cancellationReason: 'Replaced by a new period' } });
    expect(old.length).toBeGreaterThanOrEqual(first.passes);
    expect(old.every((p) => p.status === 'CANCELLED' && p.cancelledAt)).toBe(true);
  });

  it.each(['office', 'gym'])('is right on any date: %s', async (kind) => {
    await confirmHolidays();
    // Official rates may only be confirmed until January
    await prisma.officialRate.updateMany({ where: { status: 'CONFIRMED' }, data: { throughMonth: '2027-01' } });
    const { id } = kind === 'gym' ? await gym(true) : await fullOffice();
    const demo = app.get(DemoService);
    const times = [
      '2026-11-30T23:30', '2026-12-01T00:10', '2026-12-15T12:00', '2026-12-16T03:00', '2026-12-16T07:00', '2026-12-26T18:00', '2026-12-31T20:00',
      '2027-01-01T00:10', '2027-01-01T12:00', '2027-01-04T09:00', '2027-01-16T10:00', '2027-01-31T18:00',
      '2027-02-01T09:00', '2027-02-10T14:00', '2027-02-16T10:00', '2027-02-28T18:00', '2027-03-02T10:00',
    ];
    for (const time of times)
      await at(time, async (now) => {
        const ended = endedPeriods(now);
        expect((await demo.reset(id, { now, seed: 7 })).lockedPeriods).toBe(ended.length);
        for (const period of ended) await checkPeriod(id, period, true);
        await checkPeriod(id, periodOf(DEFAULT_SETTING, time.slice(0, 10))!, false);

        const later = { gt: now };
        expect(await prisma.event.count({ where: { gym: { tenantId: id }, createdAt: later } })).toBe(0);
        expect(await prisma.eventCorrection.count({ where: { tenantId: id, OR: [{ newAt: later }, { createdAt: later }] } })).toBe(0);
        expect(await prisma.customerTransaction.count({ where: { tenantId: id, createdAt: later } })).toBe(0);
        expect(await prisma.dailyEntry.count({ where: { gym: { tenantId: id }, occurredAt: later } })).toBe(0);
        expect(await prisma.gymMemberProfile.count({ where: { tenantId: id, OR: [{ cardAssignedAt: later }, { joinedDate: { gt: new Date(`${time.slice(0, 10)}T00:00:00Z`) } }] } })).toBe(0);
        expect(await prisma.leave.count({ where: { tenantId: id, from: { gt: time.slice(0, 10) } } })).toBe(1);
      });
  }, 600_000);

  it('leaves the members for the test cards as they are, each with their own door status', async () => {
    const { id, branchId } = await gym(true);
    const plan = await prisma.gymMembershipPlan.create({ data: { tenantId: id, name: 'Monthly', price: 1_000, duration: 30, type: 'MONTHLY' } });
    const day = (n: number) => new Date(Date.now() + n * 86_400_000);
    const people = [
      { firstName: 'Active', status: 'ACTIVE', ends: 25 }, { firstName: 'Expired', status: 'EXPIRED', ends: -5 },
      { firstName: 'Suspended', status: 'SUSPENDED', ends: 25 }, { firstName: 'Never bought', status: 'ACTIVE', ends: null },
      { firstName: 'Frozen', status: 'ACTIVE', ends: 20, frozen: true },
    ] as const;
    const ids: string[] = [];
    for (const p of people) {
      const user = await prisma.user.create({
        data: {
          firstName: p.firstName, lastName: 'Door', role: 'CLIENT', tenantId: id,
          gymMemberProfile: { create: { tenantId: id, primaryBranchId: branchId, status: p.status, profileMetadata: { demo: 'door-status' } } },
        },
      });
      ids.push(user.id);
      if (p.ends === null) continue;
      await prisma.gymMemberSubscription.create({
        data: {
          tenantId: id, branchId, memberId: user.id, gymMembershipPlanId: plan.id, startDate: day(p.ends - 30), endDate: day(p.ends), price: 1_000,
          ...('frozen' in p ? { status: 'CANCELLED', cancelledAt: new Date(), cancellationReason: 'Pass frozen' } : { status: p.ends < 0 ? 'EXPIRED' : 'ACTIVE' }),
        },
      });
    }
    const theirs = async () => ({
      profiles: await prisma.gymMemberProfile.findMany({ where: { userId: { in: ids } }, orderBy: { id: 'asc' } }),
      passes: await prisma.gymMemberSubscription.findMany({ where: { memberId: { in: ids } }, orderBy: { id: 'asc' } }),
    });
    const before = await theirs();
    expect(before.passes).toHaveLength(4);
    await reset(id).expect(200);
    await reset(id).expect(200);
    expect(await theirs()).toEqual(before);
    expect(await prisma.event.count({ where: { memberId: { in: ids } } })).toBe(0);
  });

  it('refuses a place that is not a demo, and leaves its taps and pay alone', async () => {
    const { id, branchId } = await office(false);
    await prisma.event.create({ data: { gymId: branchId, type: 'ACCESS_ALLOW' } });
    await prisma.payRecord.create({ data: { tenantId: id, from: '2026-01-01', to: '2026-01-15', version: 1, approvedById: 'x', approvedByName: 'x' } });
    await reset(id).expect(403);
    expect(await prisma.event.count({ where: { gymId: branchId } })).toBe(1);
    expect(await prisma.payRecord.count({ where: { tenantId: id } })).toBe(1);
  });

  it('refuses a real gym, also one with members that look like samples', async () => {
    const { id, memberIds, branchId } = await gym(false);
    const plan = await prisma.gymMembershipPlan.create({ data: { tenantId: id, name: 'Monthly', price: 1, duration: 30, type: 'MONTHLY' } });
    await prisma.gymMemberSubscription.create({
      data: { tenantId: id, branchId, memberId: memberIds[0], gymMembershipPlanId: plan.id, startDate: new Date(), endDate: new Date(), price: 1 },
    });
    await prisma.dailyEntry.create({ data: { gymId: branchId, cardUid: 'x', amount: 1 } });
    await reset(id).expect(403);
    expect(await prisma.gymMemberSubscription.count({ where: { tenantId: id, status: 'ACTIVE' } })).toBe(1);
    expect(await prisma.gymMembershipPlan.findUnique({ where: { id: plan.id } })).toMatchObject({ price: plan.price });
    expect(await prisma.dailyEntry.count({ where: { gymId: branchId } })).toBe(1);
    expect(await prisma.branch.count({ where: { tenantId: id } })).toBe(1);
    expect(await prisma.payPremiumSettings.count({ where: { tenantId: id } })).toBe(0);
  });
});
