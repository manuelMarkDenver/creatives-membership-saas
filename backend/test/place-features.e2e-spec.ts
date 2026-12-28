/**
 * Features and add-ons per place: only super admins see and switch them, one switch at a time.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { newBillingRecord } from '../src/modules/billing/billing-records';

describe('Features and add-ons per place (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  const URL = '/api/v1/admin/place-features';
  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(role: 'OWNER' | 'MANAGER' | 'STAFF' | 'SUPER_ADMIN', tenantId: string | null) {
    const user = await prisma.user.create({
      data: {
        firstName: role, lastName: 'Test', email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
        role, tenantId, emailVerified: true,
      },
    });
    return signLoginToken(user);
  }
  async function makePlace(placeType: string) {
    const tenant = await prisma.tenant.create({
      data: {
        name: 'Features Test', slug: `ft-${randomUUID()}`, category: 'GYM', placeType,
        billing: { create: newBillingRecord(placeType) }, branches: { create: { name: 'Main' } },
      },
      include: { branches: true },
    });
    return { id: tenant.id, branchId: tenant.branches[0].id };
  }
  const addPerson = (tenantId: string, primaryBranchId: string, profile: object = {}) =>
    prisma.user.create({
      data: {
        firstName: 'Mia', lastName: 'Sample', email: `m-${randomUUID()}@example.test`, role: 'CLIENT', tenantId,
        gymMemberProfile: { create: { tenantId, primaryBranchId, ...profile } },
      },
    });

  const see = async (id: string) => (await http().get(`${URL}/${id}`).set(as(admin)).expect(200)).body;
  const flip = (id: string, key: string, on: unknown, token = admin) =>
    http().patch(`${URL}/${id}/${key}`).set(as(token)).send({ on } as object);
  const usual = (id: string, token = admin) => http().post(`${URL}/${id}/usual`).set(as(token));
  const row = (list: any, key: string) => [...list.features, ...list.addOns].find((r: any) => r.key === key);
  const stored = async (id: string) => prisma.tenant.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    admin = await login('SUPER_ADMIN', null);
  }, 60000);
  afterAll(() => app.close());

  it('owners, managers, staff and a super admin viewing as owner can neither read nor switch', async () => {
    const { id } = await makePlace('gym');
    const viewing = (await http().post('/api/v1/admin/view-as').set(as(admin)).send({ tenantId: id }).expect(201)).body.token;
    await http().post('/api/v1/admin/view-as/full-access').set(as(viewing)).send({ reason: 'Testing the switches' }).expect(200);
    const tokens = [await login('OWNER', id), await login('MANAGER', id), await login('STAFF', id), viewing];
    for (const token of tokens) {
      await http().get(URL).set(as(token)).expect(403);
      await http().get(`${URL}/${id}`).set(as(token)).expect(403);
      await flip(id, 'staffPay', true, token).expect(403);
      await flip(id, 'crossBranch', true, token).expect(403);
      await usual(id, token).expect(403);
    }
    await http().get(`${URL}/${id}`).expect((r) => expect([401, 403]).toContain(r.status));
    expect(await stored(id)).toMatchObject({ featureOverrides: null, crossBranchAccessEnabled: false });
  });

  it('an owner cannot get there through their own place details or settings either', async () => {
    const { id } = await makePlace('gym');
    await prisma.tenant.update({ where: { id }, data: { onboardingCompletedAt: new Date() } });
    const owner = await login('OWNER', id);
    await http().put('/api/v1/tenants/current').set(as(owner)).send({ featureOverrides: { staffPay: true }, placeType: 'office' }).expect(200);
    await http().put('/api/v1/tenants/current').set(as(owner)).send({ crossBranchAccessEnabled: true }).expect(400);
    await http().put('/api/v1/tenants/current/settings').set(as(owner)).send({ crossBranchAccessEnabled: true, featureOverrides: { staffPay: true } });
    await http().put(`/api/v1/tenants/${id}`).set(as(owner)).send({ featureOverrides: { staffPay: true } }).expect(403);
    expect(await stored(id)).toMatchObject({ featureOverrides: null, crossBranchAccessEnabled: false, placeType: 'gym' });
  });

  it('shows what is on, what is usual, and prices', async () => {
    const list = await see((await makePlace('gym')).id);
    expect(list.kind).toBe('Gym');
    expect(row(list, 'walkIns')).toMatchObject({ on: true, usual: true, changed: false, blocked: null, confirm: null });
    expect(row(list, 'activities')).toMatchObject({ on: false, usual: false, changed: false });
    expect(row(list, 'staffPay')).toMatchObject({ on: true, monthlyPrice: 299, freeForNow: true }); // gyms start with it
    expect(row(await see((await makePlace('pool')).id), 'staffPay')).toMatchObject({ on: false });
    expect(row(list, 'crossBranch')).toMatchObject({ on: false, monthlyPrice: 499, freeForNow: true });
    expect(list.ownerChoices).toMatchObject([{ key: 'tabletPhotos', on: true }]);
  });

  it('switches one at a time, forgets a switch that is back at the usual, and back to usual keeps add-ons', async () => {
    const { id } = await makePlace('gym');
    // All at once: none undoes another.
    await Promise.all([
      flip(id, 'activities', true).expect(200),
      flip(id, 'walkIns', false).expect(200),
      flip(id, 'staffPay', true).expect(200),
      flip(id, 'crossBranch', true).expect(200),
    ]);
    expect(await stored(id)).toMatchObject({
      featureOverrides: { activities: true, walkIns: false, staffPay: true }, crossBranchAccessEnabled: true,
    });
    expect(row(await see(id), 'walkIns')).toMatchObject({ on: false, usual: true, changed: true });
    // The pages of the place follow.
    const now = await http().get('/api/v1/place-types/current').query({ tenantId: id }).set(as(admin)).expect(200);
    expect(now.body.placeType.features).toMatchObject({ activities: true, walkIns: false, staffPay: true });

    const { places, addOns } = (await http().get(URL).set(as(admin)).expect(200)).body;
    expect(addOns.map((a: any) => a.key)).toEqual(['crossBranch', 'staffPay']);
    expect(places.find((p: any) => p.tenantId === id)).toEqual({
      tenantId: id,
      addOns: ['crossBranch', 'staffPay'],
      changed: [{ key: 'walkIns', name: 'Walk-ins', on: false }, { key: 'activities', name: 'Activities', on: true }],
    });

    await flip(id, 'walkIns', true).expect(200);
    expect((await stored(id)).featureOverrides).toEqual({ activities: true, staffPay: true });
    await usual(id).expect(201);
    expect(await stored(id)).toMatchObject({ featureOverrides: { staffPay: true }, crossBranchAccessEnabled: true });
    // An add-on someone switched is remembered as such, whatever the kind of place starts with.
    await flip(id, 'staffPay', false).expect(200);
    expect((await stored(id)).featureOverrides).toEqual({ staffPay: false });
    expect(row(await see(id), 'staffPay').on).toBe(false);
  });

  it('refuses what can not work, with the reason', async () => {
    const { id } = await makePlace('office');
    expect(row(await see(id), 'plans').blocked).toBe('Nobody pays at this kind of place.');
    expect((await flip(id, 'plans', true).expect(400)).body.message).toBe('Nobody pays at this kind of place.');
    await flip(id, 'staffPay', true).expect(200);
    await flip(id, 'hours', false).expect(200);
    for (const key of ['staffHours', 'staffPay']) {
      expect(row(await see(id), key)).toMatchObject({ on: false, blocked: 'Needs the Hours page.' });
      await flip(id, key, true).expect(400);
    }
    // Hours back: the add-on is there again.
    await flip(id, 'hours', true).expect(200);
    expect(row(await see(id), 'staffPay')).toMatchObject({ on: true, blocked: null });

    await flip(id, 'nonsense', true).expect(404);
    await flip(id, 'constructor', true).expect(404);
    await flip(id, 'hours', 'yes').expect(400);
    await flip(randomUUID(), 'hours', false).expect(404);
    await http().get(`${URL}/${randomUUID()}`).set(as(admin)).expect(404);
  });

  it('says what does not match the kind of place, and still lets it be switched', async () => {
    const { id } = await makePlace('home');
    const list = await see(id);
    expect(list).toMatchObject({ kind: 'Home / family', group: 'Households' });
    for (const key of ['staffHours', 'staffPay', 'crossBranch'])
      expect(row(list, key)).toMatchObject({ on: false, blocked: null, misfit: { when: true, why: expect.any(String) } });
    expect(row(list, 'hours')).toMatchObject({ on: true, misfit: { when: false } });
    expect(row(list, 'activities').misfit).toBeNull();
    // What is locked says why it is locked, nothing more.
    expect(row(list, 'plans')).toMatchObject({ blocked: 'Nobody pays at this kind of place.', misfit: null });
    // Looking changed nothing, and a mismatch is not refused.
    expect((await stored(id)).featureOverrides).toBeNull();
    await flip(id, 'staffHours', true).expect(200);
    expect(row(await see(id), 'staffHours')).toMatchObject({ on: true, misfit: { when: true } });
    expect((await stored(id)).featureOverrides).toEqual({ staffHours: true });

    const gym = await see((await makePlace('gym')).id);
    expect(gym.group).toBe('Memberships');
    expect(row(gym, 'activities').misfit.when).toBe(true);
    expect(row(gym, 'staffHours').misfit).toBeNull();
  });

  it('lists the kinds under the four groups, and keeps the old headings for older websites', async () => {
    const { templates, groups, types } = (await http().get('/api/v1/place-types').expect(200)).body;
    expect(templates.map((t: any) => t.label)).toEqual(['Memberships', 'Workplaces', 'Communities', 'Households', 'Other']);
    for (const t of types) {
      expect(templates.map((x: any) => x.key)).toContain(t.template);
      expect(groups.map((x: any) => x.key)).toContain(t.group);
    }
  });

  it('a household has one branch, other places can have more', async () => {
    for (const [kind, status] of [['home', 409], ['office', 201], ['gym', 201]] as const) {
      const { id } = await makePlace(kind);
      await http().post('/api/v1/branches').set(as(admin)).send({ name: 'Second', address: 'Here', tenantId: id }).expect(status);
    }
  });

  it('asks first only when the place uses it, and says what happens', async () => {
    const { id, branchId } = await makePlace('gym');
    let list = await see(id);
    for (const r of [...list.features, ...list.addOns].filter((x) => x.key !== 'staffPay')) expect(r.confirm).toBeNull();

    await prisma.gymMembershipPlan.create({ data: { tenantId: id, name: 'Monthly', price: 500, duration: 30, type: 'MONTHLY' } });
    await prisma.card.create({ data: { uid: `day-${randomUUID()}`, gymId: branchId, type: 'DAILY' } });
    await addPerson(id, branchId, { accessLevel: 'ALL_BRANCHES' });
    const coach = await addPerson(id, branchId, { isStaff: true });
    await prisma.event.create({ data: { gymId: branchId, type: 'CHECK_IN', memberId: coach.id } });
    await prisma.activity.create({ data: { tenantId: id, code: 'break', name: 'Break' } });
    await flip(id, 'crossBranch', true).expect(200);
    await flip(id, 'staffPay', true).expect(200);
    await flip(id, 'activities', true).expect(200);
    list = await see(id);
    expect(row(list, 'plans').confirm).toContain('1 plan is kept');
    expect(row(list, 'walkIns').confirm).toContain('1 walk-in card is kept');
    expect(row(list, 'expiry').confirm).toContain('after their last day');
    expect(row(list, 'hours').confirm).toContain('Staff hours and Staff pay go off with it');
    expect(row(list, 'activities').confirm).toContain('1 activity');
    expect(row(list, 'staffHours').confirm).toContain('1 person already there stays');
    expect(row(list, 'crossBranch').confirm).toContain('own branch');
    expect(row(list, 'staffPay').confirm).toContain('Nothing is deleted');
    expect(row(list, 'revenue').confirm).toBeNull();

    // Letting passes expire again shuts someone without one out: staff don't count.
    await flip(id, 'expiry', false).expect(200);
    expect(row(await see(id), 'expiry').confirm).toBe('1 person has no valid pass and will be refused at the door.');
  });

  it('tablets hear about it on their next sync', async () => {
    const { id, branchId } = await makePlace('gym');
    const member = await addPerson(id, branchId, { accessLevel: 'ALL_BRANCHES' });
    await prisma.activity.create({ data: { tenantId: id, code: 'break', name: 'Break' } });
    const t = await app.get(TerminalsService, { strict: false }).createTerminal({ tenantId: id, branchId, name: 'Desk' });
    const tablet = {
      'x-terminal-id-encoded': Buffer.from(t.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(t.secret).toString('base64'),
    };
    const pull = async (cursor?: string) =>
      (await http().get('/api/v1/sync/pull').query(cursor ? { cursor } : {}).set(tablet).expect(200)).body;
    const before = await pull();
    expect(before.policy).toMatchObject({ crossBranchEnabled: false, ignoreExpiry: false });
    expect(before.changes.activities).toEqual([]);
    await flip(id, 'crossBranch', true).expect(200);
    await flip(id, 'expiry', false).expect(200);
    await flip(id, 'activities', true).expect(200);
    const after = await pull(before.nextCursor);
    expect(after.policy).toMatchObject({ crossBranchEnabled: true, ignoreExpiry: true });
    expect(after.changes.members).toMatchObject([{ id: member.id, accessScope: 'ALL' }]);
    expect(after.changes.activities).toHaveLength(1);
  });

  it('another kind of place starts from its own features and keeps its add-ons', async () => {
    const { id } = await makePlace('gym');
    const save = (body: object) => http().put(`/api/v1/tenants/${id}`).set(as(admin)).send(body).expect(200);
    await flip(id, 'walkIns', false).expect(200);
    await flip(id, 'staffPay', true).expect(200);
    await save({ name: `Renamed ${randomUUID()}`, placeType: 'gym' });
    expect((await stored(id)).featureOverrides).toEqual({ walkIns: false, staffPay: true });
    await save({ placeType: 'pool' });
    expect((await stored(id)).featureOverrides).toEqual({ staffPay: true });
    // Naming the switches still works as before.
    await save({ placeType: 'gym', featureOverrides: { hours: false } });
    expect((await stored(id)).featureOverrides).toEqual({ hours: false });
  });

  it('a gym that changes kind keeps the Staff pay it started with only if it uses it', async () => {
    const change = async (uses: boolean) => {
      const { id, branchId } = await makePlace('gym');
      const coach = await addPerson(id, branchId, { isStaff: true });
      if (uses) await prisma.payRate.create({ data: { tenantId: id, memberId: coach.id, unit: 'HOUR', centavos: 100_00, startsOn: '2026-12-01', createdById: 'x' } });
      await http().put(`/api/v1/tenants/${id}`).set(as(admin)).send({ placeType: 'pool' }).expect(200);
      return row(await see(id), 'staffPay').on;
    };
    expect([await change(true), await change(false)]).toEqual([true, false]);
  });

  it('switching add-ons leaves billing alone', async () => {
    const { id } = await makePlace('gym');
    const bill = () => prisma.tenantBilling.findUniqueOrThrow({ where: { tenantId: id } });
    const before = await bill();
    await flip(id, 'staffPay', true).expect(200);
    await flip(id, 'crossBranch', true).expect(200);
    expect(await bill()).toEqual(before);
    expect(await prisma.tenantInvoice.count({ where: { tenantId: id } })).toBe(0);
  });
});
