/**
 * Staff who tap for their hours at a place whose people are customers. Runs against a real Postgres:
 * set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { localDateOf, localDayStart } from '../src/modules/access/hours-report';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { countBillablePeople } from '../src/modules/billing/billable-people';
import { newBillingRecord } from '../src/modules/billing/billing-records';
import { memberStandings } from '../src/modules/gym/passes/member-standing';

const HOUR = 60 * 60 * 1000;

describe('Staff hours (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  async function makePlace(placeType = 'gym') {
    const tenant = await prisma.tenant.create({
      data: { name: 'Staff Test', slug: `st-${randomUUID()}`, category: 'GYM', placeType, billing: { create: newBillingRecord(placeType) } },
    });
    const branch = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Main', isMainBranch: true } });
    const email = `owner-${randomUUID()}@example.test`;
    await prisma.user.create({
      data: { firstName: 'Test', lastName: 'Owner', email, role: Role.OWNER, tenantId: tenant.id, emailVerified: true, password: await bcrypt.hash('Sample-pass-1', 4) },
    });
    const { token } = (await http().post('/api/v1/auth/login').send({ email, password: 'Sample-pass-1' }).expect(201)).body.data;
    const web = { authorization: `Bearer ${token}`, 'x-tenant-id': tenant.id };
    const terminal = await app.get(TerminalsService, { strict: false }).createTerminal({ tenantId: tenant.id, branchId: branch.id, name: 'Desk' });
    const tablet = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    };
    const add = (body: object) => http().post('/api/v1/gym/members').set(web).send({ lastName: 'Sample', branchId: branch.id, ...body });
    const event = (type: string, payload: Record<string, unknown>) => ({
      id: randomUUID(), type, entityId: String(payload.id), createdAt: Date.now(), deviceCreatedAt: Date.now(), payload,
    });
    const push = async (...events: object[]) => (await http().post('/api/v1/sync/push').set(tablet).send({ events }).expect(200)).body;
    const tap = (memberId: string, at: Date) =>
      event('TAP', { id: randomUUID(), branchId: branch.id, cardUid: 'SAMPLE1', memberId, result: 'ALLOW', reason: 'OK', tappedAt: at.getTime() });
    const hours = async (from: string, to = from) => (await http().get('/api/v1/admin/hours').query({ from, to }).set(web).expect(200)).body;
    const pull = async () => (await http().get('/api/v1/sync/pull').set(tablet).expect(200)).body;
    return { id: tenant.id, branchId: branch.id, web, add, event, push, tap, hours, pull };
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

  it('staff are added without days or payment, reach the tablet marked, and are free: neither people nor members', async () => {
    const p = await makePlace();
    await p.add({ firstName: 'Member' }).expect(400); // members still pay
    const member = (await p.add({ firstName: 'Mia', days: 30, paymentAmount: 500 }).expect(201)).body.userId;
    const coach = (await p.add({ firstName: 'Cole', isStaff: true }).expect(201)).body.userId;
    const { members } = (await p.pull()).changes;
    expect(members.find((m: any) => m.id === coach)).toMatchObject({ isStaff: true });
    expect(members.find((m: any) => m.id === member)).toMatchObject({ isStaff: false });
    expect(await countBillablePeople(prisma, p.id)).toBe(1);
    expect((await memberStandings(prisma, p.id)).map((m) => m.memberId)).toEqual([member]);
    const branches = (await http().get('/api/v1/branches').set(p.web).expect(200)).body;
    expect(branches[0]._count.activeMembers).toBe(1);
  });

  it('a full place can still add and bring back staff, but not a member', async () => {
    const p = await makePlace();
    const { blockSize } = await prisma.tenantBilling.findUniqueOrThrow({ where: { tenantId: p.id } });
    await prisma.tenantBilling.update({ where: { tenantId: p.id }, data: { blockSize: 1 } });
    expect(blockSize).toBeGreaterThan(1);
    const blocks = (await prisma.tenantBilling.findUniqueOrThrow({ where: { tenantId: p.id } })).blocks;
    for (let i = 0; i < blocks; i++) await p.add({ firstName: `M${i}`, days: 30, paymentAmount: 1 }).expect(201);
    await p.add({ firstName: 'Extra', days: 30, paymentAmount: 1 }).expect(409);
    const guard = (await p.add({ firstName: 'Gus', isStaff: true }).expect(201)).body.userId;
    await prisma.gymMemberProfile.update({ where: { userId: guard }, data: { deletedAt: new Date() } });
    await http().post(`/api/v1/gym/members/${guard}/restore`).set(p.web).send({ reason: 'OTHER' }).expect(201);
  });

  it('staff are never sold a pass, on the web or on a tablet', async () => {
    const p = await makePlace();
    const coach = (await p.add({ firstName: 'Cole', isStaff: true }).expect(201)).body.userId;
    const plan = await prisma.gymMembershipPlan.create({ data: { tenantId: p.id, name: 'Month', price: 500, duration: 30, type: 'MONTHLY' } });
    const sold = await http().post(`/api/v1/gym/subscriptions/${coach}/renew`).set(p.web).send({ gymMembershipPlanId: plan.id, paymentMethod: 'cash' });
    expect(sold.body.message).toBe("Staff don't need a pass");
    const res = await p.push(p.event('PAYMENT_RECORDED', {
      id: randomUUID(), tenantId: p.id, memberId: coach, branchId: p.branchId, kind: 'RENEWAL', durationDays: 30, amountCents: 1, paidAt: Date.now(),
    }));
    expect(res.rejected).toMatchObject([{ message: expect.stringContaining("don't need a pass") }]);
    expect(await prisma.gymMemberSubscription.count({ where: { memberId: coach } })).toBe(0);
  });

  it('a tablet can add staff; a place without the switch refuses them on the web', async () => {
    const p = await makePlace();
    const id = randomUUID();
    const res = await p.push(p.event('MEMBER_UPSERTED', {
      id, tenantId: p.id, homeBranchId: p.branchId, name: 'Gina Guard', phone: null, accessScope: 'HOME', allowedBranchIds: [], disabled: false, createdAt: Date.now(), updatedAt: Date.now(), isStaff: true,
    }));
    expect(res.accepted).toHaveLength(1);
    expect(await prisma.gymMemberProfile.findUnique({ where: { userId: id } })).toMatchObject({ isStaff: true });
    const office = await makePlace('office');
    await office.add({ firstName: 'X', isStaff: true }).expect(400);
  });

  it('a night shift is one day of hours for staff and at an office, two half days for a gym member', async () => {
    const start = new Date(`${localDateOf(new Date(Date.now() - 72 * HOUR))}T22:00:00+08:00`);
    const end = new Date(start.getTime() + 8 * HOUR);
    const [d1, d2] = [localDateOf(start), localDateOf(end)];
    const p = await makePlace();
    const guard = (await p.add({ firstName: 'Gus', isStaff: true }).expect(201)).body.userId;
    const mia = (await p.add({ firstName: 'Mia', days: 30, paymentAmount: 500 }).expect(201)).body.userId;
    await p.push(p.tap(guard, start), p.tap(guard, end), p.tap(mia, start), p.tap(mia, end));
    const { rows } = await p.hours(d1, d2);
    expect(rows.map((r: any) => [r.memberId, r.date, r.totalSeconds / 3600, r.missingTapOut, r.isStaff])).toEqual(
      expect.arrayContaining([[guard, d1, 8, false, true], [mia, d1, 0, true, false], [mia, d2, 0, true, false]]),
    );
    expect(rows).toHaveLength(3);
    // One day asked at a time gives the same answer.
    expect((await p.hours(d1)).rows.find((r: any) => r.memberId === guard)).toMatchObject({ totalSeconds: 8 * 3600 });
    expect((await p.hours(d2)).rows.some((r: any) => r.memberId === guard)).toBe(false);

    const office = await makePlace('office');
    const emp = (await office.add({ firstName: 'Eve' }).expect(201)).body.userId;
    await office.push(office.tap(emp, start), office.tap(emp, end));
    expect((await office.hours(d1, d2)).rows).toMatchObject([{ memberId: emp, date: d1, totalSeconds: 8 * 3600 }]);

    // Fixing it on the web: the next morning belongs to the shift, the afternoon doesn't, and a member's day doesn't stretch.
    const row = (await p.hours(d1)).rows.find((r: any) => r.memberId === guard);
    const fix = (memberId: string, item: object) =>
      http().post('/api/v1/admin/hours/corrections').set(p.web).send({ memberId, date: d1, reason: 'Test', items: [item] });
    const at = (h: number) => new Date(start.getTime() + h * HOUR).toISOString();
    await fix(guard, { action: 'CHANGE', target: row.taps[1].ref, at: at(9) }).expect(201);
    expect((await p.hours(d1)).rows.find((r: any) => r.memberId === guard)).toMatchObject({ totalSeconds: 9 * 3600, edited: true });
    await fix(guard, { action: 'CHANGE', target: row.taps[1].ref, at: at(16) }).expect(400);
    await fix(mia, { action: 'ADD', kind: 'TAP', branchId: p.branchId, at: at(8.5) }).expect(400);
    await fix(guard, { action: 'CANCEL', target: row.taps[1].ref }).expect(201);
    expect((await p.hours(d1, d2)).rows.filter((r: any) => r.memberId === guard)).toMatchObject([{ date: d1, missingTapOut: true, cancelled: [{ ref: row.taps[1].ref }] }]);
  });

  it('someone still on a night shift is in now, not missing a tap out', async () => {
    const p = await makePlace('school');
    const guard = (await p.add({ firstName: 'Gus', isStaff: true }).expect(201)).body.userId;
    await p.push(p.tap(guard, new Date(Date.now() - 12.5 * HOUR)));
    const d = (await http().get('/api/v1/admin/hours/dashboard').set(p.web).expect(200)).body;
    expect(d.inNow).toMatchObject([{ memberId: guard, isStaff: true }]);
    expect(d.missingTapOuts).toEqual([]);
  });

  it('someone still in today is in now, not missing a tap out, for members and at a home too', async () => {
    const minute = 60 * 1000;
    const today = localDateOf(new Date());
    const early = new Date(Math.max(localDayStart(today).getTime(), Date.now() - 5 * minute));
    const yesterday = new Date(localDayStart(today).getTime() - 14 * HOUR);
    for (const type of ['gym', 'home']) {
      const p = await makePlace(type);
      const mia = (await p.add({ firstName: 'Mia', ...(type === 'gym' && { days: 30, paymentAmount: 500 }) }).expect(201)).body.userId;
      await p.push(p.tap(mia, yesterday), p.tap(mia, early));
      expect((await p.hours(localDateOf(yesterday), today)).rows.map((r: any) => [r.date, r.atWork, r.missingTapOut])).toEqual([
        [today, true, true],
        [localDateOf(yesterday), false, true],
      ]);
      const d = (await http().get('/api/v1/admin/hours/dashboard').set(p.web).expect(200)).body;
      expect([d.inNow.length, d.today[0].isIn, d.missingTapOuts.map((m: any) => m.date)]).toEqual([1, true, [localDateOf(yesterday)]]);
    }
  });

  describe('staff breaks', () => {
    /** Yesterday at a Manila time. */
    const date = localDateOf(new Date(Date.now() - 24 * HOUR));
    const at = (time: string) => new Date(`${date}T${time}:00+08:00`);
    const LIST = ['staff-lunch', 'staff-coffee-break', 'staff-work-outside', 'staff-personal-errand'];
    type Place = Awaited<ReturnType<typeof makePlace>>;
    const breaks = async (p: Place) => (await http().get('/api/v1/admin/activities/staff').set(p.web).expect(200)).body;
    const act = (p: Place, memberId: string, activityId: string, action: 'START' | 'END', time: string) =>
      p.event('ACTIVITY', { id: randomUUID(), branchId: p.branchId, cardUid: 'SAMPLE1', memberId, activityId, activityName: 'x', action, at: at(time).getTime() });

    it('reach the tablet in a list of their own, made once, where people work shifts', async () => {
      const gym = await makePlace();
      const pulls = await Promise.all([gym.pull(), gym.pull(), gym.pull()]);
      for (const { changes } of [...pulls, await gym.pull()]) {
        expect(changes.staffActivities.map((a: any) => a.code)).toEqual(LIST);
        expect(changes.activities).toEqual([]); // the gym's own switch is off
        expect(changes.activityDefaults).toHaveLength(2);
      }
      expect(pulls[0].changes.staffActivities[0]).toMatchObject({ kind: 'CUSTOM', name: 'Lunch', archived: false, paid: false, minMinutes: 60, maxMinutes: null, pictureVersion: null });

      const office = await makePlace('office');
      await http().post('/api/v1/admin/activities').set(office.web).send({ name: 'Lunch' }).expect(201);
      const { changes } = await office.pull();
      expect(changes.activities.map((a: any) => a.code)).toEqual(['lunch']);
      expect(changes.staffActivities.map((a: any) => a.archived)).toEqual([true, true, true, true]);
      expect((await http().get('/api/v1/admin/activities').set(office.web).expect(200)).body.map((a: any) => a.code)).toEqual(['in', 'out', 'lunch']);

      const home = await makePlace('home');
      expect((await home.pull()).changes.staffActivities).toEqual([]);
      expect(await breaks(home)).toEqual([]);
      await http().post('/api/v1/admin/activities/staff').set(home.web).send({ name: 'Nap' }).expect(400);
      expect(await prisma.activity.count({ where: { tenantId: home.id } })).toBe(2);
    });

    it('come and go with the switch, and are kept for later', async () => {
      const p = await makePlace();
      await p.pull();
      await prisma.tenant.update({ where: { id: p.id }, data: { featureOverrides: { staffHours: false } } });
      expect((await p.pull()).changes.staffActivities).toEqual([]);
      await prisma.tenant.update({ where: { id: p.id }, data: { featureOverrides: {} } });
      expect((await p.pull()).changes.staffActivities).toHaveLength(4);
    });

    it('are changed on the website by an owner of the place only, and never through the normal list', async () => {
      const [p, other] = [await makePlace(), await makePlace()];
      const [lunch] = await breaks(p);
      const patch = (who: Place, body: object) => http().patch(`/api/v1/admin/activities/${lunch.id}`).set(who.web).send(body);
      expect((await patch(p, { name: 'Meal', minMinutes: 30, maxMinutes: 45, paid: true }).expect(200)).body).toMatchObject({ code: 'staff-lunch', name: 'Meal', minMinutes: 30, maxMinutes: 45, paid: true });
      await patch(p, { minMinutes: 50 }).expect(400);
      for (const bad of [{ minMinutes: 0 }, { maxMinutes: 1.5 }, { maxMinutes: 721 }, { paid: null }, { paid: 'yes' }]) await patch(p, bad).expect(400);
      expect((await patch(p, { minMinutes: null }).expect(200)).body).toMatchObject({ minMinutes: null, maxMinutes: 45 });
      await patch(other, { name: 'Mine' }).expect(404);
      await http().put('/api/v1/admin/activities/order').set(p.web).send({ ids: [lunch.id] }).expect(400);

      const nap = (await http().post('/api/v1/admin/activities/staff').set(p.web).send({ name: ' Nap ', paid: false, maxMinutes: 20 }).expect(201)).body;
      expect(nap).toMatchObject({ code: 'staff-nap', name: 'Nap', paid: false, maxMinutes: 20 });
      await http().post('/api/v1/admin/activities/staff').set(p.web).send({ name: 'nap' }).expect(400);
      expect((await p.pull()).changes.staffActivities.at(-1)).toMatchObject({ id: nap.id, sortOrder: 4 });

      const owner = await prisma.user.findFirstOrThrow({ where: { tenantId: p.id, role: Role.OWNER } });
      const res = await p.push(p.event('ACTIVITY_SAVED', { id: lunch.id, isNew: false, archived: true, staffId: owner.id }));
      expect(res.rejected).toMatchObject([{ message: 'Staff breaks are changed on the website' }]);
    });

    it('count on Hours: unpaid ones come off, too short or long is marked, and leaving early shows why', async () => {
      const p = await makePlace();
      const coach = (await p.add({ firstName: 'Cole', isStaff: true }).expect(201)).body.userId;
      const [lunch, coffee] = await breaks(p);
      const out = p.tap(coach, at('15:00'));
      const res = await p.push(
        p.tap(coach, at('08:00')),
        act(p, coach, coffee.id, 'START', '10:00'),
        act(p, coach, coffee.id, 'END', '10:25'),
        act(p, coach, lunch.id, 'START', '12:00'),
        act(p, coach, lunch.id, 'END', '12:45'),
        { ...out, payload: { ...out.payload, leaveReason: 'EMERGENCY' } },
      );
      expect(res.rejected).toEqual([]);
      const row = (await p.hours(date)).rows[0];
      expect(row).toMatchObject({ totalSeconds: 7 * 3600, unpaidSeconds: 45 * 60, paidSeconds: 7 * 3600 - 45 * 60, leaveReason: 'EMERGENCY', missingTapOut: false });
      expect(row.activityPeriods.map((a: any) => [a.name, a.paid, a.mark])).toEqual([['Coffee break', true, 'LONG'], ['Lunch', false, 'SHORT']]);

      // Fixed on the web like any activity: lunch ended at 1 PM after all.
      await http().post('/api/v1/admin/hours/corrections').set(p.web).send({
        memberId: coach, date, reason: 'Test', items: [{ action: 'CHANGE', target: row.activityPeriods[1].endRef, at: at('13:00').toISOString() }],
      }).expect(201);
      expect((await p.hours(date)).rows[0]).toMatchObject({ paidSeconds: 6 * 3600, activityPeriods: [{ mark: 'LONG' }, { mark: null }] });
      await http().patch(`/api/v1/admin/activities/${lunch.id}`).set(p.web).send({ archived: true, paid: true }).expect(200);
      expect((await p.hours(date)).rows[0]).toMatchObject({ paidSeconds: 7 * 3600, unpaidSeconds: 0 });
    });

    it('an unpaid break still open ends at the OUT; an unknown reason is dropped and the tap kept', async () => {
      const p = await makePlace();
      const coach = (await p.add({ firstName: 'Cole', isStaff: true }).expect(201)).body.userId;
      const errand = (await breaks(p))[3];
      const out = p.tap(coach, at('17:00'));
      const res = await p.push(p.tap(coach, at('08:00')), act(p, coach, errand.id, 'START', '16:00'), { ...out, payload: { ...out.payload, leaveReason: 'BORED' } });
      expect(res.accepted).toHaveLength(3);
      expect((await p.hours(date)).rows[0]).toMatchObject({ totalSeconds: 9 * 3600, paidSeconds: 8 * 3600, leaveReason: null, openActivity: false });
      const taps = await prisma.event.findMany({ where: { memberId: coach, type: 'ACCESS_ALLOW' } });
      expect(taps.every((e) => !('leaveReason' in (e.meta as object)))).toBe(true);
    });
  });
});
