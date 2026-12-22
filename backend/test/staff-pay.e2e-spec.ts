/**
 * Staff pay (add-on): who may see it, rates, locking, reopening, and the record that stays.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { localDateOf } from '../src/modules/access/hours-report';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { newBillingRecord } from '../src/modules/billing/billing-records';
import { addDays } from '../src/modules/pay/pay-periods';

type Method = 'get' | 'post' | 'put' | 'delete';
type RoleName = 'OWNER' | 'MANAGER' | 'STAFF' | 'ACCOUNTANT' | 'SUPER_ADMIN';

const today = localDateOf(new Date());
const ago = (days: number) => addDays(today, -days);
/** The period most tests use: long over, in the middle of nothing. */
const FROM = ago(20);
const TO = ago(11);
const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);

describe('Staff pay (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;

  const http = (token: string, method: Method, path: string, body?: object, picked?: string) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    if (picked) req.set('x-tenant-id', picked);
    return body ? req.send(body) : req;
  };

  async function login(role: RoleName, tenantId: string | null, branchId?: string, canManagePay = false) {
    const user = await prisma.user.create({
      data: {
        firstName: 'Test', lastName: role, email: `${randomUUID()}@example.test`, role, tenantId, emailVerified: true, canManagePay,
        ...(branchId && { gymUserBranches: { create: { branchId, tenantId, accessLevel: 'MANAGER_ACCESS', isPrimary: true } as any } }),
      },
    });
    return signLoginToken(user);
  }

  async function makePlace(placeType = 'gym', options: { staffPay?: boolean; schedule?: string } = {}) {
    const { staffPay = true, schedule = 'OWN_DATES' } = options;
    const tenant = await prisma.tenant.create({
      data: {
        name: 'Pay Test', slug: `pay-${randomUUID()}`, category: 'GYM', placeType,
        featureOverrides: { staffPay }, billing: { create: newBillingRecord(placeType) },
      },
    });
    const id = tenant.id;
    const branch = await prisma.branch.create({ data: { tenantId: id, name: 'Main', isMainBranch: true } });
    const owner = await login('OWNER', id);
    const pay = (method: Method, path = '', body?: object, token = owner) => http(token, method, `/admin/staff-pay${path}`, body, id);
    const person = async (firstName: string, isStaff = true) =>
      (
        await prisma.user.create({
          data: {
            firstName, lastName: 'Sample', role: 'CLIENT', tenantId: id,
            gymMemberProfile: { create: { tenantId: id, primaryBranchId: branch.id, isStaff } },
          },
        })
      ).id;
    /** tap('id', FROM, '09:00', '17:00') */
    const tap = (memberId: string, date: string, ...times: string[]) =>
      prisma.event.createMany({
        data: times.map((t) => ({ gymId: branch.id, type: 'ACCESS_ALLOW', memberId, createdAt: at(date, t) })),
      });
    const view = async (from = FROM, to = TO) => (await pay('get', `/period?from=${from}&to=${to}`).expect(200)).body;
    const lock = async (from = FROM, to = TO, fingerprint?: string, more: object = {}) =>
      pay('post', '/lock', { from, to, fingerprint: fingerprint ?? (await view(from, to)).fingerprint, ...more });
    const rate = (memberId: string, centavos: number, startsOn: string, unit = 'HOUR') =>
      pay('post', '/rates', { memberId, centavos, startsOn, unit });
    const fix = (memberId: string, date: string, item: object, token = owner) =>
      http(token, 'post', '/admin/hours/corrections', { memberId, date, reason: 'Test', items: [item] });
    const addTap = (memberId: string, date: string, when: Date) =>
      fix(memberId, date, { action: 'ADD', kind: 'TAP', branchId: branch.id, at: when.toISOString() });
    if (staffPay && schedule !== 'TWICE_A_MONTH') await pay('put', '/settings', { schedule }).expect(200);
    return { id, branchId: branch.id, owner, pay, person, tap, view, lock, rate, fix, addTap };
  }
  type Place = Awaited<ReturnType<typeof makePlace>>;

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

  /** Every route, with a body that is fine by itself. */
  const routes = (memberId: string, recordId: string, rateId: string): [Method, string, object?][] => [
    ['get', ''],
    ['put', '/settings', { schedule: 'MONTHLY' }],
    ['get', `/period?from=${FROM}&to=${TO}`],
    ['get', `/csv?kind=people&from=${FROM}&to=${TO}`],
    ['post', '/accept', { memberId, date: FROM, accepted: true }],
    ['post', '/lock', { from: FROM, to: TO, fingerprint: 'x' }],
    ['get', `/records/${recordId}`],
    ['post', `/records/${recordId}/reopen`, { reason: 'x' }],
    ['get', `/people/${memberId}/rates`],
    ['post', '/rates', { memberId, unit: 'HOUR', centavos: 100, startsOn: FROM }],
    ['delete', `/rates/${rateId}`],
  ];

  describe('who may use it', () => {
    it('a login the owner did not let in gets a 403 from every route, that does not sign them out', async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      // Staff never get in, also with the permission left in the database
      for (const [role, permission] of [['MANAGER', false], ['ACCOUNTANT', false], ['STAFF', false], ['STAFF', true]] as const) {
        const token = await login(role, p.id, p.branchId, permission);
        for (const [method, path, body] of routes(id, randomUUID(), randomUUID())) {
          const res = await p.pay(method, path, body, token);
          expect([path, res.status]).toEqual([path, 403]);
          expect(res.body.message).toContain('Access denied');
        }
      }
      expect(await prisma.payRate.count({ where: { tenantId: p.id } })).toBe(0);
    });

    it('a manager and an accountant the owner let in can do all of it, at their own place only', async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      await p.tap(id, FROM, '09:00', '17:00');
      for (const role of ['MANAGER', 'ACCOUNTANT'] as const) {
        const token = await login(role, p.id, undefined, true);
        await p.pay('post', '/rates', { memberId: id, unit: 'HOUR', centavos: 100_00, startsOn: FROM }, token).expect(201);
        const seen = (await p.pay('get', `/period?from=${FROM}&to=${TO}`, undefined, token).expect(200)).body;
        expect(seen.totals.grossCentavos).toBe(800_00);
        const done = (await p.pay('post', '/lock', { from: FROM, to: TO, fingerprint: seen.fingerprint }, token).expect(201)).body;
        expect(done.record.lockedBy).toBe(`Test ${role}`);
        await p.pay('post', `/records/${done.record.id}/reopen`, { reason: 'Again' }, token).expect(201);
        const other = await makePlace();
        await other.person('Secret');
        const text = (await other.pay('get', `/period?from=${FROM}&to=${TO}`, undefined, token)).text;
        expect(text).not.toContain('Secret');
      }
    });

    it("another place's owner reaches nothing of it, even when naming it", async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      await p.tap(id, FROM, '09:00', '17:00');
      const [rate] = (await p.rate(id, 100_00, FROM).expect(201)).body;
      const record = (await (await p.lock()).body).record;
      const other = await makePlace();
      const res: Record<string, number> = {};
      for (const [method, path, body] of routes(id, record.id, rate.id)) {
        // x-tenant-id names the first place
        const r = await p.pay(method, path, body, other.owner);
        res[`${method} ${path.split('?')[0].replace(/[0-9a-f-]{36}/, ':id')}`] = r.status;
        expect(JSON.stringify(r.body) + r.text).not.toContain('Ana');
      }
      expect(res).toEqual({
        'get ': 200, 'put /settings': 200, 'get /period': 200, 'get /csv': 200, // their own place, which is empty
        'post /accept': 409, 'post /lock': 409,
        'get /records/:id': 404, 'post /records/:id/reopen': 404,
        'get /people/:id/rates': 200, 'post /rates': 404, 'delete /rates/:id': 404,
      });
      expect((await other.pay('get', `/people/${id}/rates`)).body).toEqual([]);
      expect((await p.view()).record).toMatchObject({ status: 'APPROVED' });
      expect((await p.pay('get')).body.schedule).toBe('OWN_DATES');
      expect((await p.pay('get', `/people/${id}/rates`)).body).toHaveLength(1);
    });

    it('with the switch off every route is a 404, for owners and super admins', async () => {
      const p = await makePlace('gym', { staffPay: false });
      const id = await p.person('Ana');
      for (const token of [p.owner, admin])
        for (const [method, path, body] of routes(id, randomUUID(), randomUUID())) {
          const res = await p.pay(method, path, body, token);
          expect([path, res.status, res.body.message]).toEqual([path, 404, 'Staff pay is not on for this place']);
        }
    });

    it('a super admin works on the picked place, and needs to pick one', async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      await p.tap(id, FROM, '09:00', '17:00');
      await http(admin, 'get', '/admin/staff-pay').expect(400);
      const seen = (await p.pay('get', `/period?from=${FROM}&to=${TO}`, undefined, admin).expect(200)).body;
      expect(seen.people).toMatchObject([{ memberId: id, paidSeconds: 8 * 3600 }]);
      const done = await p.pay('post', '/lock', { from: FROM, to: TO, fingerprint: seen.fingerprint }, admin).expect(201);
      expect(done.body.record.lockedBy).toBe('Test SUPER_ADMIN');
    });

    it('viewing a place as its owner: looking works, changing needs full access', async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      const { token } = (await http(admin, 'post', '/admin/view-as', { tenantId: p.id }).expect(201)).body;
      await p.pay('get', '', undefined, token).expect(200);
      const res = await p.pay('post', '/rates', { memberId: id, unit: 'HOUR', centavos: 100, startsOn: FROM }, token);
      expect([res.status, res.body.code]).toEqual([403, 'VIEW_ONLY']);
    });

    it('a place whose plan ended can look and download, not change', async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      await prisma.tenantBilling.update({
        where: { tenantId: p.id },
        data: { complimentary: false, trialEndsOn: null, periodStart: at(ago(80), '08:00'), periodEnd: at(ago(50), '08:00') },
      });
      for (const [method, path, body] of routes(id, randomUUID(), randomUUID())) {
        const { status } = await p.pay(method, path, body);
        if (method === 'get') expect([path, [200, 404].includes(status)]).toEqual([path, true]);
        else expect([path, status]).toEqual([path, 402]);
      }
    });
  });

  describe('who is on it', () => {
    it('the staff at a gym, everyone at an office, nobody at a home', async () => {
      const names = async (p: Place) => {
        await p.tap(await p.person('Staff', true), FROM, '09:00', '17:00');
        await p.tap(await p.person('Other', false), FROM, '09:00', '17:00');
        return (await p.view()).people.map((x: any) => x.name.split(' ')[0]);
      };
      expect(await names(await makePlace('gym'))).toEqual(['Staff']);
      expect(await names(await makePlace('office'))).toEqual(['Other', 'Staff']);
      expect(await names(await makePlace('home'))).toEqual([]);
    });

    it('someone without taps or a rate is listed, and someone who left keeps their days', async () => {
      const p = await makePlace();
      await p.person('Idle');
      const left = await p.person('Left');
      await p.tap(left, FROM, '09:00', '12:00');
      await prisma.gymMemberProfile.update({ where: { userId: left }, data: { deletedAt: new Date() } });
      expect((await p.view()).people).toMatchObject([
        { name: 'Idle Sample', daysWorked: 0, paidSeconds: 0, grossCentavos: null },
        { name: 'Left Sample', daysWorked: 1, paidSeconds: 3 * 3600, grossCentavos: null, daysWithoutRate: 1 },
      ]);
    });
  });

  describe('rates', () => {
    it('a new rate counts from its day; a wrong one can be replaced or removed', async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      const second = addDays(FROM, 1);
      await p.tap(id, FROM, '09:00', '17:00');
      await p.tap(id, second, '09:00', '16:30');
      await p.rate(id, 80_00, ago(200)).expect(201);
      await p.rate(id, 1_00, second).expect(201);
      const rates = (await p.rate(id, 85_50, second).expect(201)).body;
      expect(rates.map((r: any) => r.centavos)).toEqual([85_50, 80_00]);
      const v = await p.view();
      expect(v.people[0]).toMatchObject({ daysWorked: 2, paidSeconds: 15.5 * 3600, grossCentavos: 640_00 + 641_25, daysWithoutRate: 0 });
      expect(v.people[0].rates).toHaveLength(2);
      expect(v.totals).toEqual({ daysWorked: 2, paidSeconds: 15.5 * 3600, grossCentavos: 1281_25, peopleWithoutRate: 0 });
      await p.pay('delete', `/rates/${rates[0].id}`).expect(200);
      expect((await p.view()).totals.grossCentavos).toBe(15.5 * 80_00);
      await p.rate(id, 500_00, FROM, 'DAY').expect(201);
      expect((await p.view()).totals.grossCentavos).toBe(1000_00);
    });

    it('refuses bad amounts, days and people', async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      const member = await p.person('Mia', false);
      for (const centavos of [0, -1, 1.5, 10_000_01, '100']) await p.rate(id, centavos as number, FROM).expect(400);
      await p.rate(id, 100_001_00, FROM, 'DAY').expect(400);
      await p.rate(id, 1, '2026-02-30').expect(400);
      await p.rate(member, 1, FROM).expect(404);
      await p.rate(randomUUID(), 1, FROM).expect(404);
    });

    it('amounts never reach the Hours page or a tablet', async () => {
      const p = await makePlace();
      const id = await p.person('Ana');
      await p.tap(id, FROM, '09:00', '17:00');
      await p.rate(id, 98_76, FROM).expect(201);
      const terminal = await app.get(TerminalsService, { strict: false }).createTerminal({ tenantId: p.id, branchId: p.branchId, name: 'Desk' });
      const pull = await request(app.getHttpServer()).get('/api/v1/sync/pull').set({
        'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
        'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
      }).expect(200);
      const hours = await http(p.owner, 'get', `/admin/hours?from=${FROM}&to=${TO}`).expect(200);
      expect(pull.text).toContain('Ana');
      for (const text of [pull.text, hours.text]) expect(text).not.toMatch(/9876|centavos|gross/i);
    });
  });

  describe('missing tap outs', () => {
    it('must be fixed or accepted one by one, and an acceptance ends when the day changes', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      const ben = await p.person('Ben');
      await p.tap(ana, FROM, '09:00', '12:00', '13:00');
      await p.tap(ben, FROM, '09:00');
      expect((await p.view()).problems).toEqual(['2 missing tap outs to fix or accept.']);
      await p.lock().then((r) => expect([r.status, r.body.message]).toEqual([409, '2 missing tap outs to fix or accept.']));

      await p.pay('post', '/accept', { memberId: ana, date: FROM, accepted: true }).expect(201);
      await p.addTap(ben, FROM, at(FROM, '18:00')).expect(201);
      let v = await p.view();
      expect(v.problems).toEqual([]);
      expect(v.people[0].days[0]).toMatchObject({ missingTapOut: true, paidSeconds: 3 * 3600, accepted: { by: 'Test OWNER' } });

      await p.pay('post', '/accept', { memberId: ana, date: FROM, accepted: false }).expect(201);
      expect((await p.view()).problems).toHaveLength(1);
      await p.pay('post', '/accept', { memberId: ana, date: FROM, accepted: true }).expect(201);
      await p.tap(ana, FROM, '15:00', '15:30'); // 3 h + 2 h, and in again
      v = await p.view();
      expect(v.people[0].days[0]).toMatchObject({ paidSeconds: 5 * 3600, accepted: null });
      expect(v.problems).toHaveLength(1);
      await p.pay('post', '/accept', { memberId: ben, date: FROM, accepted: true }).expect(409); // nothing missing
    });

    it('someone working now holds it up, and cannot be accepted', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      const since = new Date(Date.now() - 60_000);
      const date = localDateOf(since);
      await prisma.event.create({ data: { gymId: p.branchId, type: 'ACCESS_ALLOW', memberId: ana, createdAt: since } });
      const v = await p.view(date, date);
      expect(v.problems).toContain('Still in now: Ana Sample. Lock it after they tap out.');
      await p.pay('post', '/accept', { memberId: ana, date, accepted: true }).expect(409);
      expect((await p.lock(date, date)).status).toBe(409);
      expect((await p.view(today, addDays(today, 5))).problems).toContain('This period has not ended yet.');
    });
  });

  describe('lock', () => {
    async function lockedPlace() {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.tap(ana, FROM, '09:00', '17:00');
      await p.tap(ana, TO, '09:00', '17:00');
      await p.tap(ana, addDays(TO, 1), '09:00', '17:00');
      await p.rate(ana, 100_00, ago(100)).expect(201);
      const res = await p.lock();
      expect([res.status, res.body.record?.version, res.body.totals?.grossCentavos]).toEqual([201, 1, 1600_00]);
      return { p, ana, recordId: res.body.record.id as string };
    }

    it('the numbers stay as they were, whatever changes later', async () => {
      const { p, ana } = await lockedPlace();
      const before = await p.view();
      await p.rate(ana, 999_00, FROM).expect(201);
      await prisma.user.update({ where: { id: ana }, data: { firstName: 'Renamed' } });
      await prisma.gymMemberProfile.update({ where: { userId: ana }, data: { isStaff: false } });
      await p.pay('put', '/settings', { schedule: 'WEEKLY', firstDay: ago(3) }).expect(200);
      expect(await p.view()).toEqual(before);
      expect(before.people[0]).toMatchObject({ name: 'Ana Sample', grossCentavos: 1600_00 });
      expect(before.people[0].days[0].taps).toHaveLength(2);
    });

    it('its days are refused for corrections, the others are not', async () => {
      const { p, ana } = await lockedPlace();
      const refused = await p.addTap(ana, TO, at(TO, '18:00'));
      expect([refused.status, refused.body.message]).toEqual([
        409, `Hours on ${TO} are locked for pay. Reopen that period on the Staff pay page to change them.`,
      ]);
      const manager = await login('MANAGER', p.id, p.branchId);
      const { rows } = (await http(p.owner, 'get', `/admin/hours?from=${TO}&to=${TO}`)).body;
      await p.fix(ana, TO, { action: 'CANCEL', target: rows[0].taps[1].ref }, manager).expect(409);
      expect(await prisma.eventCorrection.count({ where: { tenantId: p.id } })).toBe(0);
      const next = addDays(TO, 1);
      await p.addTap(ana, next, at(next, '18:00')).expect(201);
      // Someone hired later is not in it.
      const late = await p.person('Late');
      await p.addTap(late, TO, at(TO, '10:00')).expect(201);
      expect((await p.view()).changedSince).toMatchObject([{ name: 'Late Sample', date: TO }]);
    });

    it('a change on the next day may not move the end of a locked night shift', async () => {
      const p = await makePlace();
      const guard = await p.person('Gus');
      const next = addDays(TO, 1);
      await p.tap(guard, TO, '22:00');
      await p.tap(guard, next, '06:00', '22:00');
      await p.tap(guard, addDays(TO, 2), '06:00');
      expect((await p.lock()).status).toBe(201);
      const { rows } = (await http(p.owner, 'get', `/admin/hours?from=${TO}&to=${next}`)).body;
      const [second, first] = rows;
      expect([first.date, first.paidSeconds, second.date]).toEqual([TO, 8 * 3600, next]);
      const res = await p.fix(guard, next, { action: 'CHANGE', target: first.taps[1].ref, at: at(next, '07:00').toISOString() });
      expect([res.status, res.body.message]).toEqual([409, expect.stringContaining(`Hours on ${TO} are locked`)]);
      expect(await prisma.eventCorrection.count({ where: { tenantId: p.id } })).toBe(0);
      await p.fix(guard, next, { action: 'CHANGE', target: second.taps[0].ref, at: at(next, '21:00').toISOString() }).expect(201);
      expect((await p.view()).changedSince).toEqual([]);
    });

    it('a late tap from a tablet is taken, and the page says so', async () => {
      const { p, ana } = await lockedPlace();
      const terminal = await app.get(TerminalsService, { strict: false }).createTerminal({ tenantId: p.id, branchId: p.branchId, name: 'Desk' });
      const taps = ['18:00', '19:00'].map((t) => {
        const id = randomUUID();
        const when = at(TO, t).getTime();
        return {
          id, type: 'TAP', entityId: id, createdAt: when, deviceCreatedAt: when,
          payload: { id, branchId: p.branchId, cardUid: 'SAMPLE1', memberId: ana, result: 'ALLOW', reason: 'OK', tappedAt: when },
        };
      });
      const res = await request(app.getHttpServer()).post('/api/v1/sync/push').set({
        'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
        'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
      }).send({ events: taps }).expect(200);
      expect(res.body).toMatchObject({ accepted: taps.map((t) => t.id), rejected: [] });
      const v = await p.view();
      expect(v.totals.paidSeconds).toBe(16 * 3600);
      expect(v.changedSince).toEqual([
        { memberId: ana, name: 'Ana Sample', date: TO, lockedSeconds: 8 * 3600, nowSeconds: 9 * 3600 },
      ]);
    });

    it('locks only what was seen, only once, and no day twice', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.tap(ana, FROM, '09:00', '17:00');
      const { fingerprint } = await p.view();
      await p.addTap(ana, addDays(FROM, 1), at(addDays(FROM, 1), '08:00')).expect(201);
      await p.addTap(ana, addDays(FROM, 1), at(addDays(FROM, 1), '09:00')).expect(201);
      const stale = await p.lock(FROM, TO, fingerprint);
      expect([stale.status, stale.body.message]).toEqual([409, expect.stringContaining('numbers changed')]);
      const fresh = (await p.view()).fingerprint;
      const many = await Promise.all([1, 2, 3, 4].map(() => p.lock(FROM, TO, fresh)));
      expect(many.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      expect(await prisma.payRecord.count({ where: { tenantId: p.id } })).toBe(1);
      expect((await p.view(TO, addDays(TO, 3))).problems).toEqual(['Some of these days are already in a locked period.']);
      expect((await p.lock(TO, addDays(TO, 3))).status).toBe(409);
      expect((await p.lock(addDays(TO, 1), addDays(TO, 3), undefined, { emptyIsFine: true })).status).toBe(201);
    });

    it('a period without any hours or pay asks first', async () => {
      const p = await makePlace();
      await p.person('Idle');
      expect(await p.view()).toMatchObject({ isEmpty: true, problems: [] });
      const res = await p.lock();
      expect([res.status, res.body.message]).toEqual([409, 'Nobody has any hours or pay in this period. Lock it anyway?']);
      expect((await p.lock(FROM, TO, undefined, { emptyIsFine: true })).status).toBe(201);
    });

    it('a correction at the same moment is either in it or refused', async () => {
      for (let i = 0; i < 8; i++) {
        const p = await makePlace();
        const ana = await p.person('Ana');
        await p.tap(ana, FROM, '09:00', '17:00');
        const { fingerprint } = await p.view();
        const two = { memberId: ana, date: FROM, reason: 'Race', items: ['18:00', '19:00'].map((t) => ({ action: 'ADD', kind: 'TAP', branchId: p.branchId, at: at(FROM, t).toISOString() })) };
        const [done, fixed] = await Promise.all([
          p.lock(FROM, TO, fingerprint),
          http(p.owner, 'post', '/admin/hours/corrections', two),
        ]);
        expect([[201, 409], [409, 201]]).toContainEqual([done.status, fixed.status]);
        if (done.status === 201) expect((await p.view()).changedSince).toEqual([]);
      }
    });

    it('reopening needs a reason, unlocks, and locking again adds a version', async () => {
      const { p, ana, recordId } = await lockedPlace();
      await p.pay('post', `/records/${recordId}/reopen`, { reason: '   ' }).expect(400);
      const open = (await p.pay('post', `/records/${recordId}/reopen`, { reason: ' Late taps ' }).expect(201)).body;
      expect(open.record).toBeNull();
      expect(open.versions).toMatchObject([{ version: 1, status: 'REOPENED', reopenedBy: 'Test OWNER', reopenReason: 'Late taps', reopenedAt: expect.any(String) }]);
      await p.pay('post', `/records/${recordId}/reopen`, { reason: 'Again' }).expect(409);
      expect((await p.pay('get')).body).toMatchObject({ suggested: { from: FROM, to: TO }, periods: [{ from: FROM, to: TO, status: 'REOPENED' }] });

      await p.fix(ana, TO, { action: 'ADD', kind: 'TAP', branchId: p.branchId, at: at(TO, '18:00').toISOString() }).expect(201);
      await p.pay('post', '/accept', { memberId: ana, date: TO, accepted: true }).expect(201);
      await p.rate(ana, 200_00, TO).expect(201);
      const again = await p.lock();
      expect(again.body).toMatchObject({ record: { version: 2, status: 'APPROVED' }, totals: { grossCentavos: 800_00 + 1600_00 } });
      expect(again.body.versions.map((v: any) => [v.version, v.status])).toEqual([[2, 'APPROVED'], [1, 'REOPENED']]);
      const old = (await p.pay('get', `/records/${recordId}`).expect(200)).body;
      expect(old).toMatchObject({ record: { version: 1, reopenReason: 'Late taps' }, totals: { grossCentavos: 1600_00 } });
      expect(old.people[0].days[1].taps).toHaveLength(2);
      const csv = await p.pay('get', `/csv?kind=people&from=${FROM}&to=${TO}&recordId=${recordId}`).expect(200);
      expect(csv.text).toContain('1600.00,0,"Reopened, version 1"');
    });

    it('the record stays when the account is deleted for good, and so does the place', async () => {
      const { p, ana } = await lockedPlace();
      const before = await p.view();
      // The website's own delete only takes someone off the list; deleting for good is refused.
      const refused = await http(p.owner, 'delete', `/gym/users/${ana}`, undefined, p.id).expect(400);
      expect(refused.body.message).toContain('work hours on record');
      await prisma.user.delete({ where: { id: ana } });
      expect(await prisma.user.findUnique({ where: { id: ana } })).toBeNull();
      expect(await p.view()).toEqual(before);
      expect((await p.pay('get', `/csv?kind=days&from=${FROM}&to=${TO}`)).text).toContain('Ana Sample');
      await expect(prisma.tenant.delete({ where: { id: p.id } })).rejects.toThrow();
      expect(await prisma.payRecordLine.count({ where: { memberId: ana } })).toBe(1);
    });

    it('with the add-on switched off again nothing is locked, and the record is kept', async () => {
      const { p, ana } = await lockedPlace();
      await prisma.tenant.update({ where: { id: p.id }, data: { featureOverrides: { staffPay: false } } });
      await p.addTap(ana, TO, at(TO, '18:00')).expect(201);
      await prisma.tenant.update({ where: { id: p.id }, data: { featureOverrides: { staffPay: true } } });
      expect((await p.view())).toMatchObject({ totals: { grossCentavos: 1600_00 }, changedSince: [{ date: TO }] });
    });
  });

  describe('pay periods', () => {
    it('twice a month to begin with, and only its own periods can be locked', async () => {
      const p = await makePlace('gym', { schedule: 'TWICE_A_MONTH' });
      await p.person('Ana');
      const o = (await p.pay('get').expect(200)).body;
      expect(o).toMatchObject({ schedule: 'TWICE_A_MONTH', firstDay: null, price: { centavosPerMonth: 299_00, free: true } });
      expect(o.periods).toHaveLength(13);
      expect(o.suggested).toEqual({ from: o.periods[1].from, to: o.periods[1].to });
      expect(['01', '16']).toContain(o.suggested.from.slice(8));
      const { from, to } = o.suggested;
      expect((await p.view(addDays(from, 1), to)).problems).toEqual(['These dates are not one of your pay periods.']);
      expect((await p.lock(addDays(from, 1), to)).status).toBe(409);
      expect((await p.lock(from, to, undefined, { emptyIsFine: true })).status).toBe(201);
      const after = (await p.pay('get')).body;
      expect(after.suggested).toEqual({ from: o.periods[0].from, to: o.periods[0].to });
      expect(after.periods[1].status).toBe('APPROVED');
    });

    it('another setting leaves locked periods alone, and offers the days they do not cover', async () => {
      const p = await makePlace('gym', { schedule: 'TWICE_A_MONTH' });
      await p.person('Ana');
      const { from, to } = (await p.pay('get')).body.suggested;
      expect((await p.lock(from, to, undefined, { emptyIsFine: true })).status).toBe(201);
      await p.pay('put', '/settings', { schedule: 'WEEKLY' }).expect(400);
      const firstDay = addDays(to, -2);
      const o = (await p.pay('put', '/settings', { schedule: 'WEEKLY', firstDay }).expect(200)).body;
      expect(o.periods).toContainEqual({ from, to, status: 'APPROVED' });
      // The week that began 2 days before the locked period ended starts after it.
      expect(o.periods).toContainEqual({ from: addDays(to, 1), to: addDays(to, 4), status: 'OPEN' });
      const all = [...o.periods].reverse();
      for (let i = 1; i < all.length; i++) expect(all[i].from).toBe(addDays(all[i - 1].to, 1));
      expect((await p.view(addDays(to, 1), addDays(to, 4))).problems.filter((x: string) => !/ended/.test(x))).toEqual([]);
    });

    it('refuses dates that are wrong, reversed or too long', async () => {
      const p = await makePlace();
      for (const q of [`from=${TO}&to=${FROM}`, `from=${ago(90)}&to=${TO}`, 'from=2026-02-30&to=2026-03-01', 'from=x&to=y', ''])
        await p.pay('get', `/period?${q}`).expect(400);
    });
  });

  it('CSV: names cannot be formulas', async () => {
    const p = await makePlace();
    const id = await p.person('=1+1');
    await p.tap(id, FROM, '09:00', '17:00');
    const res = await p.pay('get', `/csv?kind=people&from=${FROM}&to=${TO}`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = res.text.replace('\uFEFF', '').trim().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe('Prepared from tapped hours. Please check before paying.');
    expect(lines[1]).toBe(`'=1+1 Sample,,${FROM},${TO},1,8.00,,,1,Not locked`);
    const days = await p.pay('get', `/csv?kind=days&from=${FROM}&to=${TO}`).expect(200);
    expect(days.text).toContain(`'=1+1 Sample,,${FROM},9:00 AM,5:00 PM,8.00,,no,Not locked`);
  });
});
