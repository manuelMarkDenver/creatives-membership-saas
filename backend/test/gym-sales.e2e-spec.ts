/**
 * How a gym sells to its own members on the web: plans, cancelling and reactivating, lists of
 * passes about to end, walk-ins, and the owner's figures.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { TapCooldownService } from '../src/modules/access/tap-cooldown.service';
import { AccessService } from '../src/modules/access/access.service';
import { PrismaService } from '../src/core/prisma/prisma.service';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** Manila calendar date, `offset` days from today, as a DATE column holds it. */
const day = (offset: number) =>
  new Date(`${new Date(Date.now() + 8 * HOUR + offset * DAY).toISOString().slice(0, 10)}T00:00:00.000Z`);
const dateText = (offset: number) => day(offset).toISOString().slice(0, 10);
/** An hour of the day in Manila, `offset` days from today. */
const at = (offset: number, hour: number) => new Date(day(offset).getTime() + (hour - 8) * HOUR);

describe('Gym sales (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    await app?.close();
  });

  async function place(category: 'GYM' | 'OTHER' = 'GYM') {
    const tenantId = (
      await prisma.tenant.create({ data: { name: 'Sales Gym', slug: `sales-${randomUUID()}`, category } })
    ).id;
    const branch = async (name: string) => (await prisma.branch.create({ data: { tenantId, name } })).id;
    const main = await branch('Main');
    const north = await branch('North');
    const email = `owner-${randomUUID()}@example.test`;
    const owner = await prisma.user.create({
      data: { firstName: 'O', lastName: 'W', email, role: 'OWNER', tenantId },
    });
    await prisma.gymUserBranch.create({
      data: { userId: owner.id, branchId: main, tenantId, accessLevel: 'FULL_ACCESS', isPrimary: true },
    });
    const planId = (
      await prisma.gymMembershipPlan.create({
        data: { tenantId, name: 'Monthly', price: 1200, duration: 30, type: 'MONTHLY' },
      })
    ).id;
    const as = (who: string) => (method: 'get' | 'post' | 'patch' | 'put', path: string) =>
      request(app.getHttpServer())
        [method](`/api/v1${path}`)
        .set({ 'x-bypass-auth': 'true', 'x-bypass-user': who, 'x-tenant-id': tenantId });
    const call = as(email);
    /** Someone else who works here. */
    async function worker(role: 'MANAGER' | 'STAFF') {
      const workerEmail = `${role.toLowerCase()}-${randomUUID()}@example.test`;
      const user = await prisma.user.create({
        data: { firstName: 'W', lastName: 'K', email: workerEmail, role, tenantId },
      });
      await prisma.gymUserBranch.create({
        data: { userId: user.id, branchId: main, tenantId, accessLevel: 'FULL_ACCESS', isPrimary: true },
      });
      return as(workerEmail);
    }
    async function member(endOffset: number, branchId = main) {
      const { id } = await prisma.user.create({
        data: { firstName: 'Mem', lastName: 'Ber', role: 'CLIENT', tenantId },
      });
      await prisma.gymMemberProfile.create({
        data: { userId: id, tenantId, role: 'GYM_MEMBER', status: 'ACTIVE', primaryBranchId: branchId },
      });
      await pass(id, endOffset, branchId);
      return id;
    }
    const pass = (memberId: string, endOffset: number, branchId = main) =>
      prisma.gymMemberSubscription.create({
        data: {
          tenantId, branchId, memberId, gymMembershipPlanId: planId, status: 'ACTIVE',
          startDate: day(endOffset - 30), endDate: day(endOffset), price: 1200,
        },
      });
    const pay = async (memberId: string, amount: number, when: Date) => {
      const sub = await prisma.gymMemberSubscription.findFirstOrThrow({ where: { memberId } });
      await prisma.customerTransaction.create({
        data: {
          tenantId, customerId: memberId, gymMemberSubscriptionId: sub.id, amount, netAmount: amount,
          paymentMethod: 'cash', createdAt: when,
        },
      });
    };
    const walkIn = (branchId: string, amount: number, occurredAt: Date) =>
      prisma.dailyEntry.create({ data: { gymId: branchId, cardUid: randomUUID(), amount, occurredAt } });
    return { tenantId, main, north, planId, call, worker, member, pass, pay, walkIn };
  }

  it('counts each member once at a branch, and not once removed', async () => {
    const p = await place();
    const count = async () =>
      (await p.call('get', '/branches').expect(200)).body.find((b: any) => b.id === p.main)._count.activeMembers;
    const assign = (userId: string) =>
      prisma.gymUserBranch.create({
        data: { userId, branchId: p.main, tenantId: p.tenantId, accessLevel: 'READ_ONLY' },
      });
    const home = await p.member(5);
    await assign(home); // what adding a member on the web does
    await p.member(5); // no assignment row
    await assign(await p.member(5, p.north)); // a visitor
    expect(await count()).toBe(3);
    await prisma.gymMemberProfile.update({ where: { userId: home }, data: { deletedAt: new Date() } });
    expect(await count()).toBe(2);
  });

  describe('plans', () => {
    const plan = { name: 'Pass', duration: 7, type: 'WEEKLY' };

    it('refuses a price below zero', async () => {
      const p = await place();
      await p.call('post', '/gym/membership-plans').send({ ...plan, price: -1 }).expect(400);
      await p.call('patch', `/gym/membership-plans/${p.planId}`).send({ price: -1 }).expect(400);
      await p.call('post', '/gym/membership-plans').send({ ...plan, type: 'CUSTOM', price: 0 }).expect(201);
    });

    it('works for places that are not gyms', async () => {
      const p = await place('OTHER');
      await p.call('post', '/gym/membership-plans').send({ ...plan, type: 'CUSTOM', price: 50 }).expect(201);
      const res = await p.call('get', '/gym/membership-plans/active').expect(200);
      expect((res.body.data ?? res.body).length).toBe(2);
    });
  });

  describe.each(['/gym/members', '/gym/users'])('reactivating through %s', (base) => {
    const path = base === '/gym/members' ? 'activate' : 'restore';

    it('gives back the days left in a new period and leaves the cancelled one alone', async () => {
      const p = await place();
      const id = await p.member(12);
      await p.call('post', `/gym/members/${id}/cancel`).send({ reason: 'Member request' }).expect(201);
      const [cancelled] = await prisma.gymMemberSubscription.findMany({ where: { memberId: id } });
      expect(cancelled.status).toBe('CANCELLED');

      await p.call('post', `${base}/${id}/${path}`).send({ reason: 'Came back' }).expect(201);
      const rows = await prisma.gymMemberSubscription.findMany({ where: { memberId: id }, orderBy: { createdAt: 'asc' } });
      expect(rows).toHaveLength(2);
      // Only a note of where its days went: what tablets have a copy of stays.
      expect(rows[0]).toEqual({ ...cancelled, usageData: { next: rows[1].id }, updatedAt: expect.any(Date) });
      expect(rows[1]).toMatchObject({ status: 'ACTIVE', startDate: day(0), endDate: day(12) });
      expect(Number(rows[1].price)).toBe(0);
    });

    it('asks to renew instead when no days are left', async () => {
      const p = await place();
      const id = await p.member(-3);
      await prisma.gymMemberSubscription.updateMany({
        where: { memberId: id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      const res = await p.call('post', `${base}/${id}/${path}`).send({ reason: 'Came back' }).expect(400);
      expect(res.body.message).toContain('Renew');
    });
  });

  it('refuses the same renewal sent twice, also at the same moment', async () => {
    const p = await place();
    const id = await p.member(5);
    const renew = () => p.call('post', `/gym/members/${id}/renew-membership`).send({ days: 30, amount: 1200 });
    const codes = (await Promise.all([renew(), renew()])).map((r) => r.status).sort();
    expect(codes).toEqual([201, 409]);
    expect(await prisma.customerTransaction.count({ where: { customerId: id } })).toBe(1);
  });

  it('lists passes about to end by person, by the pass that ends last', async () => {
    const p = await place();
    const today = await p.member(0);
    const over = await p.member(-2);
    const renewed = await p.member(3);
    await p.pass(renewed, 33);
    const north = await p.member(6, p.north);
    await p.member(20);
    const gone = await p.member(2);
    await p.call('post', `/gym/members/${gone}/cancel`).send({ reason: 'Member request' }).expect(201);

    const res = await p.call('get', '/gym/members/expiring-overview?daysBefore=7').expect(200);
    expect(res.body.subscriptions.map((s: any) => [s.memberId, s.daysUntilExpiry, s.isExpired])).toEqual([
      [over, -2, true],
      [today, 0, false],
      [north, 6, false],
    ]);
    expect(res.body.pagination.total).toBe(3);
    const one = await p.call('get', `/gym/members/expiring-overview?daysBefore=7&branchId=${p.north}`).expect(200);
    expect(one.body.subscriptions.map((s: any) => s.memberId)).toEqual([north]);
    const count = await p.call('get', `/gym/members/expiring-count/${p.tenantId}?daysBefore=7`).expect(200);
    expect(count.body.count).toBe(3);
    const list = await p.call('get', `/gym/members/expiring/${p.tenantId}?daysBefore=7`).expect(200);
    expect(list.body.map((u: any) => u.id)).toEqual([over, today, north]);

    const stats = await p.call('get', '/gym/subscriptions/stats').expect(200);
    expect(stats.body).toEqual({ total: 6, active: 4, expired: 1, cancelled: 1, expiring: 2 });
    const soon = await p.call('get', '/gym/subscriptions/expiring?days=7').expect(200);
    expect(JSON.stringify(soon.body)).not.toContain(renewed);
  });

  describe('changing what was sold', () => {
    const sell = async (p: any, id: string, sale: object) => {
      await p.call('post', `/gym/members/${id}/renew-membership`).send(sale).expect(201);
      return prisma.customerTransaction.findFirstOrThrow({
        where: { customerId: id },
        orderBy: { createdAt: 'desc' },
      });
    };
    const goodUntil = async (id: string) =>
      (
        await prisma.gymMemberSubscription.findFirst({
          where: { memberId: id, status: 'ACTIVE' },
          orderBy: { endDate: 'desc' },
        })
      )?.endDate;
    const payment = (id: string, t: { id: string }, what: string) => `/gym/subscriptions/${id}/payments/${t.id}/${what}`;
    const actions = async (id: string) =>
      (await prisma.memberAuditLog.findMany({ where: { memberId: id }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);

    it('sells a plan for its price, or for the amount given', async () => {
      const p = await place();
      const id = await p.member(5);
      expect(Number((await sell(p, id, { planId: p.planId })).amount)).toBe(1200);
      expect(Number((await sell(p, id, { planId: p.planId, amount: 1000 })).amount)).toBe(1000);
      expect(await goodUntil(id)).toEqual(day(65));
      const list = (await p.call('get', `/gym/subscriptions/${id}/transactions`).expect(200)).body;
      expect(list.map((t: any) => t.gymMemberSubscription.gymMembershipPlan.name)).toEqual(['Monthly', 'Monthly']);
    });

    it('voids the first of two sales: the second moves up, and only its money counts', async () => {
      const p = await place();
      const id = await p.member(5);
      const first = await sell(p, id, { planId: p.planId });
      await sell(p, id, { days: 10, amount: 500 });
      expect(await goodUntil(id)).toEqual(day(45));

      await p.call('post', payment(id, first, 'void')).send({}).expect(400);
      await p.call('post', payment(id, first, 'void')).send({ reason: 'Wrong person' }).expect(201);
      expect(await goodUntil(id)).toEqual(day(15));
      await p.call('post', payment(id, first, 'void')).send({ reason: 'Again' }).expect(409);
      const list = (await p.call('get', `/gym/subscriptions/${id}/transactions`).expect(200)).body;
      expect(list.map((t: any) => [Number(t.amount), t.status, t.notes])).toEqual([
        [500, 'COMPLETED', null],
        [1200, 'CANCELLED', 'Wrong person'],
      ]);
      const money = await p.call('get', '/gym/analytics/revenue-metrics?period=today').expect(200);
      expect(money.body.totalRevenue).toBe(500);
      expect(await actions(id)).toContain('PAYMENT_REFUNDED');
    });

    it('voids both sales, in either order, and leaves the pass as it was', async () => {
      for (const order of [[0, 1], [1, 0]]) {
        const p = await place();
        const id = await p.member(5);
        const sales = [await sell(p, id, { planId: p.planId }), await sell(p, id, { days: 10, amount: 500 })];
        for (const i of order) await p.call('post', payment(id, sales[i], 'void')).send({ reason: 'Mistake' }).expect(201);
        expect(await goodUntil(id)).toEqual(day(5));
      }
    });

    it('corrects an amount and keeps the days', async () => {
      const p = await place();
      const id = await p.member(5);
      const t = await sell(p, id, { planId: p.planId });
      const correct = (body: object) => p.call('post', payment(id, t, 'correct')).send(body);
      await correct({ amount: 1000 }).expect(400);
      await correct({ amount: -1, reason: 'Typo' }).expect(400);
      await correct({ amount: '1000', reason: 'Typo' }).expect(400);
      await correct({ amount: 1200, reason: 'Typo' }).expect(400);
      await correct({ amount: 1000, reason: 'Typo' }).expect(201);
      expect(await goodUntil(id)).toEqual(day(35));
      const money = await p.call('get', '/gym/analytics/revenue-metrics?period=today').expect(200);
      expect(money.body.totalRevenue).toBe(1000);
      const row = await prisma.customerTransaction.findUniqueOrThrow({ where: { id: t.id } });
      expect((row.metadata as any).corrections).toMatchObject([{ from: 1200, to: 1000, reason: 'Typo' }]);
    });

    it('freezes a pass, keeps its days, and gives them back', async () => {
      const p = await place();
      const id = await p.member(12);
      const act = (what: string) => p.call('post', `/gym/subscriptions/${id}/${what}`).send({});
      await act('unfreeze').expect(400);
      expect((await act('freeze').expect(201)).body.days).toBe(12);
      await act('freeze').expect(400);
      expect(await goodUntil(id)).toBeUndefined();
      const now = (await p.call('get', `/gym/subscriptions/${id}`).expect(200)).body;
      expect(now).toMatchObject({ status: 'CANCELLED', frozenDays: 12 });

      // Ten days go by.
      const ago = (offset: number) => new Date(at(offset, 12));
      await prisma.gymMemberSubscription.updateMany({
        where: { memberId: id },
        data: { cancelledAt: ago(-10), endDate: day(2) },
      });
      await act('unfreeze').expect(201);
      expect(await goodUntil(id)).toEqual(day(12));
      expect(await actions(id)).toEqual(['SUBSCRIPTION_SUSPENDED', 'SUBSCRIPTION_RESUMED']);
    });

    it('starts a frozen pass again when days are sold, and refuses to reactivate it', async () => {
      const p = await place();
      const id = await p.member(12);
      await p.call('post', `/gym/subscriptions/${id}/freeze`).send({}).expect(201);
      await p.call('post', `/gym/members/${id}/activate`).send({ reason: 'Back' }).expect(400);
      const t = await sell(p, id, { planId: p.planId });
      expect(await goodUntil(id)).toEqual(day(42));
      await p.call('post', payment(id, t, 'void')).send({ reason: 'Mistake' }).expect(201);
      expect(await goodUntil(id)).toEqual(day(12));
    });

    it('is for the owner and managers of this place only', async () => {
      const p = await place();
      const id = await p.member(12);
      const t = await sell(p, id, { planId: p.planId });
      const staff = await p.worker('STAFF');
      const other = await place();
      const paths: [string, object][] = [
        [payment(id, t, 'void'), { reason: 'x' }],
        [payment(id, t, 'correct'), { reason: 'x', amount: 1 }],
        [`/gym/subscriptions/${id}/freeze`, {}],
        [`/gym/subscriptions/${id}/unfreeze`, {}],
      ];
      for (const [path, body] of paths) {
        await staff('post', path).send(body).expect(403);
        await other.call('post', path).send(body).expect(404);
      }
      const elsewhere = await p.member(5); // a payment of someone else
      await p.call('post', payment(elsewhere, t, 'void')).send({ reason: 'x' }).expect(404);
      const manager = await p.worker('MANAGER');
      await manager('post', payment(id, t, 'void')).send({ reason: 'Mistake' }).expect(201);
    });
  });

  describe('walk-ins', () => {
    it('pays in, taps out free, and pays again on the next way in', async () => {
      const p = await place();
      await p.call('put', `/branches/${p.main}`).send({ dailyWalkInAmount: 80 }).expect(200);
      const uid = randomUUID();
      await prisma.card.create({ data: { uid, gymId: p.main, type: 'DAILY', active: true } });
      const terminal = await prisma.terminal.create({
        data: { gymId: p.main, name: 'Door', secretHash: 'x' },
      });
      // Straight to the rule: the tap cooldown (seconds) is not what is tested here.
      const tap = async () => {
        jest.spyOn(app.get(TapCooldownService, { strict: false }), 'isDuplicateAndRecordTap')
          .mockResolvedValueOnce({ isDuplicate: false, cooldownMs: 0 });
        return app.get(AccessService, { strict: false }).checkAccess(terminal.id, uid);
      };
      const minutesPass = () =>
        prisma.dailyEntry.updateMany({ where: { cardUid: uid }, data: { occurredAt: new Date(Date.now() - 61_000) } });
      expect(await tap()).toEqual({ result: 'DAILY_OK' });
      expect(await tap()).toEqual({ result: 'IGNORED_DUPLICATE_TAP' });
      await minutesPass();
      expect(await tap()).toEqual({ result: 'DAILY_OK', walkOut: true });
      expect(await tap()).toEqual({ result: 'DAILY_OK' });
      const entries = await prisma.dailyEntry.findMany({ where: { cardUid: uid } });
      expect(entries.map((e) => e.amount)).toEqual([80, 80]);
    });

    it('filters by the Manila day they happened, not the day they were sent', async () => {
      const p = await place();
      await p.walkIn(p.main, 100, at(-3, 23.5));
      await p.walkIn(p.main, 200, at(-2, 0.5));
      await p.walkIn(p.north, 300, at(-1, 23.9));
      await p.walkIn(p.main, 400, at(0, 0));

      const list = async (query: string) =>
        (await p.call('get', `/admin/daily-entries?${query}`).expect(200)).body;
      const range = await list(`startDate=${dateText(-2)}&endDate=${dateText(-1)}`);
      expect(range.entries.map((e: any) => e.amount)).toEqual([300, 200]);
      expect(range.summary).toMatchObject({ recordedCount: 2, recordedAmountTotal: 500, voidedCount: 0 });
      // The current web page sends instants: local midnight of the day picked.
      const old = await list(`startDate=${at(-2, 0).toISOString()}&endDate=${at(-1, 0).toISOString()}`);
      expect(old.summary).toEqual(range.summary);
      expect((await list(`startDate=${dateText(0)}`)).pagination.total).toBe(1);
      expect((await list('')).pagination.total).toBe(4);
      await p.call('get', '/admin/daily-entries?startDate=soon').expect(400);
    });

    it('needs a reason to void, and refuses to void twice', async () => {
      const p = await place();
      const { id } = await p.walkIn(p.main, 100, at(0, 0));
      const voidIt = (reason?: string) => p.call('post', `/admin/daily-entries/${id}/void`).send({ reason });
      await voidIt().expect(400);
      await voidIt('  ').expect(400);
      await voidIt('Wrong card').expect(201);
      await voidIt('Wrong card').expect(409);
    });
  });

  it('builds every figure from real payments, by Manila day', async () => {
    const p = await place();
    const a = await p.member(10);
    const b = await p.member(20, p.north);
    await p.pass(b, 50, p.north); // renewed ahead: still one person
    await p.pay(a, 1000, at(-1, 0.5)); // before 8 am: still the day before in UTC
    await p.pay(b, 500, at(-1, 23.5));
    await p.pay(b, 7000, at(-9, 12)); // outside the range
    await p.walkIn(p.main, 60, at(-1, 12));
    await p.walkIn(p.north, 40, at(-1, 23.9));
    await p.walkIn(p.main, 999, at(-2, 23.9)); // the period before
    const days = `period=custom&startDate=${dateText(-1)}&endDate=${dateText(-1)}`;
    const get = async (path: string) => (await p.call('get', `/gym/analytics/${path}`).expect(200)).body;

    const all = await get(`revenue-metrics?${days}`);
    expect(all).toMatchObject({
      totalRevenue: 1600,
      subscriptionRevenue: 1500,
      dailyRevenue: 100,
      dailyEntryCount: 2,
      previousPeriodRevenue: 999,
      revenueByPlan: [{ planId: p.planId, revenue: 1500, memberCount: 2, percentage: 100 }],
      revenueTimeline: [{ date: dateText(-1), revenue: 1600, transactionCount: 4 }],
      averageRevenuePerMember: 800,
    });
    expect(all.revenueByBranch.map((r: any) => [r.branchId, r.revenue, r.memberCount])).toEqual([
      [p.main, 1060, 1],
      [p.north, 540, 1],
    ]);

    const north = await get(`revenue-metrics?${days}&branchId=${p.north}`);
    expect(north).toMatchObject({ totalRevenue: 540, dailyRevenue: 40, subscriptionRevenue: 500 });

    const performance = await get(`branch-performance?${days}`);
    expect(performance.map((r: any) => [r.branchName, r.totalRevenue, r.totalMembers, r.activeMembers, r.rank])).toEqual([
      ['Main', 1060, 1, 1, 1],
      ['North', 540, 1, 1, 2],
    ]);
    expect(await get(`member-growth?${days}`)).toMatchObject({ totalMembers: 2, activeMembers: 2, churnRate: 0 });
    const insights = await get(`owner-insights?${days}&branchId=${p.main}`);
    expect(insights.topPerformingPlans[0]).toMatchObject({ planId: p.planId, revenue: 1000 });
    for (const period of ['today', 'this_week', 'this_month', 'this_year']) {
      await get(`revenue-metrics?period=${period}`);
    }
  });
});
