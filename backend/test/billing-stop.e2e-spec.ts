/**
 * Places that don't pay: taps stop and the website is view-only 7 days after the period ends, tablets
 * keep syncing, and a payment lifts it at once.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway LOCAL database with migrations applied.
 */
import { INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { newBillingRecord } from '../src/modules/billing/billing-records';
import { addDays, manilaDay, toDbDate } from '../src/modules/billing/billing-rules';
import { PLAN_ENDED_MESSAGE } from '../src/modules/billing/place-stop';
import { SyncPullService } from '../src/modules/sync/sync-pull.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const PASSWORD = 'e2e-password-1';
const today = () => manilaDay(new Date());

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Login = { id: string; email: string };

describe('Places that do not pay (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let superAdmin: Login;
  let passwordHash: string;

  const call = (method: Method, path: string, who: Login, body?: object, tenantHeader?: string) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set({ 'x-bypass-auth': 'true', 'x-bypass-user': who.email });
    if (tenantHeader) req.set('x-tenant-id', tenantHeader);
    return body ? req.send(body) : req;
  };

  const login = (role: any, tenantId: string | null, branchId?: string): Promise<Login> =>
    prisma.user.create({
      data: {
        firstName: 'Test',
        lastName: String(role),
        email: `${String(role).toLowerCase()}-${randomUUID()}@example.test`,
        role,
        tenantId,
        password: passwordHash,
        emailVerified: true,
        ...(branchId && {
          gymUserBranches: { create: { branchId, tenantId, accessLevel: 'MANAGER_ACCESS', isPrimary: true } as any },
        }),
      },
    }) as Promise<any>;

  /** A place whose first unpaid day was `daysAgo` days ago (0 = today). */
  const makePlace = async (placeType: string, daysAgo: number, billing: object = {}) => {
    const tenant = await prisma.tenant.create({
      data: {
        name: 'Stop Test',
        slug: `stop-test-${randomUUID()}`,
        category: 'GYM',
        placeType,
        adminEmailRecipients: [],
        onboardingCompletedAt: new Date(),
        billing: {
          create: {
            ...newBillingRecord(placeType),
            periodStart: toDbDate(addDays(today(), -daysAgo - 30)),
            periodEnd: toDbDate(addDays(today(), -daysAgo)),
            trialEndsOn: null,
            ...billing,
          },
        },
      },
    });
    const id = tenant.id;
    const branch = await prisma.branch.create({ data: { tenantId: id, name: 'Main', isMainBranch: true } });
    const person = async () => {
      const user = await prisma.user.create({
        data: {
          firstName: 'Some',
          lastName: 'Person',
          role: 'CLIENT',
          tenantId: id,
          gymMemberProfile: { create: { tenantId: id, primaryBranchId: branch.id } },
        },
      });
      return user.id;
    };
    const memberId = await person();
    if (placeType === 'gym') {
      const plan = await prisma.gymMembershipPlan.create({
        data: { tenantId: id, name: 'Pass', price: 1, duration: 30, type: 'MONTHLY' },
      });
      await prisma.gymMemberSubscription.create({
        data: {
          tenantId: id,
          memberId,
          branchId: branch.id,
          gymMembershipPlanId: plan.id,
          status: 'ACTIVE',
          startDate: new Date(Date.now() - 5 * DAY_MS),
          endDate: new Date(Date.now() + 25 * DAY_MS),
          price: 1,
        },
      });
    }
    const card = async (type: any, owner: string | null) => {
      const uid = String(Math.floor(Math.random() * 1e12));
      await prisma.inventoryCard.create({ data: { uid, allocatedGymId: branch.id, status: 'ASSIGNED' } });
      await prisma.card.create({ data: { uid, gymId: branch.id, type, memberId: owner, active: true } });
      return uid;
    };
    const terminal = await app
      .get(TerminalsService)
      .createTerminal({ tenantId: id, branchId: branch.id, name: 'Front desk' });
    const headers = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    };
    const http = () => request(app.getHttpServer());
    return {
      id,
      branchId: branch.id,
      memberId,
      person,
      card,
      memberCard: await card('MONTHLY', memberId),
      owner: await login('OWNER', id),
      manager: await login('MANAGER', id, branch.id),
      staff: await login('STAFF', id, branch.id),
      check: (cardUid: string) => http().post('/api/v1/access/check').set(headers).send({ cardUid }).expect(201),
      pull: () => http().get('/api/v1/sync/pull').set(headers).expect(200),
      push: (events: object[]) => http().post('/api/v1/sync/push').set(headers).send({ events }).expect(200),
    };
  };
  type Place = Awaited<ReturnType<typeof makePlace>>;

  const addBranch = (place: Place, who = place.owner, header?: string) =>
    call('post', '/branches', who, { name: `Branch ${randomUUID()}`, address: 'Somewhere' }, header);
  const expectBlocked = async (req: request.Test) => {
    const res = await req;
    expect([res.status, res.body.code, res.body.message]).toEqual([402, 'PLAN_ENDED', PLAN_ENDED_MESSAGE]);
  };

  beforeAll(async () => {
    const url = new URL(process.env.DIRECT_URL ?? '');
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Local databases only');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    passwordHash = await bcrypt.hash(PASSWORD, 4);
    superAdmin = await login('SUPER_ADMIN', null);
  });

  afterEach(() => jest.useRealTimers());
  afterAll(() => app?.close());

  describe.each(['gym', 'office'])('%s', (type) => {
    it('works on the last day of grace and stops the day after', async () => {
      const grace = await makePlace(type, 6);
      expect((await grace.check(grace.memberCard)).body.result).toBe('ALLOW');
      await addBranch(grace).expect(201);

      const ended = await makePlace(type, 7);
      expect((await ended.check(ended.memberCard)).body).toEqual({
        result: 'DENY_STOPPED',
        message: "This place's plan has ended",
      });
      await expectBlocked(addBranch(ended));
      expect(await prisma.branch.count({ where: { tenantId: ended.id } })).toBe(1);
    });

    it('a trial that ended stops too; a free place never does', async () => {
      const trial = await makePlace(type, 7, { trialEndsOn: toDbDate(addDays(today(), -7)) });
      expect((await trial.check(trial.memberCard)).body.result).toBe('DENY_STOPPED');
      await expectBlocked(addBranch(trial));

      const free = await makePlace(type, 400, { complimentary: true });
      expect((await free.check(free.memberCard)).body.result).toBe('ALLOW');
      await addBranch(free).expect(201);
      expect((await free.pull()).body.placeBilling).toBeNull();
    });
  });

  it('stops at exactly 00:00 in Manila, for taps, the website and the tablet alike', async () => {
    const place = await makePlace('office', 0);
    const { stopsAt, periodEndsAt } = (await place.pull()).body.placeBilling;
    expect(new Date(stopsAt).toISOString()).toBe(`${addDays(today(), 6)}T16:00:00.000Z`);
    expect(stopsAt - periodEndsAt).toBe(7 * DAY_MS);

    const at = (now: number) =>
      jest.useFakeTimers({
        now,
        doNotFake: [
          'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
          'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
        ],
      });
    // Both cards belong to people here; two cards, so the second tap is no double tap.
    const other = await place.card('MONTHLY', await place.person());
    at(stopsAt - 1000);
    expect((await place.check(place.memberCard)).body.result).toBe('ALLOW');
    await addBranch(place).expect(201);
    expect((await call('get', '/billing/status', place.staff)).body.state).toBe('grace');
    at(stopsAt);
    expect((await place.check(other)).body.result).toBe('DENY_STOPPED');
    await expectBlocked(addBranch(place));
    expect((await call('get', '/billing/status', place.staff)).body.state).toBe('ended');
  });

  describe('taps while ended', () => {
    it('every kind of card is refused and recorded, except admin cards', async () => {
      const place = await makePlace('gym', 7);
      const daily = await place.card('DAILY', null);
      const admin = await place.card('SUPER_ADMIN', null);
      for (const uid of [place.memberCard, daily, '999000111']) {
        expect((await place.check(uid)).body.result).toBe('DENY_STOPPED');
      }
      expect((await place.check(admin)).body.result).toBe('SUPER_ADMIN');
      expect(await prisma.dailyEntry.count({ where: { gymId: place.branchId } })).toBe(0);
      const events = await prisma.event.findMany({
        where: { gymId: place.branchId },
        orderBy: { createdAt: 'asc' },
        select: { type: true, cardUid: true, memberId: true },
      });
      expect(events).toEqual([
        { type: 'ACCESS_DENY_STOPPED', cardUid: place.memberCard, memberId: place.memberId },
        { type: 'ACCESS_DENY_STOPPED', cardUid: daily, memberId: null },
        { type: 'ACCESS_DENY_STOPPED', cardUid: '999000111', memberId: null },
        { type: 'SUPER_ADMIN_ACCESS', cardUid: admin, memberId: null },
      ]);
    });

    it('a card the website was waiting for is not given away', async () => {
      const place = await makePlace('office', 7);
      const uid = String(Math.floor(Math.random() * 1e12));
      await prisma.inventoryCard.create({ data: { uid, allocatedGymId: place.branchId } });
      await prisma.pendingMemberAssignment.create({
        data: {
          gymId: place.branchId,
          memberId: await place.person(),
          purpose: 'ONBOARD',
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      expect((await place.check(uid)).body.result).toBe('DENY_STOPPED');
      expect(await prisma.card.findUnique({ where: { uid } })).toBeNull();
    });
  });

  describe('sync while ended', () => {
    it('pull works and says when it stopped; push takes everything, over the limit too', async () => {
      const place = await makePlace('office', 30);
      for (let i = 0; i < 9; i++) await place.person();
      expect((await place.pull()).body).toMatchObject({
        placeBilling: {
          periodEndsAt: Date.parse(`${addDays(today(), -30)}T00:00:00+08:00`),
          stopsAt: Date.parse(`${addDays(today(), -23)}T00:00:00+08:00`),
          peopleLimit: 10,
          peopleCount: 10,
        },
        changes: { branches: [expect.objectContaining({ id: place.branchId })] },
        policy: expect.any(Object),
      });

      const at = Date.now() - DAY_MS;
      const id = randomUUID();
      const base = { createdAt: at, deviceCreatedAt: at };
      const res = await place.push([
        {
          ...base, id: randomUUID(), type: 'MEMBER_UPSERTED', entityId: id,
          payload: { id, tenantId: place.id, name: 'Offline Person', homeBranchId: place.branchId, accessScope: 'HOME', createdAt: at },
        },
        {
          ...base, id: randomUUID(), type: 'TAP', entityId: place.memberCard,
          payload: {
            id: randomUUID(), tenantId: place.id, branchId: place.branchId, cardUid: place.memberCard,
            memberId: place.memberId, result: 'ALLOW', reason: 'OK', tappedAt: at, deviceWallClockAt: at,
          },
        },
      ]);
      expect(res.body.rejected).toEqual([]);
      expect(res.body.accepted).toHaveLength(2);
      expect((await place.pull()).body.placeBilling.peopleCount).toBe(11);
    });

    it('a tap the tablet itself refused is accepted and stored, and is not a visit', async () => {
      const place = await makePlace('office', 7);
      const at = Date.now() - 1000;
      const id = randomUUID();
      const res = await place.push([
        {
          id, type: 'TAP', entityId: place.memberCard, createdAt: at, deviceCreatedAt: at,
          payload: {
            id, tenantId: place.id, branchId: place.branchId, deviceId: 'd', cardUid: place.memberCard,
            memberId: place.memberId, result: 'DENY_STOPPED', reason: 'PLACE_STOPPED', tappedAt: at, deviceWallClockAt: at,
          },
        },
      ]);
      expect(res.body).toMatchObject({ accepted: [id], rejected: [] });
      const events = await prisma.event.findMany({ where: { gymId: place.branchId } });
      expect(events).toEqual([
        expect.objectContaining({
          type: 'ACCESS_DENY_STOPPED',
          cardUid: place.memberCard,
          memberId: place.memberId,
          createdAt: new Date(at),
          meta: expect.objectContaining({ reason: 'PLACE_STOPPED', source: 'device-sync' }),
        }),
      ]);
      const profile = await prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId: place.memberId } });
      expect(profile.totalVisits).toBe(0);
    });

    it('a billing problem leaves the field out and never fails the sync', async () => {
      const place = await makePlace('office', 0);
      // The service fails inside, like a broken record would make it.
      const broken = new SyncPullService(
        new Proxy(prisma, {
          get: (target, key) =>
            key === 'tenantBilling'
              ? { findUnique: () => Promise.reject(new Error('boom')) }
              : Reflect.get(target, key),
        }),
      );
      const result = JSON.parse(JSON.stringify(await broken.pull(place.id, null)));
      expect(result).not.toHaveProperty('placeBilling');
      expect(result.changes.branches).toHaveLength(1);
    });
  });

  describe('paying lifts it at once', () => {
    it('an owner renews and a super admin marks it paid', async () => {
      const place = await makePlace('gym', 20);
      await expectBlocked(addBranch(place));
      const quote = await call('post', '/billing/renewal/quote', place.owner, { cycle: 'MONTHLY' }).expect(200);
      expect(quote.body.periodStart).toBe(today());
      const first = await call('post', '/billing/renewal', place.owner, { cycle: 'MONTHLY' }).expect(201);
      await call('post', `/billing/invoices/${first.body.invoice.id}/cancel`, place.owner).expect(200);
      const { body } = await call('post', '/billing/renewal', place.owner, { cycle: 'MONTHLY' }).expect(201);
      await expectBlocked(addBranch(place)); // asking is not paying
      await call('post', `/admin/billing/invoices/${body.invoice.id}/mark-paid`, superAdmin, { method: 'Cash' }).expect(200);

      await addBranch(place).expect(201);
      expect((await place.check(place.memberCard)).body.result).toBe('ALLOW');
      expect((await place.pull()).body.placeBilling.stopsAt).toBeGreaterThan(Date.now());
    });

    it('a super admin extends the period, or makes the place free', async () => {
      const place = await makePlace('office', 20);
      await call('post', `/admin/billing/${place.id}/extend`, superAdmin, { lastDay: addDays(today(), 3) }).expect(200);
      await addBranch(place).expect(201);
      expect((await place.check(place.memberCard)).body.result).toBe('ALLOW');

      const other = await makePlace('office', 20);
      await call('patch', `/admin/billing/${other.id}`, superAdmin, { complimentary: true }).expect(200);
      await addBranch(other).expect(201);
    });
  });

  describe('who is stopped', () => {
    it('owner, manager and staff can look but not change; super admins can do both', async () => {
      const place = await makePlace('office', 7);
      const disableCard = `/admin/members/${place.memberId}/disable-card`;
      for (const who of [place.owner, place.manager, place.staff]) {
        await call('get', '/branches', who).expect(200);
        await call('get', `/gym/users/tenant/${place.id}`, who, undefined, place.id).expect(200);
        const res = await call('post', disableCard, who, { reason: 'LOST' }, place.id);
        expect([who.email.split('-')[0], res.status]).toEqual([who.email.split('-')[0], 402]);
      }
      await call('put', `/tenants/${place.id}`, superAdmin, { name: 'Renamed' }).expect(200);
      expect((await prisma.card.findUniqueOrThrow({ where: { uid: place.memberCard } })).active).toBe(true);
    });

    it("another place's id in the request neither dodges nor causes it", async () => {
      const ended = await makePlace('office', 7);
      const paid = await makePlace('office', -20);
      await expectBlocked(addBranch(ended, ended.owner, paid.id));
      await expectBlocked(
        call('post', `/branches?tenantId=${paid.id}`, ended.owner, { name: 'X', address: 'Y' }, paid.id),
      );
      await addBranch(paid, paid.owner, ended.id).expect(201);
    });

    it('signing in, own password and own profile still work', async () => {
      const place = await makePlace('office', 7);
      const http = () => request(app.getHttpServer());
      const { body } = await http()
        .post('/api/v1/auth/login')
        .send({ email: place.owner.email, password: PASSWORD })
        .expect(201);
      await http()
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${body.data.token}`)
        .send({ currentPassword: PASSWORD, newPassword: 'New-e2e-Password-2!' })
        .expect(201);
      await call('patch', `/gym/users/${place.owner.id}`, place.owner, { firstName: 'New' }, place.id).expect(200);
      await expectBlocked(
        call('patch', `/gym/users/${place.staff.id}`, place.owner, { firstName: 'New' }, place.id),
      );
    });

    it('managers and staff may read the state and dates, and nothing about money', async () => {
      const place = await makePlace('office', 7);
      for (const who of [place.owner, place.manager, place.staff]) {
        const { body } = await call('get', '/billing/status', who).expect(200);
        expect(body).toEqual({
          state: 'ended',
          onTrial: false,
          lastDay: addDays(today(), -8),
          lastWorkingDay: addDays(today(), -1),
        });
      }
      await call('get', '/billing', place.staff).expect(403);
      const other = await makePlace('office', 0);
      await call('get', `/billing/status?tenantId=${other.id}`, place.staff).expect(403);
      const free = await makePlace('office', 50, { complimentary: true });
      expect((await call('get', '/billing/status', free.manager)).body).toEqual({
        state: 'active', onTrial: false, lastDay: null, lastWorkingDay: null,
      });
    });
  });

  it('every route that changes something is refused, except the short list', async () => {
    const place = await makePlace('gym', 7);
    // A real sign-in: the test header skips some role checks.
    const signIn = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: place.owner.email, password: PASSWORD })
      .expect(201);
    const token = signIn.body.data.token;
    const names = { [RequestMethod.POST]: 'post', [RequestMethod.PUT]: 'put', [RequestMethod.PATCH]: 'patch', [RequestMethod.DELETE]: 'delete' };
    const routes = new Set<string>();
    for (const module of app.get(ModulesContainer).values()) {
      for (const { metatype } of module.controllers.values()) {
        if (!metatype) continue;
        const proto = metatype.prototype;
        for (const key of Object.getOwnPropertyNames(proto)) {
          const method = names[Reflect.getMetadata(METHOD_METADATA, proto[key]) as keyof typeof names];
          if (!method) continue;
          const path = `${Reflect.getMetadata(PATH_METADATA, metatype)}/${Reflect.getMetadata(PATH_METADATA, proto[key])}`;
          routes.add(`${method} /${path.replace(/\/+/g, '/').replace(/^\/|\/$/g, '')}`);
        }
      }
    }
    const sides: Record<string, string[]> = { refused: [], superAdminOnly: [], open: [] };
    for (const route of [...routes].sort()) {
      if (/ \/(auth|billing|sync|access|notifications|cron|pay|webhooks|leave-page)\//.test(route)) {
        sides.open.push(route);
        continue;
      }
      const [method, path] = route.split(' ');
      const url = path.replace(/:(tenantId)/g, place.id).replace(/:\w+/g, randomUUID());
      const res = await request(app.getHttpServer())
        [method as Method](`/api/v1${url}`)
        .set({ Authorization: `Bearer ${token}`, 'x-tenant-id': place.id })
        .send({});
      if (res.status === 402) sides.refused.push(route);
      else if (res.status === 403) sides.superAdminOnly.push(route);
      else throw new Error(`${route} is not covered: ${res.status}`);
    }
    if (process.env.LIST_ROUTES) console.log(JSON.stringify(sides, null, 1));
    // cron, pay and webhooks have no login: a secret, the page's own token and a signature guard them, and
    // a stopped place must be able to pay. leave-page has no login either and closes itself: the test after this one.
    // A new route outside these controllers is refused by itself. One added here needs a decision.
    expect(sides.open).toEqual([
      'post /access/check',
      'post /access/terminals/claim',
      'post /access/terminals/ping',
      'post /auth/change-password',
      'post /auth/events',
      'post /auth/login',
      'post /auth/register-tenant',
      'post /auth/resend-verification',
      'post /auth/set-google-password',
      'post /auth/set-initial-password',
      'post /billing/add-blocks',
      'post /billing/add-blocks/quote',
      'post /billing/invoices/:id/cancel',
      'post /billing/renewal',
      'post /billing/renewal/quote',
      'post /cron/billing',
      'post /leave-page/preview',
      'post /leave-page/requests',
      'post /leave-page/requests/:id/cancel',
      'post /leave-page/set-pin',
      'post /leave-page/sign-in',
      'post /pay/:token/checkout',
      'post /sync/push',
      'post /webhooks/payments/:provider',
      'put /billing/next-blocks',
    ]);
    expect(sides.refused.length).toBeGreaterThan(60);
  });

  it('the page to ask for leave, which has no login, is closed', async () => {
    const routes: [Method, string, object][] = [
      ['get', '', {}],
      ['get', '/mine', {}],
      ['post', '/sign-in', { code: 'E-1', pin: '482615' }],
      ['post', '/set-pin', { code: 'E-1', oneTimeCode: 'ABCD-2345', pin: '482615' }],
      ['post', '/preview', { kindId: randomUUID(), from: '2027-01-04', to: '2027-01-04', half: false }],
      ['post', '/requests', { kindId: randomUUID(), from: '2027-01-04', to: '2027-01-04', half: false }],
      ['post', `/requests/${randomUUID()}/cancel`, {}],
    ];
    for (const [daysAgo, closed] of [[7, true], [6, false]] as const) {
      const place = await makePlace('office', daysAgo);
      const link = randomUUID().replace(/-/g, '').repeat(2);
      await prisma.leavePage.create({ data: { tenantId: place.id, token: link, isOn: true } });
      for (const [method, path, body] of routes) {
        const { status } = await request(app.getHttpServer())[method](`/api/v1/leave-page${path}`).set('x-leave-link', link).send(body);
        // Open, only the first one works without signing in
        expect([path, status]).toEqual([path, closed ? 404 : path === '' ? 200 : 401]);
      }
    }
  });
});
