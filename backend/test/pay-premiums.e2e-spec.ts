/**
 * Overtime, night work, holidays, leave and lateness in Staff pay: what each switch does to one pay period, and
 * that a place that switches nothing on, and every locked period, keeps exactly the numbers it had.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 *
 * pay-before-premiums.json is what the server gave for the first place below before any of this was built
 * (97ca861c7). Never make it again with newer code: DUMP_PAY=<file> writes one, to compare by hand.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'crypto';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { newBillingRecord } from '../src/modules/billing/billing-records';

type Method = 'get' | 'post' | 'put' | 'delete';
const GOLDEN = join(__dirname, 'pay-before-premiums.json');
/** Mon Nov 16 to Mon Nov 30, 2026, which is Bonifacio Day. */
const [FROM, TO] = ['2026-11-16', '2026-11-30'];
const NOV = (day: number) => `2026-11-${String(day).padStart(2, '0')}`;
const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
const EVERYTHING = {
  overtime: true, night: true, restDay: true, specialDay: true, regularHoliday: true, holidayNotWorked: true,
  paidLeave: true, late: true, absent: true,
};

describe('Overtime, holidays, leave and lateness in Staff pay (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = (token: string, method: Method, path: string, body?: object, picked?: string) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    if (picked) req.set('x-tenant-id', picked);
    return body ? req.send(body) : req;
  };

  async function login(role: any, tenantId: string | null, canManagePay = false) {
    const user = await prisma.user.create({
      data: { firstName: 'Test', lastName: role, email: `${randomUUID()}@example.test`, role, tenantId, emailVerified: true, canManagePay },
    });
    return signLoginToken(user);
  }

  /**
   * Ana by the hour (80.00), Ben by the day (640.00), Cara by the month (13,920.00: x 12 / 261 = 640.00 a day), all
   * Monday to Friday 8 to 5. Dan by the day (640.00), Sunday to Thursday 10 PM to 6 AM. Flo: flexible, 20,000.00
   * a month. `id(n)` keeps the ids the same every time, for the golden file.
   */
  async function makePlace(id: (n: number) => string = () => randomUUID()) {
    const tenantId = id(1);
    await prisma.tenant.create({
      data: {
        id: tenantId, name: 'Premium Test', slug: `premium-${tenantId}`, category: 'GYM', placeType: 'gym',
        featureOverrides: { staffPay: true, staffHours: true }, billing: { create: newBillingRecord('gym') },
      },
    });
    const branchId = id(2);
    await prisma.branch.create({ data: { id: branchId, tenantId, name: 'Main', isMainBranch: true } });
    const owner = await login('OWNER', tenantId);
    const pay = (method: Method, path = '', body?: object, token = owner) => http(token, method, `/admin/staff-pay${path}`, body, tenantId);
    let n = 10;
    const person = async (firstName: string, unit: 'HOUR' | 'DAY' | 'MONTH', centavos: number, more: object = {}) => {
      const memberId = id(n++);
      await prisma.user.create({
        data: {
          id: memberId, firstName, lastName: 'Sample', role: 'CLIENT', tenantId,
          gymMemberProfile: { create: { tenantId, primaryBranchId: branchId, isStaff: true, joinedDate: at('2026-01-05', '00:00'), ...more } as any },
        },
      });
      await prisma.payRate.create({ data: { tenantId, memberId, unit, centavos, startsOn: '2026-01-05', createdById: 'x' } });
      return memberId;
    };
    /** '+06:00' is the next day. */
    const tap = (memberId: string, date: string, ...times: string[]) =>
      prisma.event.createMany({
        data: times.map((t) => ({
          gymId: branchId, type: 'ACCESS_ALLOW', memberId,
          createdAt: t.startsWith('+') ? new Date(at(date, t.slice(1)).getTime() + 86_400_000) : at(date, t),
        })),
      });
    const ana = await person('Ana', 'HOUR', 80_00);
    const ben = await person('Ben', 'DAY', 640_00);
    const cara = await person('Cara', 'MONTH', 13_920_00);
    const dan = await person('Dan', 'DAY', 640_00);
    const flo = await person('Flo', 'MONTH', 20_000_00, { flexibleHours: true });

    for (const who of [ana, ben, cara]) {
      for (const d of [16, 23, 25, 26, 27]) await tap(who, NOV(d), '08:00', '12:00', '13:00', '17:00');
      await tap(who, NOV(17), '08:30', '12:00', '13:00', '17:00'); // half an hour late
      await tap(who, NOV(18), '08:00', '12:00', '13:00', '19:00'); // 2 hours of overtime
      await tap(who, NOV(24), '08:00', '12:00'); // the afternoon off: leave
      // The 19th absent, the 20th leave, the 30th a holiday nobody works
    }
    for (const d of [16, 17, 18, 19, 22, 23, 24, 25, 26, 29]) await tap(dan, NOV(d), '22:00', '+06:00');
    await tap(flo, NOV(16), '08:00', '21:00');
    await tap(flo, NOV(30), '22:00', '23:00');

    /** Schedules, the holiday and leave: what the switches go by. */
    const plan = async () => {
      const schedule = async (name: string, days: unknown, memberId: string | null) => {
        const { id: scheduleId } = await prisma.workSchedule.create({
          data: { tenantId, name, versions: { create: { startsOn: '2000-01-01', days: days as any, graceMinutes: 5 } } },
        });
        await prisma.workScheduleUse.create({ data: { tenantId, memberId, scheduleId, startsOn: '2026-01-01' } });
      };
      const office = { start: '08:00', end: '17:00', breakMinutes: 60 };
      const night = { start: '22:00', end: '06:00', breakMinutes: 0 };
      await schedule('Office', [null, office, office, office, office, office, null], null);
      await schedule('Night', [night, night, night, night, night, null, null], dan);
      await prisma.holidayList.create({
        data: {
          year: 2026, status: 'CONFIRMED', confirmedAt: new Date(), issuance: 'Test', source: 'https://example.test',
          days: [
            { date: '2026-11-01', name: "All Saints' Day", kind: 'SPECIAL' },
            { date: '2026-11-30', name: 'Bonifacio Day', kind: 'REGULAR' },
          ],
        },
      });
      const leave = async (memberId: string, name: string, paid: boolean, date: string, share: number) => {
        const kind = await prisma.leaveKind.create({ data: { tenantId, name, paid } });
        await prisma.leave.create({
          data: {
            tenantId, memberId, kindId: kind.id, paid, from: date, to: date, half: share < 1, dayCount: share,
            days: { create: { memberId, date, share } },
          },
        });
      };
      for (const who of [ana, ben]) await leave(who, 'Sick leave', true, NOV(20), 1);
      await leave(cara, 'Own time', false, NOV(20), 1);
      for (const who of [ana, ben, cara, flo]) await leave(who, 'Vacation', true, NOV(24), 0.5);
    };
    const period = `from=${FROM}&to=${TO}`;
    const view = async (token = owner) => (await pay('get', `/period?${period}`, undefined, token).expect(200)).body;
    const line = async (memberId: string) => (await view()).people.find((p: any) => p.memberId === memberId);
    const set = (body: object, token = owner) => pay('put', '/premiums', body, token);
    const everythingOn = () => set({ rules: EVERYTHING, daysPerYear: 261 }).expect(200);
    const tick = (memberId: string, date: string, ticked = true, token = owner) => pay('put', '/overtime', { memberId, date, ticked }, token);
    const type = (memberId: string, what: string, employeeCentavos: number | null) =>
      pay('put', '/amounts', { memberId, from: FROM, to: TO, what, employeeCentavos });
    const lock = async () => pay('post', '/lock', { from: FROM, to: TO, fingerprint: (await view()).fingerprint });
    /** Everything that leaves the server about this period. */
    const all = async (more = '') => {
      const csv = async (kind: string) => (await pay('get', `/csv?kind=${kind}&${period}${more}`).expect(200)).text;
      const xlsx = await pay('get', `/xlsx?${period}${more}`).buffer(true).parse((res, done) => {
        const parts: Buffer[] = [];
        res.on('data', (c) => parts.push(c)).on('end', () => done(null, Buffer.concat(parts)));
      }).expect(200);
      return {
        period: (await pay('get', `/period?${period}`).expect(200)).text,
        people: await csv('people'), days: await csv('days'),
        xlsx: createHash('sha256').update(xlsx.body as Buffer).digest('hex'), xlsxBytes: (xlsx.body as Buffer).length,
      };
    };
    return { id: tenantId, branchId, owner, pay, tap, ana, ben, cara, dan, flo, plan, view, line, set, everythingOn, tick, type, lock, all };
  }

  /** Kind, days in the month, percent and pesos of each line, taken off below zero. */
  const short = (line: any) =>
    line.premiums.map((i: any) => [
      i.kind, i.days.map((d: string) => Number(d.slice(8))).join(), i.percent, i.centavos === null ? null : ((i.direction === 'ADD' ? 1 : -1) * i.centavos) / 100,
    ]);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
  }, 60000);
  afterEach(() => prisma.$executeRawUnsafe('TRUNCATE "HolidayList"'));
  afterAll(() => app.close());

  it('with everything off, all of it is byte for byte what it was before, whatever schedules and leave there are', async () => {
    const p = await makePlace((n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
    // With benefits and typed amounts too: they are worked out from the pay
    for (const [n, name, rule] of [
      [90, 'Meal', { kind: 'FIXED', employeeCentavos: 500_00, employerCentavos: 0 }],
      [91, 'Fund', { kind: 'PERCENT', employeeRate: 200, employerRate: 200, floorCentavos: null, capCentavos: null }],
    ] as const)
      await prisma.payBenefit.create({
        data: {
          id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, tenantId: p.id, name, direction: name === 'Meal' ? 'ADD' : 'TAKE', takes: 'EVERY',
          createdAt: at('2026-01-05', '00:00'), rules: { create: { startsIn: '2026-01', rule } } as any,
        },
      });
    await prisma.payAmount.create({
      data: {
        tenantId: p.id, memberId: p.cara, from: FROM, to: TO, what: 'missed', employeeCentavos: 640_00,
        typedById: 'x', typedByName: 'Test OWNER', typedAt: at('2026-12-01', '09:00'),
      },
    });
    const now = await p.all();
    if (process.env.DUMP_PAY) writeFileSync(process.env.DUMP_PAY, JSON.stringify(now, null, 1));
    const before = JSON.parse(readFileSync(process.env.DUMP_PAY || GOLDEN, 'utf8'));
    expect(now).toEqual(before);
    if (process.env.DUMP_PAY) return;

    await p.plan();
    expect(await p.all()).toEqual(before);
    // Settings without a switch, and one that was on and is off again
    await p.everythingOn();
    expect((await p.all()).period).not.toBe(before.period);
    await p.set({ rules: Object.fromEntries(Object.keys(EVERYTHING).map((r) => [r, false])), percentages: { night: 20_00 } }).expect(200);
    expect(await p.all()).toEqual(before);
  });

  it('everything on: hourly, daily and monthly pay, worked out by hand', async () => {
    const p = await makePlace();
    await p.plan();
    await p.everythingOn();
    for (const who of [p.ana, p.ben, p.cara]) await p.tick(who, NOV(18)).expect(200, { ticked: true });

    // Ana: 61.5 hours x 80 = 4,920. Overtime 2 x 80 x 25% = 40. Sick day 8 x 80 = 640. Half a day of leave 320.
    // Bonifacio Day: worked on Friday the 27th, so 8 x 80 = 640. In all 6,560
    const ana = await p.line(p.ana);
    expect([ana.basicCentavos, ana.grossCentavos]).toEqual([4_920_00, 6_560_00]);
    expect(short(ana)).toEqual([
      ['OVERTIME', '18', 25, 40], ['HOLIDAY_NOT_WORKED', '30', 100, 640], ['PAID_LEAVE', '20,24', 100, 960],
    ]);
    // Ben: 8 days x 640 = 5,120. Overtime 2 x 80 x 125% = 200. Sick day 640. The 24th is paid whole already.
    // Late 30 of 480 minutes: 40 off. Holiday 640. In all 6,560, the same as Ana
    const ben = await p.line(p.ben);
    expect([ben.basicCentavos, ben.grossCentavos]).toEqual([5_120_00, 6_560_00]);
    expect(short(ben)).toEqual([
      ['OVERTIME', '18', 125, 200], ['HOLIDAY_NOT_WORKED', '30', 100, 640], ['PAID_LEAVE', '20', 100, 640], ['LATE', '17', null, -40],
    ]);
    // Cara: half of 13,920 = 6,960. Overtime 200, late 40, absent on the 19th 640, own time on the 20th 640.
    // Her paid half day and the holiday are in the salary. In all 5,840
    const cara = await p.line(p.cara);
    expect([cara.basicCentavos, cara.grossCentavos, cara.netCentavos]).toEqual([6_960_00, 5_840_00, 5_840_00]);
    expect(short(cara)).toEqual([
      ['OVERTIME', '18', 125, 200], ['LATE', '17', null, -40], ['ABSENT', '19', null, -640], ['UNPAID_LEAVE', '20', null, -640],
    ]);
    // Taken off by themselves, so there is nothing left to type for days without taps
    expect(cara.missed).toBeNull();
  });

  it('night shifts, one into a holiday and two into a rest day', async () => {
    const p = await makePlace();
    await p.plan();
    await p.everythingOn();
    const dan = await p.line(p.dan);
    // 10 shifts x 640 = 6,400. An hour is 80.
    // Night 10%: 7 whole shifts (16 to 18, 22 to 25) of 8 hours, and 2 hours before midnight on the 19th, 26th and
    //   29th: 62 x 8 = 496. After midnight into Friday, a rest day, 13%: 2 x 6 x 10.40 = 124.80.
    //   Into Bonifacio Day, 20%: 6 x 16 = 96
    // Rest day 30%: 12 x 24 = 288. Holiday 100%: 6 x 80 = 480
    expect(short(dan)).toEqual([
      ['NIGHT', '16,17,18,19,22,23,24,25,26,29', 10, 496], ['NIGHT', '19,26', 13, 124.8], ['NIGHT', '29', 20, 96],
      ['REST_DAY', '19,26', 30, 288], ['REGULAR_HOLIDAY', '29', 100, 480],
    ]);
    expect([dan.basicCentavos, dan.grossCentavos]).toEqual([6_400_00, 7_884_80]);
    const holiday = dan.premiums.find((i: any) => i.kind === 'REGULAR_HOLIDAY');
    expect(holiday.parts).toEqual([
      { date: NOV(29), clockDate: NOV(30), minutes: 360, centavos: 480_00, how: expect.stringContaining('after midnight on Nov 30') },
    ]);
  });

  it('flexible hours on a fixed monthly pay: untouched by all of it', async () => {
    const p = await makePlace();
    await p.plan();
    const before = await p.line(p.flo);
    await p.everythingOn();
    await p.set({ overtimeByItself: true }).expect(200);
    expect(await p.line(p.flo)).toEqual(before);
    expect(before.netCentavos).toBe(10_000_00);
  });

  it('overtime: possible until ticked, back when unticked, by itself when the place says so', async () => {
    const p = await makePlace();
    await p.plan();
    expect((await p.tick(p.ben, NOV(18))).status).toBe(409); // overtime is off
    await p.set({ rules: { overtime: true } }).expect(200);
    const seen = async () => {
      const line = await p.line(p.ben);
      return [line.grossCentavos, ...line.overtime.map((o: any) => [o.date, o.minutes, o.counts, o.addsCentavos, o.ticked?.by ?? null])];
    };
    expect(await seen()).toEqual([5_120_00, [NOV(18), 120, false, 200_00, null]]);
    expect((await p.tick(p.ben, NOV(17))).body.message).toBe('There is no overtime on that day');
    expect((await p.tick(randomUUID(), NOV(18))).status).toBe(404);
    await p.tick(p.ben, NOV(18)).expect(200);
    expect(await seen()).toEqual([5_320_00, [NOV(18), 120, true, 200_00, 'Test OWNER']]);
    await p.tick(p.ben, NOV(18), false).expect(200, { ticked: false });
    expect(await seen()).toEqual([5_120_00, [NOV(18), 120, false, 200_00, null]]);
    await p.set({ overtimeByItself: true }).expect(200);
    expect(await seen()).toEqual([5_320_00, [NOV(18), 120, true, 200_00, null]]);
    expect((await p.tick(p.ben, NOV(18))).status).toBe(409); // nothing to tick
  });

  it('a tick is for the hours that were there: other hours have to be ticked again', async () => {
    const p = await makePlace();
    await p.plan();
    await p.set({ rules: { overtime: true } }).expect(200);
    await p.tick(p.ben, NOV(18)).expect(200);
    await prisma.event.updateMany({ where: { memberId: p.ben, createdAt: at(NOV(18), '19:00') }, data: { createdAt: at(NOV(18), '21:00') } });
    const line = await p.line(p.ben);
    expect(line.overtime).toEqual([
      { date: NOV(18), minutes: 240, counts: false, addsCentavos: 400_00, ticked: null, before: { minutes: 120, by: 'Test OWNER', at: expect.any(String) } },
    ]);
    expect(line.grossCentavos).toBe(5_120_00);
  });

  it('each line can be typed and put back, counts for the benefits, and never holds up locking', async () => {
    const p = await makePlace();
    await p.plan();
    await p.everythingOn();
    await p.pay('post', '/benefits', { name: 'Fund', direction: 'TAKE', takes: 'EVERY', startsIn: '2026-01', rule: { kind: 'PERCENT', employeeRate: 1000, employerRate: 0, floorCentavos: null, capCentavos: null } }).expect(201);
    const fund = async () => {
      const l = await p.line(p.dan);
      return [l.grossCentavos, l.items[0].employeeCentavos, l.netCentavos];
    };
    // 10% of everything he earned
    expect(await fund()).toEqual([7_884_80, 788_48, 7_096_32]);
    await p.type(p.dan, 'premium:REGULAR_HOLIDAY:100', 600_00).expect(200, { typed: true });
    expect(await fund()).toEqual([8_004_80, 800_48, 7_204_32]);
    const item = (await p.line(p.dan)).premiums.find((i: any) => i.kind === 'REGULAR_HOLIDAY');
    expect(item).toMatchObject({ centavos: 600_00, calculatedCentavos: 480_00, typed: { by: 'Test OWNER' }, missing: false });
    await p.type(p.dan, item.key, null).expect(200, { typed: false });
    expect(await fund()).toEqual([7_884_80, 788_48, 7_096_32]);
    expect((await p.type(p.dan, 'premium:OVERTIME:125', 1_00)).status).toBe(404); // he has none

    // A salary without working days per year: every line about it is asked for
    await p.set({ daysPerYear: null }).expect(200);
    const view = await p.view();
    const cara = view.people.find((l: any) => l.memberId === p.cara);
    expect(short(cara)).toEqual([
      ['HOLIDAY_NOT_WORKED', '30', null, null], ['LATE', '17', null, null], ['ABSENT', '19', null, null], ['UNPAID_LEAVE', '20', null, null],
    ]);
    expect(cara.premiums[2]).toMatchObject({ missing: true, note: expect.stringContaining('working days per year'), key: `premium:ABSENT:${NOV(19)}:${NOV(19)}` });
    expect(view.notices.join()).toContain('Absent for 1 person');
    expect([view.problems, view.totals.amountsMissing]).toEqual([[], 4]);
    await p.type(p.cara, cara.premiums[2].key, 600_00).expect(200);
    expect((await p.line(p.cara)).grossCentavos).toBe(6_360_00);
    const locked = (await p.lock()).body;
    expect(locked.record.status).toBe('APPROVED');
    expect(locked.notices.join()).toContain('Locked without');
    expect((await p.type(p.cara, cara.premiums[2].key, 1_00)).status).toBe(409);
  });

  it('an amount typed for a line that is gone is not used, and it says so', async () => {
    const p = await makePlace();
    await p.plan();
    await p.everythingOn();
    await p.tick(p.ben, NOV(18)).expect(200);
    await p.type(p.ben, 'premium:OVERTIME:125', 300_00).expect(200);
    expect((await p.line(p.ben)).grossCentavos).toBe(6_660_00);
    await p.tick(p.ben, NOV(18), false).expect(200);
    const ben = await p.line(p.ben);
    expect(ben.grossCentavos).toBe(6_360_00);
    expect(ben.notes).toContain('₱300.00 typed for Overtime (125%) is not used: that line is not here any more. Check the amounts.');
  });

  it('worked only outside the schedule, and a missing tap out: asked, never taken off by itself', async () => {
    const p = await makePlace();
    await p.plan();
    await p.everythingOn();
    await p.tap(p.cara, NOV(19), '18:00', '22:00');
    await prisma.event.deleteMany({ where: { memberId: p.cara, createdAt: at(NOV(17), '17:00') } });
    const cara = await p.line(p.cara);
    expect(short(cara)).toEqual([['LATE', '17', null, null], ['LATE', '19', null, null], ['UNPAID_LEAVE', '20', null, -640]]);
    expect(cara.premiums.map((i: any) => i.note)).toEqual([
      expect.stringContaining('tap out is missing'), expect.stringContaining('not during their schedule'), null,
    ]);
    expect(cara.overtime.map((o: any) => o.date)).toEqual([NOV(18)]);
  });

  it('late, absent and unpaid leave never take more than the pay', async () => {
    const p = await makePlace();
    await p.plan();
    await p.everythingOn();
    await prisma.event.deleteMany({ where: { memberId: p.cara } });
    await prisma.leaveDay.deleteMany({ where: { memberId: p.cara } });
    // 10 working days x 640 = 6,400 of 6,960. With 200 days a year a day is 835.20: 8,352
    expect((await p.line(p.cara)).grossCentavos).toBe(560_00);
    await p.set({ daysPerYear: 200, covers: { restDays: false, specialDays: true, regularHolidays: true } }).expect(200);
    const cara = await p.line(p.cara);
    expect(short(cara)).toEqual([['ABSENT', '16,17,18,19,20,23,24,25,26,27', null, -8352], ['LIMIT', '', null, 1392]]);
    expect([cara.grossCentavos, cara.netCentavos]).toEqual([0, 0]);
  });

  it('an amount typed for days without taps is not taken off on top of absent days', async () => {
    const p = await makePlace();
    await p.plan();
    await p.type(p.cara, 'missed', 1_280_00).expect(200);
    expect((await p.line(p.cara)).grossCentavos).toBe(5_680_00);
    await p.set({ rules: { absent: true }, daysPerYear: 261 }).expect(200);
    const cara = await p.line(p.cara);
    expect([cara.grossCentavos, cara.missed]).toEqual([5_680_00, null]);
    expect(short(cara)).toEqual([['ABSENT', '19', null, -640], ['UNPAID_LEAVE', '20', null, -640]]);
    expect(cara.notes.join()).toContain('₱1,280.00 typed for days without taps is not used');
  });

  it('a locked period keeps every number when switches change; reopened, it follows them', async () => {
    const p = await makePlace();
    await p.plan();
    const { record } = (await p.lock()).body;
    const before = await p.all();
    await p.everythingOn();
    await p.set({ overtimeByItself: true }).expect(200);
    expect(await p.all()).toEqual(before);
    expect((await p.tick(p.ben, NOV(18), false)).status).toBe(409);

    await p.pay('post', `/records/${record.id}/reopen`, { reason: 'Overtime' }).expect(201);
    expect((await p.line(p.ben)).grossCentavos).toBe(6_560_00);
    const again = await p.lock();
    expect(again.body.record).toMatchObject({ version: 2, status: 'APPROVED' });
    const locked = await p.all();
    expect(JSON.parse(locked.period).people.find((l: any) => l.memberId === p.ben).premiums).toHaveLength(4);
    expect(JSON.parse(locked.period).notIncluded).toBe('Not included: tax, 13th month.');
    // Everything off again: this one keeps what it was locked with, and version 1 what it had
    await p.set({ rules: Object.fromEntries(Object.keys(EVERYTHING).map((r) => [r, false])) }).expect(200);
    expect(await p.all()).toEqual(locked);
    const first = (await p.pay('get', `/records/${record.id}`).expect(200)).body;
    expect(first.people).toEqual(JSON.parse(before.period).people);
    expect((await p.all(`&recordId=${record.id}`)).days).toBe(before.days.replace(/Locked, version 1/g, 'Reopened, version 1'));
  });

  it('is not locked with other numbers than were on the page', async () => {
    const p = await makePlace();
    await p.plan();
    await p.everythingOn();
    const { fingerprint } = await p.view();
    await p.tick(p.ben, NOV(18)).expect(200);
    expect((await p.pay('post', '/lock', { from: FROM, to: TO, fingerprint })).status).toBe(409);
    // Without a confirmed list nobody knows the holidays: it says so
    await prisma.$executeRawUnsafe('TRUNCATE "HolidayList"');
    expect((await p.view()).notices[0]).toContain('The holidays of 2026 are not confirmed yet');
  });

  it('CSV and Excel: a column for each kind, and a row for each day', async () => {
    const p = await makePlace();
    await p.plan();
    await p.everythingOn();
    await p.tick(p.ben, NOV(18)).expect(200);
    const csv = async (kind: string) => (await p.pay('get', `/csv?kind=${kind}&from=${FROM}&to=${TO}`).expect(200)).text.replace('\uFEFF', '').split('\r\n');
    const people = await csv('people');
    const cells = (row: string) => row.match(/("[^"]*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, ''));
    const head = cells(people[0]);
    const ben = cells(people.find((r) => r.startsWith('Ben'))!);
    const cell = (name: string) => ben[head.findIndex((h) => h.replace(/"/g, '').startsWith(name))];
    expect([cell('Overtime'), cell('Paid leave'), cell('Estimated gross'), cell('Net pay')]).toEqual(['200.00', '640.00', '6560.00', '6560.00']);
    const rows = await csv('premiums');
    expect(rows.find((r) => r.startsWith('Ben Sample,,Overtime'))).toContain(`Added,${NOV(18)},2.00,125%,200.00`);
    expect(rows.find((r) => r.startsWith('Ben Sample,,Late'))).toContain(`Taken,${NOV(17)},0.50,,40.00`);
    expect((await p.pay('get', `/xlsx?from=${FROM}&to=${TO}`).buffer(true).parse((res, done) => {
      let text = '';
      res.on('data', (c) => (text += c.toString('latin1'))).on('end', () => done(null, text));
    })).body).toContain('Overtime, holidays, leave');
  });

  describe('settings', () => {
    it('all off at the start; only what is sent changes; percentages never below the official ones', async () => {
      const p = await makePlace();
      const start = (await p.pay('get', '/premiums').expect(200)).body;
      expect(Object.values(start.rules)).toEqual(Array(9).fill(false));
      expect(start).toMatchObject({ overtimeByItself: false, needsDayBefore: true, percentages: {}, daysPerYear: null, covers: null, changed: null, official: { night: 1000 } });
      const saved = (await p.set({ rules: { night: true }, percentages: { night: 15_00 }, daysPerYear: 300, covers: { restDays: false, specialDays: null, regularHolidays: true } }).expect(200)).body;
      expect(saved).toMatchObject({
        rules: { night: true, overtime: false }, percentages: { night: 1500 }, daysPerYear: 300,
        covers: { restDays: false, specialDays: null, regularHolidays: true }, changed: { by: 'Test OWNER' },
      });
      expect((await p.set({ percentages: { night: 5_00 } })).body.message).toBe('The least by law is 10%');
      for (const body of [{ percentages: { nope: 1 } }, { percentages: { night: 'x' } }, { daysPerYear: 20 }, { rules: { night: 'yes' } }, { rules: { other: true } }])
        expect([body, (await p.set(body)).status]).toEqual([body, 400]);
      // Not a name of ours, but one every object has: nothing is saved
      expect((await p.set({ percentages: { toString: 1 } })).body.percentages).toEqual({ night: 1500 });
      // One of ours says itself what the salary covers
      expect((await p.set({ daysPerYear: 313, percentages: { night: null } }).expect(200)).body).toMatchObject({ covers: null, percentages: {}, rules: { night: true } });
    });

    it('for whoever may use Staff pay at this place, and nobody else', async () => {
      const p = await makePlace();
      await p.plan();
      await p.everythingOn();
      const routes: [Method, string, object?][] = [
        ['get', '/premiums'], ['put', '/premiums', { rules: { night: false } }],
        ['put', '/overtime', { memberId: p.ben, date: NOV(18), ticked: true }], ['get', `/csv?kind=premiums&from=${FROM}&to=${TO}`],
      ];
      for (const role of ['MANAGER', 'ACCOUNTANT', 'STAFF'] as const) {
        const token = await login(role, p.id);
        for (const [method, path, body] of routes) {
          const res = await p.pay(method, path, body, token);
          expect([role, path, res.status]).toEqual([role, path, 403]);
          expect(res.body.message).toContain('Access denied');
        }
      }
      for (const role of ['MANAGER', 'ACCOUNTANT'] as const) {
        const token = await login(role, p.id, true);
        for (const [method, path, body] of routes) await p.pay(method, path, body, token).expect(200);
        await p.set({ rules: { night: true } }).expect(200);
      }
      // Another place's owner, naming this one: only their own place
      const other = await makePlace();
      await p.pay('put', '/premiums', { rules: { late: true } }, other.owner).expect(200);
      expect((await other.pay('get', '/premiums')).body.rules).toMatchObject({ late: true, overtime: false });
      await other.set({ rules: { overtime: true } }).expect(200);
      expect((await p.tick(p.cara, NOV(18), true, other.owner)).status).toBe(404);
      expect(await prisma.payOvertimeTick.count({ where: { memberId: p.cara } })).toBe(0);
      expect((await p.pay('get', '/premiums')).body.rules).toMatchObject(EVERYTHING);
      expect((await p.pay('get', `/csv?kind=premiums&from=${FROM}&to=${TO}`, undefined, other.owner)).text).not.toContain(p.id);
    });
  });
});
