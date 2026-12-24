/**
 * The Taps page's list, and one branch per home. Runs against a real Postgres: set DIRECT_URL to a
 * throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { newBillingRecord } from '../src/modules/billing/billing-records';

const DAY = '2026-12-10';
const at = (time: string, day = DAY) => new Date(`${day}T${time}:00+08:00`);

describe('Taps (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  async function login(tenantId: string | null, role: Role, branchIds: string[] = []) {
    const email = `${role.toLowerCase()}-${randomUUID()}@example.test`;
    await prisma.user.create({
      data: {
        firstName: 'Test', lastName: role, email, role, tenantId, emailVerified: true, password: await bcrypt.hash('Sample-pass-1', 4),
        gymUserBranches: { create: branchIds.map((branchId) => ({ branchId, tenantId: tenantId!, accessLevel: role === 'MANAGER' ? 'MANAGER_ACCESS' : 'STAFF_ACCESS' })) },
      },
    });
    const { token } = (await http().post('/api/v1/auth/login').send({ email, password: 'Sample-pass-1' }).expect(201)).body.data;
    return { authorization: `Bearer ${token}` };
  }

  async function makePlace(placeType = 'gym') {
    const tenant = await prisma.tenant.create({
      data: { name: 'Taps Test', slug: `tp-${randomUUID()}`, category: 'GYM', placeType, billing: { create: newBillingRecord(placeType) } },
    });
    const main = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Main', isMainBranch: true } });
    const owner = await login(tenant.id, Role.OWNER);
    const terminal = await app.get(TerminalsService, { strict: false }).createTerminal({ tenantId: tenant.id, branchId: main.id, name: 'Desk' });
    const tablet = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    };
    const person = async (firstName: string, isStaff = false) =>
      (await prisma.user.create({
        data: {
          firstName, lastName: 'Sample', role: Role.CLIENT, tenantId: tenant.id,
          gymMemberProfile: { create: { tenantId: tenant.id, primaryBranchId: main.id, isStaff } },
        },
      })).id;
    const event = (type: string, when: Date, payload: object) => ({
      id: randomUUID(), type, entityId: 'x', createdAt: when.getTime(), deviceCreatedAt: when.getTime(), payload: { branchId: main.id, ...payload },
    });
    const tap = (when: Date, cardUid: string, memberId: string | null, result = 'ALLOW', reason = 'OK', more: object = {}) =>
      event('TAP', when, { id: randomUUID(), cardUid, memberId, result, reason, tappedAt: when.getTime(), ...more });
    const push = async (...events: object[]) => {
      const { body } = await http().post('/api/v1/sync/push').set(tablet).send({ events }).expect(200);
      expect(body.rejected).toEqual([]);
    };
    const taps = async (query: object = {}, who = owner) =>
      (await http().get('/api/v1/admin/taps').query({ date: DAY, ...query }).set(who).expect(200)).body;
    return { id: tenant.id, main: main.id, owner, person, event, tap, push, taps };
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

  it('lists a day from a tablet: in, out, refused and walk-in cash, newest first', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana');
    const ben = await p.person('Ben');
    await p.push(
      p.tap(at('08:00'), 'ANA1', ana),
      p.tap(at('09:00'), 'ANA1', ana),
      p.tap(at('10:00'), 'BEN1', ben, 'DENY_EXPIRED', 'NO_ACTIVE_MEMBERSHIP'),
      p.tap(at('10:01'), 'BEN1', ben, 'DENY_EXPIRED', 'NO_ACTIVE_MEMBERSHIP'),
      p.tap(at('11:00'), 'WHO1', null, 'DENY_UNKNOWN', 'CARD_NOT_FOUND'),
      // A walk-in reaches the server twice: the tap and the payment. It is one row.
      p.tap(at('12:00'), 'DAY1', null, 'ALLOW', 'DAILY_WALK_IN'),
      p.event('DAILY_ENTRY', at('12:00'), { cardUid: 'DAY1', amountCents: 10000 }),
      p.tap(at('13:00'), 'DAY1', null, 'ALLOW', 'DAILY_WALK_OUT'),
      p.tap(at('14:00'), 'BOSS1', null, 'ADMIN_CARD', 'ADMIN_CARD'),
      p.tap(at('23:59', '2026-12-09'), 'WHO1', null, 'DENY_UNKNOWN', 'CARD_NOT_FOUND'),
      p.tap(at('00:00', '2026-12-11'), 'WHO1', null, 'DENY_UNKNOWN', 'CARD_NOT_FOUND'),
    );
    const day = await p.taps();
    expect(day.taps.map((t: any) => [t.kind, t.name])).toEqual([
      ['WALK_OUT', null], ['WALK_IN', null], ['REFUSED', null], ['REFUSED', 'Ben Sample'], ['REFUSED', 'Ben Sample'], ['OUT', 'Ana Sample'], ['IN', 'Ana Sample'],
    ]);
    expect(day.taps[1]).toMatchObject({ amount: 100, voided: false });
    expect(day.taps[3]).toMatchObject({ result: 'DENY_EXPIRED', memberId: ben });
    expect(day.summary).toEqual({ cameIn: 2, refused: 2, walkIns: 1, walkInCash: 100 });
    expect((await p.taps({ show: 'refused' })).total).toBe(3);
    expect((await p.taps({ show: 'in' })).total).toBe(2);
    expect((await p.taps({ show: 'walk-ins' })).total).toBe(2);
  });

  it('a voided walk-in stays in the list but not in the money', async () => {
    const p = await makePlace();
    const entry = await prisma.dailyEntry.create({ data: { gymId: p.main, cardUid: 'DAY1', occurredAt: at('12:00'), amount: 150 } });
    expect((await p.taps()).summary.walkInCash).toBe(150);
    await http().post(`/api/v1/admin/daily-entries/${entry.id}/void`).set(p.owner).send({ reason: 'Wrong card' }).expect(201);
    const day = await p.taps();
    expect(day.taps).toMatchObject([{ kind: 'WALK_IN', voided: true }]);
    expect(day.summary).toEqual({ cameIn: 0, refused: 0, walkIns: 0, walkInCash: 0 });
  });

  it('agrees with Hours: a night shift ends the next morning, and a cancelled tap is marked', async () => {
    const p = await makePlace();
    const guard = await p.person('Gus', true);
    await p.push(p.tap(at('22:00', '2026-12-09'), 'GUS1', guard), p.tap(at('06:00'), 'GUS1', guard));
    const day = await p.taps();
    expect(day.taps).toMatchObject([{ kind: 'OUT', isStaff: true, corrected: false }]);
    expect(day.summary.cameIn).toBe(0);
    await http().post('/api/v1/admin/hours/corrections').set(p.owner).send({
      memberId: guard, date: '2026-12-09', reason: 'Wrong tap', items: [{ action: 'CANCEL', target: `e:${day.taps[0].id}` }],
    }).expect(201);
    expect((await p.taps()).taps).toMatchObject([{ kind: null, corrected: true }]);
  });

  it('pages through a long day', async () => {
    const p = await makePlace();
    await prisma.event.createMany({
      data: Array.from({ length: 120 }, (_, i) => ({ gymId: p.main, type: 'ACCESS_DENY_UNKNOWN', cardUid: `C${i}`, createdAt: new Date(at('08:00').getTime() + i * 1000) })),
    });
    const pages = await Promise.all([1, 2, 3].map((page) => p.taps({ page })));
    expect(pages.map((x) => x.taps.length)).toEqual([50, 50, 20]);
    expect(new Set(pages.flatMap((x) => x.taps.map((t: any) => t.id))).size).toBe(120);
    expect(pages[2].summary.refused).toBe(120);
  });

  it('is for owners and managers, each with their own place and branches', async () => {
    const p = await makePlace();
    const other = await makePlace();
    const north = await prisma.branch.create({ data: { tenantId: p.id, name: 'North' } });
    await prisma.event.createMany({
      data: [p.main, north.id, other.main].map((gymId) => ({ gymId, type: 'ACCESS_DENY_UNKNOWN', cardUid: gymId, createdAt: at('08:00') })),
    });
    const get = (who: object, query: object = {}) => http().get('/api/v1/admin/taps').query({ date: DAY, ...query }).set(who);
    const seen = (res: request.Response) => res.body.taps.map((t: any) => t.branchId).sort();

    expect(seen(await get(p.owner).expect(200))).toEqual([p.main, north.id].sort());
    expect(seen(await get({ ...p.owner, 'x-tenant-id': other.id }).expect(200))).toEqual([p.main, north.id].sort());
    await get(p.owner, { branchId: other.main }).expect(403);

    const manager = await login(p.id, Role.MANAGER, [north.id]);
    expect(seen(await get(manager).expect(200))).toEqual([north.id]);
    await get(manager, { branchId: p.main }).expect(403);

    await get(await login(p.id, Role.STAFF, [p.main])).expect(403);
    await get(await login(p.id, Role.ACCOUNTANT)).expect(403);
    await http().get('/api/v1/admin/taps').query({ date: DAY }).expect(401);

    const boss = await login(null, Role.SUPER_ADMIN);
    await get(boss).expect(400);
    expect(seen(await get({ ...boss, 'x-tenant-id': other.id }).expect(200))).toEqual([other.main]);
  });

  it('refuses a day that does not exist', async () => {
    const p = await makePlace();
    for (const date of ['2026-02-30', 'today', '']) {
      await http().get('/api/v1/admin/taps').query({ date }).set(p.owner).expect(400);
    }
  });

  it('a home keeps one branch; other places can add more', async () => {
    const home = await makePlace('home');
    const add = (who: object, name: string) => http().post('/api/v1/branches').set(who).send({ name, address: 'Sample street' });
    expect((await add(home.owner, 'Second').expect(409)).body.message).toBe('A home has one branch');
    const old = await prisma.branch.create({ data: { tenantId: home.id, name: 'Old', isActive: false } });
    expect((await http().put(`/api/v1/branches/${old.id}/restore`).set(home.owner)).body.message).toBe('A home has one branch');
    expect(await prisma.branch.count({ where: { tenantId: home.id, isActive: true } })).toBe(1);
    const office = await makePlace('office');
    await add(office.owner, 'Second').expect(201);
  });
});
