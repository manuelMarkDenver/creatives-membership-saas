/**
 * People who work at a place: employee codes, start and last day, flexible hours, and hours for a day
 * without taps. Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { localDateOf } from '../src/modules/access/hours-report';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { newBillingRecord } from '../src/modules/billing/billing-records';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('People who work here (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  async function makePlace(placeType = 'gym') {
    const tenant = await prisma.tenant.create({
      data: { name: 'People Test', slug: `pt-${randomUUID()}`, category: 'GYM', placeType, billing: { create: newBillingRecord(placeType) } },
    });
    const branch = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Main', isMainBranch: true } });
    const login = async (role: Role) => {
      const email = `${role.toLowerCase()}-${randomUUID()}@example.test`;
      const user = await prisma.user.create({
        data: { firstName: 'Test', lastName: role, email, role, tenantId: tenant.id, emailVerified: true, password: await bcrypt.hash('Sample-pass-1', 4) },
      });
      await prisma.gymUserBranch.create({ data: { userId: user.id, branchId: branch.id, tenantId: tenant.id, accessLevel: role === 'STAFF' ? 'READ_ONLY' : 'FULL_ACCESS' } });
      const { token } = (await http().post('/api/v1/auth/login').send({ email, password: 'Sample-pass-1' }).expect(201)).body.data;
      return { authorization: `Bearer ${token}`, 'x-tenant-id': tenant.id };
    };
    const web = await login('OWNER');
    const terminal = await app.get(TerminalsService, { strict: false }).createTerminal({ tenantId: tenant.id, branchId: branch.id, name: 'Desk' });
    const tablet = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    };
    const add = (body: object) => http().post('/api/v1/gym/members').set(web).send({ lastName: 'Sample', branchId: branch.id, ...body });
    const added = async (body: object): Promise<string> => (await add(body).expect(201)).body.userId;
    const edit = (id: string, body: object, as: object = web) => http().patch(`/api/v1/gym/users/${id}`).set(as).send(body);
    const event = (type: string, payload: Record<string, unknown>) => ({
      id: randomUUID(), type, entityId: String(payload.id), createdAt: Date.now(), deviceCreatedAt: Date.now(), payload,
    });
    const push = async (...events: object[]) => (await http().post('/api/v1/sync/push').set(tablet).send({ events }).expect(200)).body;
    const tap = (memberId: string, at: Date) =>
      event('TAP', { id: randomUUID(), branchId: branch.id, cardUid: 'SAMPLE1', memberId, result: 'ALLOW', reason: 'OK', tappedAt: at.getTime() });
    const onTablet = (name: string, isStaff: boolean) =>
      event('MEMBER_UPSERTED', { id: randomUUID(), tenantId: tenant.id, homeBranchId: branch.id, name, phone: null, accessScope: 'HOME', allowedBranchIds: [], disabled: false, createdAt: Date.now(), updatedAt: Date.now(), isStaff });
    const profile = (userId: string) => prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId } });
    const code = async (userId: string) => (await profile(userId)).externalMemberId;
    const list = async (query: object = {}) => (await http().get(`/api/v1/gym/users/tenant/${tenant.id}`).query(query).set(web).expect(200)).body;
    const hours = async (from: string, to = from) => (await http().get('/api/v1/admin/hours').query({ from, to }).set(web).expect(200)).body;
    const pull = async () => (await http().get('/api/v1/sync/pull').set(tablet).expect(200)).body;
    const fix = (body: object, as: object = web) => http().post('/api/v1/admin/hours/corrections').set(as).send({ reason: 'Forgot the card', ...body });
    return { id: tenant.id, branchId: branch.id, web, login, add, added, edit, event, push, tap, onTablet, profile, code, list, hours, pull, fix };
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
  }, 60000);
  afterAll(() => app.close());

  describe('employee codes', () => {
    it('are made for staff and for everyone at an office, not for members or at a home', async () => {
      const gym = await makePlace();
      const member = await gym.added({ firstName: 'Mia', days: 30, paymentAmount: 500 });
      const [cole, gus] = [await gym.added({ firstName: 'Cole', isStaff: true }), await gym.added({ firstName: 'Gus', isStaff: true })];
      expect(await Promise.all([member, cole, gus].map(gym.code))).toEqual([null, 'E-001', 'E-002']);
      const office = await makePlace('office');
      expect(await office.code(await office.added({ firstName: 'Eve' }))).toBe('E-001'); // each place counts for itself
      const home = await makePlace('home');
      expect(await home.code(await home.added({ firstName: 'Kid' }))).toBeNull();
    });

    it('stay different when many are added at once, on the web and on tablets', async () => {
      const p = await makePlace();
      const taken = [];
      const results = await Promise.all([
        ...Array.from({ length: 6 }, (_, i) => p.add({ firstName: `W${i}`, isStaff: true })),
        ...Array.from({ length: 4 }, (_, i) => p.push(p.onTablet(`Tablet ${i}`, true), p.onTablet(`Desk ${i}`, true))),
      ]);
      for (const r of results.slice(0, 6)) expect((r as any).status).toBe(201);
      for (const r of results.slice(6)) expect((r as any).accepted).toHaveLength(2);
      for (const x of await prisma.gymMemberProfile.findMany({ where: { tenantId: p.id } })) taken.push(x.externalMemberId);
      expect(taken.sort()).toEqual(Array.from({ length: 14 }, (_, i) => `E-${String(i + 1).padStart(3, '0')}`));
    });

    it('a member added on a tablet at a gym gets none', async () => {
      const p = await makePlace();
      const ev = p.onTablet('Mel Member', false);
      expect((await p.push(ev)).accepted).toHaveLength(1);
      expect(await p.code((ev.payload as any).id)).toBeNull();
    });

    it('can be changed or typed at the start, and are refused with the name when taken', async () => {
      const p = await makePlace();
      const cole = await p.added({ firstName: 'Cole', isStaff: true });
      const gus = await p.added({ firstName: 'Gus', isStaff: true, externalMemberId: ' GUARD-7 ' });
      expect(await p.code(gus)).toBe('GUARD-7');
      await p.edit(cole, { externalMemberId: 'E-050' }).expect(200);
      const taken = await p.edit(gus, { externalMemberId: 'e-050', firstName: 'Changed' }).expect(409);
      expect(taken.body.message).toBe('Employee code e-050 is already used by Cole Sample');
      expect(await prisma.user.findUniqueOrThrow({ where: { id: gus } })).toMatchObject({ firstName: 'Gus' }); // all or nothing
      expect((await p.add({ firstName: 'Dan', isStaff: true, externalMemberId: 'guard-7' }).expect(409)).body.message).toContain('already used by Gus');
      expect(await prisma.user.count({ where: { tenantId: p.id, firstName: 'Dan' } })).toBe(0);
      expect(await p.code(await p.added({ firstName: 'Fay', isStaff: true }))).toBe('E-051');
      for (const bad of ['', '   ', null, 'x'.repeat(31)]) await p.edit(gus, { externalMemberId: bad }).expect(400);
      await p.edit(gus, { externalMemberId: 'Guard-7' }).expect(200); // their own, in other letters
      const other = await makePlace();
      expect(await other.code(await other.added({ firstName: 'Ann', isStaff: true, externalMemberId: 'GUARD-7' }))).toBe('GUARD-7');
    });

    it('two people given the same typed code at once: one gets it', async () => {
      const p = await makePlace();
      const ids = [await p.added({ firstName: 'A', isStaff: true }), await p.added({ firstName: 'B', isStaff: true })];
      const res = await Promise.all(ids.map((id) => p.edit(id, { externalMemberId: 'SAME' })));
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('people from before get theirs from the migration, without touching imported codes or tablets', async () => {
      const [gym, office] = [await makePlace(), await makePlace('office')];
      const ids = { a: await gym.added({ firstName: 'A', isStaff: true }), b: await gym.added({ firstName: 'B', isStaff: true }), m: await gym.added({ firstName: 'M', days: 30, paymentAmount: 1 }), n: await gym.added({ firstName: 'N', days: 30, paymentAmount: 1 }), e: await office.added({ firstName: 'E' }) };
      const set = (userId: string, externalMemberId: string | null, more = {}) => prisma.gymMemberProfile.update({ where: { userId }, data: { externalMemberId, ...more } });
      await set(ids.a, null, { deletedAt: new Date() });
      await set(ids.b, null);
      await set(ids.m, 'E-007'); // from an import
      await set(ids.e, null);
      const before = (await gym.profile(ids.b)).updatedAt;
      const sql = readFileSync(join(__dirname, '../prisma/migrations/20261224010000_people_employee_codes/migration.sql'), 'utf8');
      await prisma.$executeRawUnsafe(sql);
      expect(await Promise.all([ids.a, ids.b, ids.m, ids.n].map(gym.code))).toEqual(['E-008', 'E-009', 'E-007', null]);
      expect(await office.code(ids.e)).toBe('E-001');
      expect((await gym.profile(ids.b)).updatedAt).toEqual(before);
      await prisma.$executeRawUnsafe(sql); // again changes nothing
      expect(await gym.code(ids.b)).toBe('E-009');
    });

    it('anyone missed gets one when the list is opened, once, also when two open it', async () => {
      const p = await makePlace();
      const ids = [await p.added({ firstName: 'A', isStaff: true }), await p.added({ firstName: 'B', isStaff: true })];
      await prisma.gymMemberProfile.updateMany({ where: { tenantId: p.id }, data: { externalMemberId: null } });
      const [one, two] = await Promise.all([p.list(), p.list()]);
      for (const l of [one, two]) expect(ids.map((id) => l.find((u: any) => u.id === id).gymMemberProfile.externalMemberId)).toEqual(['E-001', 'E-002']);
    });

    it('find people who work here, and a list of only staff can be asked for', async () => {
      const p = await makePlace();
      const cole = await p.added({ firstName: 'Cole', isStaff: true });
      const mia = await p.added({ firstName: 'Mia', days: 30, paymentAmount: 1 });
      await prisma.gymMemberProfile.update({ where: { userId: mia }, data: { externalMemberId: 'X-001' } });
      expect((await p.list({ search: 'e-001', role: 'CLIENT' })).map((u: any) => u.id)).toEqual([cole]);
      expect(await p.list({ search: 'X-001' })).toEqual([]);
      expect((await p.list({ isStaff: 'true', limit: 1 })).map((u: any) => u.id)).toEqual([cole]);
    });
  });

  describe('start date, last day and who may change them', () => {
    it('start today unless picked, and the last day is never before', async () => {
      const p = await makePlace();
      const cole = await p.added({ firstName: 'Cole', isStaff: true });
      const start = async (id: string) => localDateOf((await p.profile(id)).joinedDate as Date);
      expect(await start(cole)).toBe(localDateOf(new Date()));
      expect(await start(await p.added({ firstName: 'Old', isStaff: true, joinedDate: '2025-03-01' }))).toBe('2025-03-01');
      await p.add({ firstName: 'Bad', isStaff: true, joinedDate: '2025-02-30' }).expect(400);
      await p.edit(cole, { joinedDate: '2026-01-15', endedOn: '2026-06-30' }).expect(200);
      expect([await start(cole), (await p.profile(cole)).endedOn]).toEqual(['2026-01-15', '2026-06-30']);
      expect((await p.edit(cole, { endedOn: '2026-01-14' }).expect(400)).body.message).toBe("The last day can't be before the start date");
      await p.edit(cole, { joinedDate: '2026-07-01' }).expect(400);
      for (const bad of [{ endedOn: 'soon' }, { endedOn: '2026-02-30' }, { joinedDate: null }, { flexibleHours: 'yes' }]) await p.edit(cole, bad).expect(400);
      await p.edit(cole, { endedOn: null }).expect(200);
      expect((await p.profile(cole)).endedOn).toBeNull();
    });

    it('a manager may, a front desk login, a member and another place may not', async () => {
      const [p, other] = [await makePlace(), await makePlace()];
      const cole = await p.added({ firstName: 'Cole', isStaff: true });
      const mia = await p.added({ firstName: 'Mia', days: 30, paymentAmount: 1 });
      await p.edit(cole, { flexibleHours: true }, await p.login('MANAGER')).expect(200);
      await p.edit(cole, { flexibleHours: false }, await p.login('STAFF')).expect(403);
      await p.edit(cole, { flexibleHours: false }, other.web).expect(404);
      expect((await p.edit(mia, { flexibleHours: true }).expect(400)).body.message).toBe('Only people who work here have these details');
      expect((await p.profile(cole)).flexibleHours).toBe(true);
    });
  });

  describe('flexible hours', () => {
    it('count the time, and nothing is missing, short or long', async () => {
      const p = await makePlace();
      const [boss, guard] = [await p.added({ firstName: 'Boss', isStaff: true }), await p.added({ firstName: 'Gus', isStaff: true })];
      await p.edit(boss, { flexibleHours: true }).expect(200);
      const [lunch] = (await http().get('/api/v1/admin/activities/staff').set(p.web).expect(200)).body;
      const d = [3, 2].map((n) => localDateOf(new Date(Date.now() - n * DAY)));
      const at = (date: string, t: string) => new Date(`${date}T${t}:00+08:00`);
      const act = (memberId: string, action: string, t: string) =>
        p.event('ACTIVITY', { id: randomUUID(), branchId: p.branchId, cardUid: 'SAMPLE1', memberId, activityId: lunch.id, activityName: 'x', action, at: at(d[0], t).getTime() });
      for (const id of [boss, guard])
        await p.push(p.tap(id, at(d[0], '08:00')), act(id, 'START', '12:00'), act(id, 'END', '12:10'), p.tap(id, at(d[0], '17:00')), p.tap(id, at(d[1], '20:00')));
      const { rows } = await p.hours(d[0], d[1]);
      const of = (id: string, date: string) => rows.find((r: any) => r.memberId === id && r.date === date);
      expect(of(guard, d[0])).toMatchObject({ flexible: false, activityPeriods: [{ mark: 'SHORT' }] });
      expect(of(guard, d[1])).toMatchObject({ missingTapOut: true });
      expect(of(boss, d[0])).toMatchObject({ flexible: true, totalSeconds: 9 * 3600, paidSeconds: 9 * 3600 - 600, activityPeriods: [{ mark: null, seconds: 600 }] });
      expect(of(boss, d[1])).toMatchObject({ flexible: true, missingTapOut: false, atWork: false, tapCount: 1 });
      const dash = (await http().get('/api/v1/admin/hours/dashboard').set(p.web).expect(200)).body;
      expect(dash.missingTapOuts.map((m: any) => m.memberId)).toEqual([guard]);
      // Corrections still work on their days.
      await p.fix({ memberId: boss, date: d[1], items: [{ action: 'ADD', kind: 'TAP', branchId: p.branchId, at: at(d[1], '22:00').toISOString() }] }).expect(201);
      expect((await p.hours(d[1])).rows.find((r: any) => r.memberId === boss)).toMatchObject({ totalSeconds: 2 * 3600, edited: true });
      // Tablets are told, and only about them.
      const { members } = (await p.pull()).changes;
      expect(members.find((m: any) => m.id === boss).flexibleHours).toBe(true);
      expect('flexibleHours' in members.find((m: any) => m.id === guard)).toBe(false);
    });

    it('someone with flexible hours who is in now still shows as in', async () => {
      const p = await makePlace('office');
      const boss = await p.added({ firstName: 'Boss' });
      await p.edit(boss, { flexibleHours: true }).expect(200);
      await p.push(p.tap(boss, new Date(Date.now() - 1000)));
      const dash = (await http().get('/api/v1/admin/hours/dashboard').set(p.web).expect(200)).body;
      expect(dash.inNow.map((x: any) => x.memberId)).toEqual([boss]);
      expect(dash.missingTapOuts).toEqual([]);
    });
  });

  describe('hours for a day without taps', () => {
    const date = localDateOf(new Date(Date.now() - 3 * DAY));
    const next = localDateOf(new Date(Date.now() - 2 * DAY));
    const at = (t: string, day = date) => new Date(`${day}T${t}:00+08:00`);
    const tapAt = (branchId: string, when: Date) => ({ action: 'ADD', kind: 'TAP', branchId, at: when.toISOString() });

    it('are one day with a break, a reason and a history', async () => {
      const p = await makePlace();
      const cole = await p.added({ firstName: 'Cole', isStaff: true });
      const [lunch] = (await http().get('/api/v1/admin/activities/staff').set(p.web).expect(200)).body;
      const items = [
        tapAt(p.branchId, at('08:00')), tapAt(p.branchId, at('17:00')),
        { action: 'ADD', kind: 'ACTIVITY_START', activityId: lunch.id, branchId: p.branchId, at: at('12:00').toISOString() },
        { action: 'ADD', kind: 'ACTIVITY_END', activityId: lunch.id, branchId: p.branchId, at: at('13:00').toISOString() },
      ];
      await p.fix({ memberId: cole, date, newDay: true, reason: ' ', items }).expect(400);
      await p.fix({ memberId: cole, date, newDay: true, items }, await p.login('STAFF')).expect(403);
      await p.fix({ memberId: cole, date, newDay: true, items }, await p.login('MANAGER')).expect(201);
      const report = await p.hours(date);
      expect(report.people[0]).toMatchObject({ id: cole, branchId: p.branchId });
      expect(report.rows).toMatchObject([{ memberId: cole, totalSeconds: 9 * 3600, paidSeconds: 8 * 3600, edited: true, missingTapOut: false, corrections: [{ reason: 'Forgot the card' }, {}, {}, {}] }]);
      const again = await p.fix({ memberId: cole, date, newDay: true, items: items.slice(0, 2) }).expect(409);
      expect(again.body.message).toContain('already have hours on that day');
    });

    it('two people adding the same day at once: the day is added once', async () => {
      const p = await makePlace();
      const cole = await p.added({ firstName: 'Cole', isStaff: true });
      const items = [tapAt(p.branchId, at('08:00')), tapAt(p.branchId, at('17:00'))];
      const res = await Promise.all([1, 2, 3].map(() => p.fix({ memberId: cole, date, newDay: true, items })));
      expect(res.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      expect((await p.hours(date)).rows[0].tapCount).toBe(2);
    });

    it('a locked pay period stays as it is', async () => {
      const p = await makePlace();
      await prisma.tenant.update({ where: { id: p.id }, data: { featureOverrides: { staffPay: true } } });
      const cole = await p.added({ firstName: 'Cole', isStaff: true });
      const items = [tapAt(p.branchId, at('08:00')), tapAt(p.branchId, at('17:00'))];
      const record = await prisma.payRecord.create({
        data: {
          tenantId: p.id, from: date, to: date, version: 1, approvedById: 'x', approvedByName: 'Test',
          lines: { create: { memberId: cole, name: 'Cole', daysWorked: 0, paidSeconds: 0, daysWithoutRate: 0, rates: [], days: [] } },
        },
      });
      const refused = await p.fix({ memberId: cole, date, newDay: true, items }).expect(409);
      expect(refused.body.message).toContain('locked');
      expect(await prisma.eventCorrection.count({ where: { memberId: cole } })).toBe(0);
      await prisma.payRecord.update({ where: { id: record.id }, data: { status: 'REOPENED' } });
      await p.fix({ memberId: cole, date, newDay: true, items }).expect(201);
    });

    it('a night shift works, and times that run into another shift are refused', async () => {
      const p = await makePlace();
      const [gus, dan, fay] = [await p.added({ firstName: 'Gus', isStaff: true }), await p.added({ firstName: 'Dan', isStaff: true }), await p.added({ firstName: 'Fay', isStaff: true })];
      await p.fix({ memberId: gus, date, newDay: true, items: [tapAt(p.branchId, at('22:00')), tapAt(p.branchId, at('06:00', next))] }).expect(201);
      expect((await p.hours(date, next)).rows).toMatchObject([{ memberId: gus, date, totalSeconds: 8 * 3600 }]);
      // Dan never tapped out the evening before: 08:00 would become that tap out.
      const evening = new Date(at('20:00').getTime() - DAY);
      await p.push(p.tap(dan, evening));
      const refused = await p.fix({ memberId: dan, date, newDay: true, items: [tapAt(p.branchId, at('08:00')), tapAt(p.branchId, at('17:00'))] }).expect(400);
      expect(refused.body.message).toContain('run into the shift');
      expect(await prisma.eventCorrection.count({ where: { memberId: dan } })).toBe(0);
      // Fay came at 04:00 the next morning, within a break of the added tap out.
      await p.push(p.tap(fay, at('04:00', next)), p.tap(fay, at('12:00', next)));
      await p.fix({ memberId: fay, date, newDay: true, items: [tapAt(p.branchId, at('20:00')), tapAt(p.branchId, at('02:00', next))] }).expect(400);
      await p.fix({ memberId: fay, date, newDay: true, items: [tapAt(p.branchId, at('08:00')), tapAt(p.branchId, at('17:00'))] }).expect(201);
    });
  });

  it('deleting someone who works here fills in their last day, and their card can still be turned off', async () => {
    const p = await makePlace();
    const profile = (id: string) => prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId: id } });
    const remove = (id: string) => http().post(`/api/v1/gym/members/${id}/soft-delete`).set(p.web).send({ reason: 'OTHER' });
    const cole = await p.added({ firstName: 'Cole', isStaff: true });
    const uid = `SMP${randomUUID().slice(0, 12)}`;
    await prisma.card.create({ data: { uid, gymId: p.branchId, memberId: cole, active: true } });
    await prisma.gymMemberProfile.update({ where: { userId: cole }, data: { cardStatus: 'ACTIVE', cardUid: uid } });
    expect((await remove(cole)).status).toBeLessThan(300);
    const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    expect((await profile(cole)).endedOn).toBe(today);
    expect((await http().post(`/api/v1/admin/members/${cole}/disable-card`).set(p.web).send({ reason: 'LOST' })).status).toBeLessThan(300);
    expect(await prisma.card.findUnique({ where: { uid } })).toMatchObject({ active: false });
    // Back again: the last day the deletion filled in goes, one typed by hand stays.
    await http().post(`/api/v1/gym/members/${cole}/restore`).set(p.web).send({ reason: 'OTHER' }).expect(201);
    expect((await profile(cole)).endedOn).toBeNull();
    await prisma.gymMemberProfile.update({ where: { userId: cole }, data: { endedOn: '2026-11-30' } });
    await remove(cole);
    expect((await profile(cole)).endedOn).toBe('2026-11-30');
    const member = await p.added({ firstName: 'Mia', days: 30, paymentAmount: 1 });
    await remove(member);
    expect((await profile(member)).endedOn).toBeNull();
  });
});
