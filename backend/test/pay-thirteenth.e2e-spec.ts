/**
 * 13th month in Staff pay: over a partly locked year, with earlier pay typed, paid in parts, reopened; and who may.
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
import { addDays, manilaDay, toDbDate } from '../src/modules/billing/billing-rules';
import { newBillingRecord } from '../src/modules/billing/billing-records';

type Method = 'get' | 'post' | 'put';
const at = (date: string, time = '00:00') => new Date(`${date}T${time}:00+08:00`);
const OCT1 = { from: '2026-10-01', to: '2026-10-15' };
const OCT2 = { from: '2026-10-16', to: '2026-10-31' };
const NOV1 = { from: '2026-11-01', to: '2026-11-15' };

describe('13th month in Staff pay (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;

  const http = (token: string, method: Method, path: string, body?: object, picked?: string) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    if (picked) req.set('x-tenant-id', picked);
    return body ? req.send(body) : req;
  };
  const login = async (role: any, tenantId: string | null, canManagePay = false) =>
    signLoginToken(
      await prisma.user.create({
        data: { firstName: 'Test', lastName: role, email: `${randomUUID()}@example.test`, role, tenantId, emailVerified: true, canManagePay },
      }),
    );

  /** Salaries: 24,000.00 is 12,000.00 a period, and 1,000.00 of 13th month. Nobody needs taps for that. */
  async function makePlace({ isOn = true, billing = {} }: { isOn?: boolean; billing?: object } = {}) {
    const { id } = await prisma.tenant.create({
      data: {
        name: 'Year Test', slug: `year-${randomUUID()}`, category: 'GYM', placeType: 'office', featureOverrides: { staffPay: true },
        billing: { create: { ...newBillingRecord('office'), ...billing } },
        branches: { create: { name: 'Main', isMainBranch: true } },
      },
    });
    const branch = await prisma.branch.findFirstOrThrow({ where: { tenantId: id } });
    const owner = await login('OWNER', id);
    const pay = (method: Method, path = '', body?: object, token = owner) => http(token, method, `/admin/staff-pay${path}`, body, id);
    const person = async (firstName: string, startsOn: string | null, { centavos = 24_000_00, unit = 'MONTH', ...more }: any = {}) => {
      const { id: memberId } = await prisma.user.create({
        data: {
          firstName, lastName: 'Sample', role: 'CLIENT', tenantId: id,
          gymMemberProfile: { create: { tenantId: id, primaryBranchId: branch.id, joinedDate: startsOn && at(startsOn), flexibleHours: unit === 'MONTH', ...more } },
        },
      });
      await prisma.payRate.create({ data: { tenantId: id, memberId, unit, centavos, startsOn: '2020-01-01', createdById: 'x' } });
      return memberId;
    };
    const lock = async (period: typeof OCT1) => {
      const { fingerprint } = (await pay('get', `/period?from=${period.from}&to=${period.to}`).expect(200)).body;
      return (await pay('post', '/lock', { ...period, fingerprint }).expect(201)).body.record.id as string;
    };
    const reopen = (recordId: string) => pay('post', `/records/${recordId}/reopen`, { reason: 'x' }).expect(201);
    const view = async (year = 2026) => (await pay('get', `/thirteenth?year=${year}`).expect(200)).body;
    const of = async (memberId: string, year = 2026) => (await view(year)).people.find((p: any) => p.memberId === memberId);
    /** Basic, 13th month, paid, to pay now, in pesos. */
    const short = async (memberId: string, year = 2026) => {
      const p = await of(memberId, year);
      return [p.basicCentavos, p.thirteenthCentavos, p.paidCentavos, p.now.centavos].map((c) => (c === null ? null : c / 100));
    };
    const earlier = (memberId: string, centavos: number | null) => pay('put', '/thirteenth/earlier', { year: 2026, memberId, centavos });
    const type = (memberId: string, centavos: number | null) => pay('put', '/thirteenth/amounts', { year: 2026, memberId, centavos });
    const lockPayment = async (paidOn = '2026-11-20', fingerprint?: string) =>
      pay('post', '/thirteenth/lock', { year: 2026, paidOn, fingerprint: fingerprint ?? (await view()).fingerprint });
    if (isOn) await pay('put', '/thirteenth/switch', { isOn: true }).expect(200, { isOn: true });
    return { id, branchId: branch.id, owner, pay, person, lock, reopen, view, of, short, earlier, type, lockPayment };
  }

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

  it('only locked periods count, the rest is an estimate apart; pay from before Tap1k is asked, never skipped', async () => {
    const p = await makePlace();
    const old = await p.person('Old', '2024-03-01');
    const fresh = await p.person('New', '2026-10-16');
    const none = await p.view();
    expect(none.notices[0]).toContain('No pay period is locked yet');
    expect(none.people.map((x: any) => x.now.centavos)).toEqual([0, 0]);

    await p.lock(OCT1);
    await p.lock(OCT2);
    // Started with the second period: 12,000 / 12
    expect(await p.short(fresh)).toEqual([12_000, 1_000, 0, 1_000]);
    // Here since 2024: nine months are missing, so there is no amount and not one that is too low
    expect(await p.short(old)).toEqual([24_000, null, 0, null]);
    expect((await p.of(old)).missing).toBe('Basic pay from Jan 1 to Sep 30 is not known. Type what was earned before Oct 1.');
    expect((await p.of(old)).earlier).toMatchObject({ before: '2026-10-01', centavos: null });
    expect((await p.of(fresh)).earlier).toBeNull();
    expect((await p.earlier(fresh, 1_00)).status).toBe(409);

    await p.earlier(old, 216_000_00).expect(200);
    expect(await p.short(old)).toEqual([240_000, 20_000, 0, 20_000]);
    // November isn't locked: only in the estimate
    const line = await p.of(old);
    expect(line.notLockedCentavos).toBeGreaterThanOrEqual(24_000_00);
    expect(line.estimateCentavos).toBe(Math.round((240_000_00 + line.notLockedCentavos) / 12));
    expect((await p.view()).notices.join()).toContain('Not locked yet, so not in the amounts: Nov 1 to 15');

    // A period before the first one is locked after all: what was typed would count it twice
    await p.lock({ from: '2026-09-16', to: '2026-09-30' });
    expect(await p.of(old)).toMatchObject({
      thirteenthCentavos: null, earlier: { before: '2026-09-16', centavos: null, old: { centavos: 216_000_00, before: '2026-10-01' } },
    });
    await p.earlier(old, 204_000_00).expect(200);
    expect(await p.short(old)).toEqual([240_000, 20_000, 0, 20_000]);
    await p.earlier(old, null).expect(200);
    expect((await p.short(old))[1]).toBeNull();
  });

  it('paid in parts: a locked payment counts as paid and never changes; reopened, it no longer does', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2026-10-01');
    const ben = await p.person('Ben', '2026-10-01', { centavos: 12_000_00 });
    await p.lock(OCT1);
    const oct2 = await p.lock(OCT2);
    expect([await p.short(ana), await p.short(ben)]).toEqual([[24_000, 2_000, 0, 2_000], [12_000, 1_000, 0, 1_000]]);
    await p.type(ana, 750_50).expect(200);
    await p.type(ben, 0).expect(200);
    expect((await p.view()).totals).toEqual({ basicCentavos: 36_000_00, thirteenthCentavos: 3_000_00, paidCentavos: 0, nowCentavos: 750_50, missing: 0 });

    const { fingerprint } = await p.view();
    await p.type(ana, 800_00).expect(200);
    expect((await p.lockPayment('2026-11-20', fingerprint)).status).toBe(409); // not what was on the page
    expect((await p.lockPayment('2025-12-20')).status).toBe(400);
    const first = (await p.lockPayment()).body;
    expect(first).toMatchObject({ number: 1, status: 'APPROVED', paidOn: '2026-11-20', people: 1, totalCentavos: 800_00, lockedBy: 'Test OWNER' });
    expect(first.lines.map((l: any) => [l.memberId, l.now.centavos])).toEqual([[ana, 800_00]]);
    // The next payment starts with what is left, without the typed amounts
    expect([await p.short(ana), await p.short(ben)]).toEqual([[24_000, 2_000, 800, 1_200], [12_000, 1_000, 0, 1_000]]);

    const nov1 = await p.lock(NOV1);
    expect(await p.short(ana)).toEqual([36_000, 3_000, 800, 2_200]);
    const second = (await p.lockPayment('2026-12-18')).body;
    expect(second).toMatchObject({ number: 2, people: 2, totalCentavos: 2_200_00 + 1_500_00 });
    expect([await p.short(ana), await p.short(ben)]).toEqual([[36_000, 3_000, 3_000, 0], [18_000, 1_500, 1_500, 0]]);
    expect((await p.lockPayment()).body.message).toBe('Nobody has an amount to pay');

    // The last pay period is reopened: more was paid than earned so far. Nothing below zero is ever to pay
    await p.reopen(nov1);
    expect(await p.short(ana)).toEqual([24_000, 2_000, 3_000, 0]);
    expect((await p.of(ana)).leftCentavos).toBe(-1_000_00);
    expect((await p.view()).notices.join()).toContain('Nov 1 to 15 is reopened');
    await p.lock(NOV1);
    // One in between: no amount that is too low
    await p.reopen(oct2);
    expect(await p.short(ana)).toEqual([24_000, null, 3_000, null]);
    expect((await p.of(ana)).missing).toBe('Basic pay from Oct 16 to 31 is not known.');
    await p.lock(OCT2);
    const again = async () => (await p.pay('get', `/thirteenth/payments/${first.id}`).expect(200)).body;
    expect(await again()).toEqual(first);

    const reopened = (await p.pay('post', `/thirteenth/payments/${first.id}/reopen`, { reason: 'Wrong' }).expect(201)).body;
    expect(reopened.payments.map((x: any) => [x.number, x.status])).toEqual([[2, 'APPROVED'], [1, 'REOPENED']]);
    // Its typed amount is back, to change or keep
    expect(await p.short(ana)).toEqual([36_000, 3_000, 2_200, 800]);
    expect((await p.of(ana)).now.typed.by).toBe('Test OWNER');
    expect((await p.pay('post', `/thirteenth/payments/${first.id}/reopen`, { reason: 'Wrong' })).status).toBe(409);
    expect(await again()).toMatchObject({ status: 'REOPENED', reopenReason: 'Wrong', lines: first.lines });
  });

  it('someone who left is in it; someone whose start date or rate is not known is asked about', async () => {
    const p = await makePlace();
    const left = await p.person('Left', '2026-10-01', { endedOn: '2026-10-31' });
    const unknown = await p.person('Unknown', null);
    const noRate = await p.person('No rate', '2026-10-01', { unit: 'DAY', centavos: 600_00 });
    await prisma.payRate.updateMany({ where: { memberId: noRate }, data: { startsOn: '2026-10-08' } });
    for (const day of ['05', '12'])
      for (const time of ['08:00', '17:00'])
        await prisma.event.create({ data: { gymId: p.branchId, type: 'ACCESS_ALLOW', memberId: noRate, createdAt: at(`2026-10-${day}`, time) } });
    await p.lock(OCT1);
    await p.lock(OCT2);
    await p.lock(NOV1);
    expect(await p.short(left)).toEqual([24_000, 2_000, 0, 2_000]);
    expect((await p.of(unknown)).missing).toContain('or 0 if they started later');
    expect(await p.of(noRate)).toMatchObject({ thirteenthCentavos: null, now: { centavos: null }, missing: expect.stringContaining('Basic pay of Oct 1 to 15 is not known') });
    // Typed for the payment, it can be paid
    await p.type(noRate, 50_00).expect(200);
    const payment = (await p.lockPayment()).body;
    expect(payment.lines.map((l: any) => [l.name, l.now.centavos])).toEqual([['Left Sample', 2_000_00], ['No rate Sample', 50_00]]);
  });

  it('goes by the day it was earned: a period over New Year is cut there, to the centavo', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2025-12-01', { centavos: 31_000_01 });
    // By the day, with a day of work on both sides
    const ben = await p.person('Ben', '2025-12-01', { unit: 'DAY', centavos: 600_00 });
    for (const day of ['2025-12-30', '2026-01-02', '2026-01-03'])
      for (const time of ['08:00', '17:00']) await prisma.event.create({ data: { gymId: p.branchId, type: 'ACCESS_ALLOW', memberId: ben, createdAt: at(day, time) } });
    await p.pay('put', '/settings', { schedule: 'WEEKLY', firstDay: '2025-12-29' }).expect(200);
    await p.lock({ from: '2025-12-29', to: '2026-01-04' });
    // 3 of the 31 days of December, 4 of January
    expect((await p.of(ana, 2025)).earned).toEqual([{ from: '2025-12-29', to: '2025-12-31', basicCentavos: 3_000_00 }]);
    expect((await p.of(ana, 2026)).earned).toEqual([{ from: '2026-01-01', to: '2026-01-04', basicCentavos: 4_000_00 }]);
    expect((await p.of(ben, 2025)).earned[0].basicCentavos).toBe(600_00);
    expect(await p.short(ben, 2026)).toEqual([1_200, 100, 0, 100]);
  });

  it('counts an addition as basic pay only when the place says so', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2026-10-01');
    const rule = { kind: 'FIXED', employeeCentavos: 1_200_00, employerCentavos: 0 };
    const list = (await p.pay('post', '/benefits', { name: 'Cola', direction: 'ADD', takes: 'EVERY', startsIn: '2026-01', rule }).expect(201)).body;
    await p.lock(OCT1);
    await p.lock(OCT2);
    expect((await p.short(ana))[1]).toBe(2_000);
    await p.pay('put', `/benefits/${list.find((b: any) => b.name === 'Cola').id}`, { partOfBasic: true }).expect(200);
    expect((await p.short(ana))[1]).toBe(2_200);
  });

  it('CSV and Excel, of the year and of one payment', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2025-01-01');
    await p.lock(OCT1);
    await p.earlier(ana, 216_000_00).expect(200);
    await p.type(ana, 9_000_00).expect(200);
    const { id } = (await p.lockPayment()).body;
    const csv = async (more = '') => (await p.pay('get', `/thirteenth/csv?year=2026${more}`).expect(200)).text.replace('\uFEFF', '').split('\r\n');
    const row = (rows: string[]) => rows.find((r) => r.startsWith('Ana'));
    expect(row(await csv())).toContain('2026,2025-01-01,,216000.00,12000.00,228000.00,19000.00,9000.00,10000.00,0.00,');
    expect(row(await csv(`&paymentId=${id}`))).toContain('2026,2025-01-01,,216000.00,12000.00,228000.00,19000.00,0.00,9000.00,10000.00,Test OWNER,');
    expect(row(await csv(`&paymentId=${id}`))).toContain('2026-11-20,"Locked, payment 1"');
    const xlsx = await p.pay('get', `/thirteenth/xlsx?year=2026&paymentId=${id}`).buffer(true).parse((res, done) => {
      let text = '';
      res.on('data', (c) => (text += c.toString('latin1'))).on('end', () => done(null, text));
    }).expect(200);
    for (const text of ['13th month', 'Basic pay per period', '<v>216000.00</v>']) expect(xlsx.body).toContain(text);
  });

  it('for whoever may use Staff pay at this place; a super admin only looks', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2026-10-01');
    await p.lock(OCT1);
    const payment = (await p.lockPayment()).body;
    const amount = { year: 2026, memberId: ana, centavos: 1_00 };
    const looks: [Method, string, object?][] = [
      ['get', '/thirteenth?year=2026'], ['get', `/thirteenth/payments/${payment.id}`], ['get', '/thirteenth/csv?year=2026'],
      ['get', `/thirteenth/csv?year=2026&paymentId=${payment.id}`], ['get', '/thirteenth/xlsx?year=2026'],
    ];
    const changes: [Method, string, object?][] = [
      ['put', '/thirteenth/switch', { isOn: true }], ['put', '/thirteenth/earlier', { ...amount, centavos: null }], ['put', '/thirteenth/amounts', amount],
      ['post', '/thirteenth/lock', { year: 2026, paidOn: '2026-12-01', fingerprint: 'x' }], ['post', `/thirteenth/payments/${payment.id}/reopen`, { reason: 'x' }],
    ];
    for (const role of ['MANAGER', 'ACCOUNTANT', 'STAFF', 'CLIENT'] as const) {
      const token = await login(role, p.id);
      for (const [method, path, body] of [...looks, ...changes])
        expect([role, path, (await p.pay(method, path, body, token)).status]).toEqual([role, path, 403]);
    }
    const viewAs = (await http(admin, 'post', '/admin/view-as', { tenantId: p.id }).expect(201)).body.token;
    for (const token of [admin, viewAs]) {
      for (const [method, path] of looks) await p.pay(method, path, undefined, token).expect(200);
      for (const [method, path, body] of changes) expect([path, (await p.pay(method, path, body, token)).status]).toEqual([path, 403]);
    }
    await http(viewAs, 'post', '/admin/view-as/full-access', { reason: 'Helping the owner' }).expect(200);
    await p.pay('put', '/thirteenth/amounts', amount, viewAs).expect(200);

    // Another place's owner, naming this one: only their own place, where there is nothing of it
    const other = await makePlace();
    expect((await p.pay('get', '/thirteenth?year=2026', undefined, other.owner).expect(200)).body.people).toEqual([]);
    for (const path of [`/thirteenth/payments/${payment.id}`, `/thirteenth/csv?year=2026&paymentId=${payment.id}`])
      expect((await p.pay('get', path, undefined, other.owner)).status).toBe(404);
    expect((await p.pay('post', `/thirteenth/payments/${payment.id}/reopen`, { reason: 'x' }, other.owner)).status).toBe(404);
    expect((await p.pay('put', '/thirteenth/amounts', amount, other.owner)).status).toBe(404);

    // A device
    const terminal = await app.get(TerminalsService).createTerminal({ tenantId: p.id, branchId: p.branchId, name: 'Front' });
    await request(app.getHttpServer()).get('/api/v1/admin/staff-pay/thirteenth?year=2026').set({
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'), 'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    }).expect(401);

    // With the permission, all of it
    const manager = await login('MANAGER', p.id, true);
    for (const [method, path] of looks) await p.pay(method, path, undefined, manager).expect(200);
    await p.pay('post', `/thirteenth/payments/${payment.id}/reopen`, { reason: 'x' }, manager).expect(201);

    // Switched off: nothing opens, and all of it is still there when it is on again
    await p.pay('put', '/thirteenth/switch', { isOn: false }).expect(200);
    for (const [method, path, body] of [...looks, ...changes.slice(1)]) expect([path, (await p.pay(method, path, body)).status]).toEqual([path, 404]);
    await p.pay('put', '/thirteenth/switch', { isOn: true }).expect(200);
    expect((await p.view()).payments).toHaveLength(1);
  });

  it('a place whose plan ended can look, not change', async () => {
    const today = manilaDay(new Date());
    const p = await makePlace({ isOn: false, billing: { trialEndsOn: null, periodStart: toDbDate(addDays(today, -60)), periodEnd: toDbDate(addDays(today, -30)) } });
    await prisma.paySettings.create({ data: { tenantId: p.id, thirteenthMonth: true } });
    const memberId = await p.person('Ana', '2026-10-01');
    await p.view();
    for (const [method, path, body] of [
      ['put', '/thirteenth/switch', { isOn: false }], ['put', '/thirteenth/earlier', { year: 2026, memberId, centavos: 1 }], ['put', '/thirteenth/amounts', { year: 2026, memberId, centavos: 1 }],
      ['post', '/thirteenth/lock', { year: 2026, paidOn: '2026-12-01', fingerprint: 'x' }], ['post', '/thirteenth/payments/x/reopen', { reason: 'x' }],
    ] as [Method, string, object][]) {
      const res = await p.pay(method, path, body);
      expect([path, res.status >= 400, res.body.message]).toEqual([path, true, expect.stringMatching(/plan/i)]);
    }
  });
});
