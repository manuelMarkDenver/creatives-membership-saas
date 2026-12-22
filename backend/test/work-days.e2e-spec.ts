/**
 * Work schedules, holidays, leave and the marks on Hours: who may do what, for whom, and what never changes
 * a past or locked day.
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
import { newBillingRecord } from '../src/modules/billing/billing-records';
import { addDays } from '../src/modules/pay/pay-periods';
import { HolidaysService } from '../src/modules/work-days/holidays.service';
import { weekdayOf } from '../src/modules/work-days/schedule-rules';
import { WorkDaysService, type WorkDay } from '../src/modules/work-days/work-days.service';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type RoleName = 'OWNER' | 'MANAGER' | 'STAFF' | 'ACCOUNTANT' | 'SUPER_ADMIN';

const today = localDateOf(new Date());
const YEAR = Number(today.slice(0, 4));
/** A Monday, three to four weeks ago. MON + 7 is the Monday after it. */
const MON = addDays(today, -21 - ((weekdayOf(today) + 6) % 7));
const day = (n: number) => addDays(MON, n);
const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
const hours = (start = '08:00', end = '17:00', breakMinutes = 60) => ({ start, end, breakMinutes });
/** Monday to Friday. */
const week = (h = hours()) => [null, h, h, h, h, h, null];
const JOINED = addDays(MON, -60);

describe('Work days (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let workDays: WorkDaysService;
  let admin: string;

  const http = (token: string, method: Method, path: string, body?: object, picked?: string) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    if (picked) req.set('x-tenant-id', picked);
    return body ? req.send(body) : req;
  };

  async function login(role: RoleName, tenantId: string | null, ...branchIds: string[]) {
    const user = await prisma.user.create({
      data: {
        firstName: 'Test', lastName: role, email: `${randomUUID()}@example.test`, role, tenantId, emailVerified: true,
        gymUserBranches: { create: branchIds.map((branchId) => ({ branchId, tenantId, accessLevel: 'MANAGER_ACCESS' })) as any },
      },
    });
    return signLoginToken(user);
  }

  async function makePlace(placeType = 'gym') {
    const { id } = await prisma.tenant.create({
      data: {
        name: 'Days Test', slug: `days-${randomUUID()}`, category: 'GYM', placeType,
        featureOverrides: { staffPay: true, staffHours: true }, billing: { create: newBillingRecord(placeType) },
      },
    });
    const branch = (name: string) => prisma.branch.create({ data: { tenantId: id, name } });
    const [north, south] = [await branch('North'), await branch('South')];
    const owner = await login('OWNER', id);
    const call = (method: Method, path: string, body?: object, token = owner) => http(token, method, `/admin/work-days${path}`, body, id);
    const person = async (firstName: string, more: object = {}) =>
      (
        await prisma.user.create({
          data: {
            firstName, lastName: 'Sample', role: 'CLIENT', tenantId: id,
            gymMemberProfile: { create: { tenantId: id, primaryBranchId: north.id, isStaff: true, joinedDate: at(JOINED, '00:00'), ...more } },
          },
        })
      ).id;
    /** Times after midnight: '+06:00' is the next day. */
    const tap = (memberId: string, date: string, ...times: string[]) =>
      prisma.event.createMany({
        data: times.map((t) => ({
          gymId: north.id, type: 'ACCESS_ALLOW', memberId, createdAt: t.startsWith('+') ? at(addDays(date, 1), t.slice(1)) : at(date, t),
        })),
      });
    const schedule = async (name: string, days: unknown[] = week(), more: object = {}) =>
      (await call('post', '/schedules', { name, days, graceMinutes: 5, ...more }).expect(201)).body.id as string;
    const kind = async (name: string, paid = true, daysPerYear: number | null = 5) =>
      (await call('post', '/leave-kinds', { name, paid, daysPerYear }).expect(201)).body.id as string;
    const leave = (memberId: string, kindId: string, from: string, to = from, half = false, token = owner) =>
      call('post', '/leave', { memberId, kindId, from, to, half }, token);
    const days = (memberId: string, from: string, to = from) => workDays.daysFor(id, [memberId], from, to);
    const marks = async (token = owner, from = MON, to = day(6)) =>
      (await call('get', `/marks?from=${from}&to=${to}`, undefined, token).expect(200)).body.days as (WorkDay & { name: string })[];
    const lock = async (from: string, to: string) => {
      const pay = (method: Method, path: string, body?: object) => http(owner, method, `/admin/staff-pay${path}`, body);
      await pay('put', '/settings', { schedule: 'OWN_DATES' }).expect(200);
      const { fingerprint } = (await pay('get', `/period?from=${from}&to=${to}`).expect(200)).body;
      const res = await pay('post', '/lock', { from, to, fingerprint });
      expect([res.status, res.body.message]).toEqual([201, undefined]);
      return res.body.record.id as string;
    };
    return { id, north: north.id, south: south.id, owner, call, person, tap, schedule, kind, leave, days, marks, lock };
  }
  type Place = Awaited<ReturnType<typeof makePlace>>;

  /** 'late 12', 'absent'... of each day. */
  const words = (d: WorkDay) =>
    [
      d.restDay && 'rest', ...d.holidays.map((h) => h.name), d.leave && `leave ${d.leave.share}`,
      d.lateMinutes && `late ${d.lateMinutes}`, d.leftEarlyMinutes && `early ${d.leftEarlyMinutes}`, d.absent && 'absent',
    ].filter(Boolean).join(', ');

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    workDays = app.get(WorkDaysService);
    admin = await login('SUPER_ADMIN', null);
  }, 60000);
  afterAll(() => app.close());

  /** Every route of a place. `reads`: an accountant may. */
  const routes = (p: { member: string; schedule: string; version: string; use: string; kind: string; leave: string; holiday: string }) =>
    [
      ['get', '/schedules', undefined, true],
      ['post', '/schedules', { name: 'X', days: week(), graceMinutes: 5 }],
      ['patch', `/schedules/${p.schedule}`, { name: 'Y' }],
      ['post', `/schedules/${p.schedule}/versions`, { days: week(), graceMinutes: 5, startsOn: today }],
      ['delete', `/schedules/${p.schedule}/versions/${p.version}`],
      ['put', '/usual', { scheduleId: p.schedule, startsOn: today }],
      ['get', `/people/${p.member}/schedule`, undefined, true],
      ['put', `/people/${p.member}/schedule`, { scheduleId: p.schedule, startsOn: today }],
      ['delete', `/uses/${p.use}`],
      ['get', `/holidays?year=${YEAR}`, undefined, true],
      ['post', '/holidays', { date: today, name: 'Fiesta', kind: 'SPECIAL' }],
      ['delete', `/holidays/${p.holiday}`],
      ['get', `/marks?from=${MON}&to=${day(6)}`, undefined, true],
      ['get', '/leave-kinds', undefined, true],
      ['post', '/leave-kinds', { name: 'X', paid: true, daysPerYear: null }],
      ['patch', `/leave-kinds/${p.kind}`, { name: 'Y' }],
      ['get', `/people/${p.member}/leave?year=${YEAR}`, undefined, true],
      ['post', '/leave/preview', { memberId: p.member, kindId: p.kind, from: day(8), to: day(8), half: false }, true],
      ['post', '/leave', { memberId: p.member, kindId: p.kind, from: day(8), to: day(8), half: false }, true],
      ['delete', `/leave/${p.leave}`],
    ] as [Method, string, object | undefined, boolean?][];

  async function filled() {
    const p = await makePlace();
    const member = await p.person('Ana');
    const schedule = await p.schedule('Day', week(), { usualFrom: MON });
    const plan = addDays(today, 10);
    const { versions } = (await p.call('post', `/schedules/${schedule}/versions`, { days: week(hours('09:00', '18:00')), graceMinutes: 5, startsOn: plan }).expect(201)).body;
    const { uses } = (await p.call('put', `/people/${member}/schedule`, { scheduleId: null, startsOn: plan }).expect(200)).body;
    const kind = await p.kind('Sick leave');
    const leave = (await p.leave(member, kind, day(1)).expect(201)).body.id;
    const holiday = (await p.call('post', '/holidays', { date: day(2), name: 'Secret day', kind: 'SPECIAL' }).expect(201)).body.id;
    return { p, ids: { member, schedule, version: versions[1].id, use: uses[0].id, kind, leave, holiday } };
  }

  describe('who may do what', () => {
    it('front desk staff get a 403 from every route, an accountant reads and adds leave', async () => {
      const { p, ids } = await filled();
      const [staff, accountant] = [await login('STAFF', p.id, p.north, p.south), await login('ACCOUNTANT', p.id)];
      for (const [method, path, body, reads] of routes(ids)) {
        const no = await p.call(method, path, body, staff);
        expect([method, path, no.status]).toEqual([method, path, 403]);
        expect(no.body.message).toContain('Access denied'); // doesn't sign them out
        const res = await p.call(method, path, body, accountant);
        expect([method, path, res.status < 300 ? 'yes' : res.status]).toEqual([method, path, reads ? 'yes' : 403]);
      }
      expect(await prisma.leave.count({ where: { tenantId: p.id } })).toBe(2);
    });

    it("another place's owner reaches nothing of it, even when naming it", async () => {
      const { p, ids } = await filled();
      const other = await makePlace();
      const before = JSON.stringify([
        await prisma.workSchedule.findMany({ where: { tenantId: p.id }, include: { versions: true, uses: true } }),
        await prisma.leave.findMany({ where: { tenantId: p.id }, include: { days: true } }),
        await prisma.placeHoliday.findMany({ where: { tenantId: p.id } }),
      ]);
      for (const [method, path, body] of routes(ids)) {
        const res = await http(other.owner, method, `/admin/work-days${path}`, body, p.id);
        expect(res.text).not.toMatch(/Ana|Secret|Sick/);
        if (path.includes(ids.member) || Object.values(ids).some((id) => path.includes(id) || JSON.stringify(body ?? {}).includes(id)))
          expect([method, path, res.status]).toEqual([method, path, 404]);
      }
      const after = JSON.stringify([
        await prisma.workSchedule.findMany({ where: { tenantId: p.id }, include: { versions: true, uses: true } }),
        await prisma.leave.findMany({ where: { tenantId: p.id }, include: { days: true } }),
        await prisma.placeHoliday.findMany({ where: { tenantId: p.id } }),
      ]);
      expect(after).toBe(before);
    });

    it('a manager of one branch: their own people, not what every branch shares', async () => {
      const p = await makePlace();
      const [ana, ben] = [await p.person('Ana'), await p.person('Ben', { primaryBranchId: p.south })];
      const usual = await p.schedule('Day', week(), { usualFrom: MON });
      const kind = await p.kind('Sick leave');
      const manager = await login('MANAGER', p.id, p.north);
      const as = (method: Method, path: string, body?: object) => p.call(method, path, body, manager);

      const mine = (await as('post', '/schedules', { name: 'Mornings', days: week(hours('06:00', '12:00', 0)), graceMinutes: 0 }).expect(201)).body.id;
      await as('put', `/people/${ana}/schedule`, { scheduleId: mine, startsOn: day(7) }).expect(200);
      await as('patch', `/schedules/${mine}`, { name: 'Early' }).expect(200);
      await p.leave(ana, kind, day(1), day(1), false, manager).expect(201);

      await as('put', `/people/${ben}/schedule`, { scheduleId: mine, startsOn: day(7) }).expect(403);
      await as('get', `/people/${ben}/schedule`).expect(403);
      await p.leave(ben, kind, day(1), day(1), false, manager).expect(403);
      await as('put', '/usual', { scheduleId: mine, startsOn: today }).expect(403);
      await as('post', '/schedules', { name: 'Z', days: week(), graceMinutes: 5, usualFrom: today }).expect(403);
      await as('patch', `/schedules/${usual}`, { name: 'Z' }).expect(403);
      await as('post', '/holidays', { date: today, name: 'Fiesta', kind: 'SPECIAL' }).expect(403);
      await as('post', '/leave-kinds', { name: 'Z', paid: true, daysPerYear: null }).expect(403);
      expect(new Set((await p.marks(manager)).map((d) => d.memberId))).toEqual(new Set([ana]));
      // Once Ben has it too, it isn't only theirs any more
      await p.call('put', `/people/${ben}/schedule`, { scheduleId: mine, startsOn: day(7) }).expect(200);
      await as('patch', `/schedules/${mine}`, { name: 'Z' }).expect(403);

      const both = await login('MANAGER', p.id, p.north, p.south);
      await p.call('put', '/usual', { scheduleId: usual, startsOn: today }, both).expect(200);
      expect(new Set((await p.marks(both)).map((d) => d.memberId))).toEqual(new Set([ana, ben]));
    });

    it('a super admin works on the picked place', async () => {
      const p = await makePlace();
      await http(admin, 'get', '/admin/work-days/schedules').expect(400);
      await http(admin, 'post', '/admin/work-days/schedules', { name: 'Day', days: week(), graceMinutes: 5 }, p.id).expect(201);
      expect((await p.call('get', '/schedules')).body.schedules).toHaveLength(1);
    });
  });

  describe('schedules', () => {
    it('changing one keeps past days, and planned changes can be taken back', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      for (const d of [day(0), day(7)]) await p.tap(ana, d, '08:30', '17:00');
      const id = await p.schedule('Day', week(), { usualFrom: MON });
      await p.call('post', `/schedules/${id}/versions`, { days: week(hours('08:30', '17:00')), graceMinutes: 5, startsOn: day(7) }).expect(201);
      expect((await p.days(ana, day(0)))[0].lateMinutes).toBe(30);
      expect((await p.days(ana, day(7)))[0].lateMinutes).toBe(0);
      // The same day again corrects it
      const again = await p.call('post', `/schedules/${id}/versions`, { days: week(hours('08:15', '17:00')), graceMinutes: 5, startsOn: day(7) }).expect(201);
      expect(again.body.versions).toHaveLength(2);
      expect((await p.days(ana, day(7)))[0].lateMinutes).toBe(15);
      await p.call('delete', `/schedules/${id}/versions/${again.body.versions[1].id}`).expect(400);

      const planned = addDays(today, 5);
      const more = (await p.call('post', `/schedules/${id}/versions`, { days: week(), graceMinutes: 5, startsOn: planned }).expect(201)).body.versions;
      await p.call('delete', `/schedules/${id}/versions/${more[2].id}`).expect(200);
    });

    it("a person's own one from a date, back to the usual, and no marks before the first", async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      const usual = await p.schedule('Day', week(), { usualFrom: day(1) });
      const own = await p.schedule('Tuesday off', [null, hours(), null, hours(), hours(), hours(), null]);
      const set = (body: object) => p.call('put', `/people/${ana}/schedule`, body).expect(200);
      await set({ scheduleId: own, startsOn: day(7) });
      await set({ scheduleId: null, followsUsual: true, startsOn: day(14) });
      expect((await p.days(ana, day(0), day(16))).map(words)).toEqual([
        '', 'absent', 'absent', 'absent', 'absent', 'rest', 'rest',
        'absent', 'rest', 'absent', 'absent', 'absent', 'rest', 'rest',
        'absent', 'absent', 'absent',
      ]);
      // In use: it can't be removed. The one nobody has any more can
      expect((await p.call('patch', `/schedules/${usual}`, { archived: true })).status).toBe(409);
      await p.call('patch', `/schedules/${own}`, { archived: true }).expect(200);
      expect((await p.days(ana, day(8))).map(words)).toEqual(['rest']);
      await p.call('put', `/people/${ana}/schedule`, { scheduleId: own, startsOn: today }).expect(400);
    });

    it('night shifts: marks go to the evening the work begins', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.schedule('Night', week(hours('22:00', '06:00')), { usualFrom: MON });
      await p.tap(ana, day(0), '21:58', '+06:01');
      await p.tap(ana, day(1), '22:20', '+06:00');
      await p.tap(ana, day(3), '00:30', '06:00'); // Wednesday's, after midnight
      await p.tap(ana, day(3), '22:00', '+04:00');
      expect((await p.days(ana, day(0), day(4))).map(words)).toEqual(['', 'late 20', 'late 150', 'early 120', 'absent']);
      expect((await p.days(ana, day(0)))[0].schedule).toEqual({
        startsAt: at(day(0), '22:00').toISOString(), endsAt: at(day(1), '06:00').toISOString(), breakMinutes: 60, graceMinutes: 5, workMinutes: 420,
      });
    });

    it('nothing is marked for flexible hours, before the start, after the last day, today or later', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana', { joinedDate: at(day(1), '09:00'), endedOn: day(3) });
      const flexible = await p.person('Flex', { flexibleHours: true });
      const ben = await p.person('Ben');
      const member = await p.person('Member', { isStaff: false });
      const every = Array.from({ length: 7 }, () => hours());
      await p.schedule('Every day', every, { usualFrom: MON });
      expect((await p.days(ana, day(0), day(5))).map(words)).toEqual(['', 'absent', 'absent', 'absent', '', '']);
      for (const id of [flexible, member]) {
        const [d] = await p.days(id, day(0));
        expect([words(d), d.schedule]).toEqual(['', null]);
      }
      expect((await p.days(ben, today, addDays(today, 3))).map(words)).toEqual(['', '', '', '']);
      expect(new Set((await p.marks()).map((d) => d.name))).toEqual(new Set(['Ana Sample', 'Ben Sample']));
    });

    it('everyone at an office, a missing tap out, and corrections', async () => {
      const p = await makePlace('office');
      const ana = await p.person('Ana', { isStaff: false });
      await p.schedule('Day', week(), { usualFrom: MON });
      await p.tap(ana, day(0), '08:00');
      await p.tap(ana, day(1), '09:00', '17:00');
      expect((await p.days(ana, day(0), day(1))).map(words)).toEqual(['', 'late 60']);
      const [event] = await prisma.event.findMany({ where: { memberId: ana, createdAt: at(day(1), '09:00') } });
      await http(p.owner, 'post', '/admin/hours/corrections', {
        memberId: ana, date: day(1), reason: 'Test', items: [{ action: 'CHANGE', target: `e:${event.id}`, at: at(day(1), '08:00').toISOString() }],
      }).expect(201);
      expect((await p.days(ana, day(1))).map(words)).toEqual(['']);
    });

    it('a place without schedules has no marks at all, and Hours is the same with and without them', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.tap(ana, day(0), '09:00', '15:00');
      const report = async () => (await http(p.owner, 'get', `/admin/hours?from=${MON}&to=${day(6)}`).expect(200)).body;
      const before = await report();
      await p.call('post', '/holidays', { date: day(0), name: 'Fiesta', kind: 'REGULAR' }).expect(201);
      expect(await p.marks()).toEqual([]);
      // Pay still gets to know the holiday
      expect((await p.days(ana, day(0)))[0]).toMatchObject({ schedule: null, restDay: false, holidays: [{ name: 'Fiesta', kind: 'REGULAR' }] });
      await p.schedule('Day', week(), { usualFrom: MON });
      expect((await p.marks()).length).toBeGreaterThan(0);
      expect(await report()).toEqual(before);
    });

    it('more than 62 days at once', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.schedule('Day', week(), { usualFrom: JOINED });
      await p.tap(ana, JOINED, '08:00', '17:00');
      const all = await p.days(ana, JOINED, day(14));
      expect(all).toHaveLength(75);
      expect(all[74].date).toBe(day(14));
      expect((await p.call('get', `/marks?from=${JOINED}&to=${day(14)}`)).status).toBe(400); // the same limit as Hours
    });
  });

  describe('leave', () => {
    it('takes working days only, replaces absent, and shows what is left', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.schedule('Day', week(), { usualFrom: MON });
      await p.call('post', '/holidays', { date: day(2), name: 'Fiesta', kind: 'SPECIAL' }).expect(201);
      const kind = await p.kind('Service incentive leave');
      const res = await p.leave(ana, kind, day(0), day(7)).expect(201); // Monday to the next Monday
      expect(res.body).toMatchObject({ days: 5 });
      expect((await p.days(ana, day(0), day(8))).map(words)).toEqual(
        ['leave 1', 'leave 1', 'Fiesta', 'leave 1', 'leave 1', 'rest', 'rest', 'leave 1', 'absent']);
      expect((await p.days(ana, day(0)))[0].leave).toEqual({ name: 'Service incentive leave', paid: true, share: 1 });
      expect((await p.leave(ana, kind, day(5), day(6))).body.message).toContain('does not work on these days');
      expect((await p.leave(ana, kind, day(4), day(8))).status).toBe(409);
      // Changing the kind leaves given leave alone
      await p.call('patch', `/leave-kinds/${kind}`, { paid: false }).expect(200);
      expect((await p.days(ana, day(0)))[0].leave!.paid).toBe(true);
    });

    it('half a day, going over the limit with a warning, and per calendar year', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.schedule('Every day', Array.from({ length: 7 }, () => hours()), { usualFrom: MON });
      const kind = await p.kind('Vacation', true, 1.5);
      await p.tap(ana, day(0), '13:00', '17:00');
      expect((await p.leave(ana, kind, day(0), day(0), true).expect(201)).body.balances[0].left).toBe(1);
      await p.leave(ana, kind, day(1), day(1), true).expect(201);
      expect((await p.days(ana, day(0), day(1))).map(words)).toEqual(['leave 0.5', 'leave 0.5, absent']);

      const body = { memberId: ana, kindId: kind, from: day(2), to: day(3), half: false };
      const preview = (await p.call('post', '/leave/preview', body).expect(200)).body;
      expect(preview.warnings).toEqual([
        expect.stringContaining('This is 1.5 days more than the 1.5 days a year of Vacation'),
        expect.stringContaining('are not confirmed yet'),
      ]);
      expect(await prisma.leave.count({ where: { memberId: ana } })).toBe(2); // a look saves nothing
      expect((await p.leave(ana, kind, day(2), day(3)).expect(201)).body.warnings).toHaveLength(2);

      const across = await p.leave(ana, await p.kind('Other', false, 5), `${YEAR}-12-30`, `${YEAR + 1}-01-02`).expect(201);
      expect(across.body.balances.map((b: any) => [b.year, b.days, b.left])).toEqual([[YEAR, 2, 3], [YEAR + 1, 2, 3]]);
    });

    it('needs a schedule and normal hours', async () => {
      const p = await makePlace();
      const kind = await p.kind('Sick leave', true, null);
      const [ana, flexible] = [await p.person('Ana'), await p.person('Flex', { flexibleHours: true })];
      expect((await p.leave(ana, kind, day(0))).body.message).toContain('has no work schedule');
      expect((await p.leave(flexible, kind, day(0))).body.message).toContain('flexible hours');
      await p.leave(await p.person('Member', { isStaff: false }), kind, day(0)).expect(404);
    });

    it('removing keeps who and when, and gives the days back', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.schedule('Day', week(), { usualFrom: MON });
      const kind = await p.kind('Sick leave');
      const { id } = (await p.leave(ana, kind, day(0), day(1)).expect(201)).body;
      await p.call('delete', `/leave/${id}`).expect(200);
      await p.call('delete', `/leave/${id}`).expect(404);
      const view = (await p.call('get', `/people/${ana}/leave?year=${day(0).slice(0, 4)}`)).body;
      expect(view.balances[0]).toMatchObject({ used: 0, left: 5 });
      expect(view.leaves[0]).toMatchObject({ days: 2, removed: { by: 'Test OWNER' } });
      expect(words((await p.days(ana, day(0)))[0])).toBe('absent');
      await p.leave(ana, kind, day(0)).expect(201);
    });

    it('the same day twice at once is given once', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.schedule('Day', week(), { usualFrom: MON });
      const kind = await p.kind('Sick leave');
      const all = await Promise.all([1, 2, 3, 4].map(() => p.leave(ana, kind, day(0))));
      expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    });
  });

  describe('a locked pay period', () => {
    async function locked() {
      const p = await makePlace();
      const [ana, ben] = [await p.person('Ana'), await p.person('Ben', { joinedDate: at(day(7), '08:00') })];
      const schedule = await p.schedule('Day', week(), { usualFrom: MON });
      const kind = await p.kind('Sick leave', true, null);
      await p.tap(ana, day(0), '08:30', '17:00');
      const leave = (await p.leave(ana, kind, day(1)).expect(201)).body.id;
      const record = await p.lock(day(0), day(6));
      return { p, ana, ben, schedule, kind, leave, record };
    }

    it('refuses leave, schedules and holidays inside it, and allows them after it', async () => {
      const { p, ana, ben, schedule, kind, leave, record } = await locked();
      const before = await p.days(ana, day(0), day(6));
      const no = async (res: PromiseLike<{ status: number; body: any }>) => {
        const { status, body } = await res;
        expect([status, body.message]).toEqual([409, expect.stringContaining('locked')]);
      };
      const set = (id: string, startsOn: string) => p.call('put', `/people/${id}/schedule`, { scheduleId: null, startsOn });
      const version = (startsOn: string) => p.call('post', `/schedules/${schedule}/versions`, { days: week(hours('09:00', '18:00')), graceMinutes: 5, startsOn });
      await no(p.leave(ana, kind, day(2)));
      await no(p.leave(ana, kind, day(4), day(8))); // partly
      await no(p.leave(ana, kind, addDays(MON, -4), day(0)));
      await no(p.call('delete', `/leave/${leave}`));
      await no(set(ana, day(6)));
      await no(version(day(0)));
      await no(p.call('put', '/usual', { scheduleId: schedule, startsOn: day(3) }));
      await no(p.call('post', '/holidays', { date: day(3), name: 'Fiesta', kind: 'SPECIAL' }));
      expect(await p.days(ana, day(0), day(6))).toEqual(before);

      await p.leave(ana, kind, day(7), day(8)).expect(201);
      await version(day(9)).expect(201);
      await set(ana, day(10)).expect(200);
      await set(ben, day(3)).expect(200); // not in that period
      await p.call('post', '/holidays', { date: day(11), name: 'Fiesta', kind: 'SPECIAL' }).expect(201);
      expect(await p.days(ana, day(0), day(6))).toEqual(before);

      await http(p.owner, 'post', `/admin/staff-pay/records/${record}/reopen`, { reason: 'Test' }).expect(201);
      await p.call('delete', `/leave/${leave}`).expect(200);
    });

    it('marks change no pay: the period reads the same before and after', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.tap(ana, day(0), '09:00', '15:00');
      const pay = async () => (await http(p.owner, 'get', `/admin/staff-pay/period?from=${day(0)}&to=${day(6)}`).expect(200)).body;
      await http(p.owner, 'put', '/admin/staff-pay/settings', { schedule: 'OWN_DATES' }).expect(200);
      await http(p.owner, 'post', '/admin/staff-pay/rates', { memberId: ana, unit: 'DAY', centavos: 600_00, startsOn: MON }).expect(201);
      const before = await pay();
      await p.schedule('Day', week(), { usualFrom: MON });
      await p.leave(ana, await p.kind('Sick leave'), day(1)).expect(201);
      expect(words((await p.days(ana, day(0)))[0])).toBe('late 60, early 120');
      expect(await pay()).toEqual(before);
    });
  });

  // Last: these lists are for every place, so they stay for the tests after them
  describe('holidays', () => {
    const base = '/admin/holidays';
    const list = (days: object[], year = YEAR) => ({ year, days, issuance: 'Proclamation No. 0', source: 'https://www.officialgazette.gov.ph/' });
    const NEW_YEAR = { date: `${YEAR + 1}-01-01`, name: "New Year's Day", kind: 'REGULAR' };
    const confirm = async (days: object[], year: number) => {
      const { id } = (await http(admin, 'post', `${base}/drafts`, list(days, year)).expect(201)).body;
      const { seen } = (await http(admin, 'get', `${base}/drafts/${id}/compare`).expect(200)).body;
      await http(admin, 'post', `${base}/drafts/${id}/confirm`, { seen, compared: true }).expect(200);
      return id as string;
    };

    it('only super admins, and only what was compared', async () => {
      const p = await makePlace();
      const manager = await login('MANAGER', p.id, p.north);
      for (const token of [p.owner, manager, await login('ACCOUNTANT', p.id)]) await http(token, 'get', base).expect(403);
      const view = (await http(admin, 'post', '/admin/view-as', { tenantId: p.id }).expect(201)).body.token;
      await http(view, 'get', base).expect(403);

      const { id } = (await http(admin, 'post', `${base}/drafts`, list([NEW_YEAR], YEAR + 1)).expect(201)).body;
      const { seen } = (await http(admin, 'get', `${base}/drafts/${id}/compare`).expect(200)).body;
      const go = (body: object) => http(admin, 'post', `${base}/drafts/${id}/confirm`, body);
      await go({ seen, compared: false }).expect(400);
      await http(admin, 'put', `${base}/drafts/${id}`, list([NEW_YEAR, { ...NEW_YEAR, date: `${YEAR + 1}-01-02`, name: 'X' }], YEAR + 1)).expect(200);
      await go({ seen, compared: true }).expect(409);
      await http(admin, 'delete', `${base}/drafts/${id}`).expect(200);
      for (const wrong of [[{ ...NEW_YEAR, date: `${YEAR}-01-01` }], [NEW_YEAR, NEW_YEAR], [{ ...NEW_YEAR, kind: 'OFF' }], [{ ...NEW_YEAR, date: `${YEAR + 1}-02-30` }]])
        await http(admin, 'post', `${base}/drafts`, list(wrong, YEAR + 1)).expect(400);
    });

    it('drafts never count; a confirmed list does until the next one; the database keeps it as it was', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      await p.schedule('Every day', Array.from({ length: 7 }, () => hours()), { usualFrom: MON });
      const year = Number(day(0).slice(0, 4));
      const days = [
        { date: day(0), name: 'Regular one', kind: 'REGULAR' }, { date: day(0), name: 'Regular two', kind: 'REGULAR' },
        { date: day(1), name: 'Special', kind: 'SPECIAL' }, { date: day(2), name: 'Working', kind: 'SPECIAL_WORKING' },
      ].filter((d) => d.date.startsWith(`${year}`));
      await http(admin, 'post', `${base}/drafts`, list(days, year)).expect(201);
      expect(words((await p.days(ana, day(0)))[0])).toBe('absent');
      const first = await confirm(days, year);
      await p.tap(ana, day(1), '10:00', '12:00');
      expect((await p.days(ana, day(0), day(3))).map(words)).toEqual(['Regular one, Regular two', 'Special', 'Working, absent', 'absent']);

      // The place leaves one out and adds its own. Nobody else sees that.
      const other = await makePlace();
      const out = (await p.call('post', '/holidays', { date: day(1), name: 'Special' }).expect(201)).body.id;
      await p.call('post', '/holidays', { date: day(3), name: 'City fiesta', kind: 'SPECIAL' }).expect(201);
      expect((await p.days(ana, day(1), day(3))).map(words)).toEqual(['late 120, early 240', 'Working, absent', 'City fiesta']);
      expect((await other.call('get', `/holidays?year=${year}`)).text).not.toContain('City fiesta');
      await p.call('delete', `/holidays/${out}`).expect(200);
      expect(words((await p.days(ana, day(1)))[0])).toBe('Special');

      await confirm(days.filter((d) => d.name !== 'Special'), year);
      expect(words((await p.days(ana, day(1)))[0])).toBe('late 120, early 240');
      const seen = (await http(admin, 'get', base).expect(200)).body.years.find((y: any) => y.year === year);
      expect(seen.earlier.map((l: any) => l.id)).toEqual([first]);
      await expect(prisma.holidayList.update({ where: { id: first }, data: { days: [] } })).rejects.toThrow();
      await expect(prisma.holidayList.delete({ where: { id: first } })).rejects.toThrow();
      expect(await prisma.authEvent.count({ where: { type: 'HOLIDAYS_CONFIRMED' } })).toBe(2);
    });

    it('reminds super admins from November on', async () => {
      const service = app.get(HolidaysService);
      const next = `The holidays of ${YEAR + 1} are not confirmed yet.`;
      expect(await service.notices(`${YEAR}-10-31`)).not.toContain(next);
      expect(await service.notices(`${YEAR}-11-01`)).toContain(next);
      await confirm([NEW_YEAR], YEAR + 1);
      expect(await service.notices(`${YEAR}-12-31`)).not.toContain(next);
    });
  });
});
