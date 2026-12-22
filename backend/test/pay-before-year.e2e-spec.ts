/**
 * 13th month and withholding tax are off until a place switches them on. Without them nothing may change: not the
 * numbers of an open period, not a period that was locked before there was any of it, not one locked now.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 *
 * pay-before-year.json is what the server at c7cf73d0d gave and wrote for the place below, before any of this was
 * built. Never make it again with newer code: DUMP_PAY=<file> writes one, to compare by hand.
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

const GOLDEN = join(__dirname, 'pay-before-year.json');
const FIRST = { from: '2026-11-01', to: '2026-11-15' };
const SECOND = { from: '2026-11-16', to: '2026-11-30' };
const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const TENANT = id(1);

describe('Staff pay without 13th month and tax (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: string;

  const pay = (method: 'get' | 'post' | 'put', path: string, body?: object) => {
    const req = request(app.getHttpServer())[method](`/api/v1/admin/staff-pay${path}`).set('Authorization', `Bearer ${owner}`);
    return body ? req.send(body) : req;
  };
  /** Everything that leaves the server about a period. */
  const all = async ({ from, to }: typeof FIRST) => {
    const period = `from=${from}&to=${to}`;
    const csv = async (kind: string) => (await pay('get', `/csv?kind=${kind}&${period}`).expect(200)).text;
    const xlsx = await pay('get', `/xlsx?${period}`).buffer(true).parse((res, done) => {
      const parts: Buffer[] = [];
      res.on('data', (c) => parts.push(c)).on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    return {
      period: (await pay('get', `/period?${period}`).expect(200)).text,
      people: await csv('people'), days: await csv('days'), premiums: await csv('premiums'),
      xlsx: createHash('sha256').update(xlsx.body as Buffer).digest('hex'),
    };
  };
  const lockFirst = async () => {
    const { fingerprint } = (await pay('get', `/period?from=${FIRST.from}&to=${FIRST.to}`).expect(200)).body;
    const { record } = (await pay('post', '/lock', { ...FIRST, fingerprint }).expect(201)).body;
    await prisma.payRecord.update({ where: { id: record.id }, data: { approvedAt: at('2026-11-16', '09:00'), approvedById: 'x' } });
  };
  const rows = async () => {
    const { lines, ...record } = await prisma.payRecord.findFirstOrThrow({ where: { tenantId: TENANT }, include: { lines: { orderBy: { memberId: 'asc' } } } });
    return JSON.parse(JSON.stringify({ record, lines }));
  };

  /** One by the hour, one by the day, one with a salary, one with a salary and flexible hours. SSS, two benefits of the place, typed amounts, overtime and lateness. */
  async function makePlace() {
    await prisma.tenant.create({
      data: {
        id: TENANT, name: 'Before', slug: 'before-year', category: 'GYM', placeType: 'gym',
        featureOverrides: { staffPay: true, staffHours: true }, billing: { create: newBillingRecord('gym') },
      },
    });
    const branchId = id(2);
    await prisma.branch.create({ data: { id: branchId, tenantId: TENANT, name: 'Main', isMainBranch: true } });
    owner = signLoginToken(
      await prisma.user.create({
        data: { firstName: 'Test', lastName: 'OWNER', email: `${randomUUID()}@example.test`, role: 'OWNER', tenantId: TENANT, emailVerified: true },
      }),
    );
    const people = [['Ana', 'HOUR', 80_00], ['Ben', 'DAY', 640_00], ['Cara', 'MONTH', 26_100_00], ['Flo', 'MONTH', 40_000_00]] as const;
    for (const [i, [firstName, unit, centavos]] of people.entries()) {
      const memberId = id(10 + i);
      await prisma.user.create({
        data: {
          id: memberId, firstName, lastName: 'Sample', role: 'CLIENT', tenantId: TENANT,
          gymMemberProfile: { create: { tenantId: TENANT, primaryBranchId: branchId, isStaff: true, joinedDate: at('2026-01-05', '00:00'), flexibleHours: firstName === 'Flo' } as any },
        },
      });
      await prisma.payRate.create({ data: { tenantId: TENANT, memberId, unit, centavos, startsOn: '2026-01-05', createdById: 'x' } });
      for (let day = 2; day <= 27; day++) {
        const date = `2026-11-${String(day).padStart(2, '0')}`;
        if ([0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()) || day === 12 + i) continue;
        const times = day === 5 ? ['08:40', '17:00'] : day === 18 ? ['08:00', '19:00'] : ['08:00', '17:00'];
        await prisma.event.createMany({ data: times.map((t) => ({ gymId: branchId, type: 'ACCESS_ALLOW', memberId, createdAt: at(date, t) })) });
      }
    }
    const office = { start: '08:00', end: '17:00', breakMinutes: 0 };
    const { id: scheduleId } = await prisma.workSchedule.create({
      data: { tenantId: TENANT, name: 'Office', versions: { create: { startsOn: '2000-01-01', days: [null, office, office, office, office, office, null], graceMinutes: 5 } } },
    });
    await prisma.workScheduleUse.create({ data: { tenantId: TENANT, scheduleId, startsOn: '2026-01-01' } });
    await prisma.payPremiumSettings.create({ data: { tenantId: TENANT, overtime: true, overtimeByItself: true, late: true, absent: true, daysPerYear: 261 } });
    const benefit = (n: number, data: object) =>
      prisma.payBenefit.create({ data: { id: id(n), tenantId: TENANT, createdAt: at('2026-01-05', `00:${n - 80}`), ...data } as any });
    await benefit(90, { name: 'SSS', official: 'sss', direction: 'TAKE', takes: 'SPLIT', countsAsPay: false });
    await benefit(91, { name: 'PhilHealth', official: 'philhealth', direction: 'TAKE', takes: 'LAST', countsAsPay: false });
    await benefit(92, { name: 'Meal', direction: 'ADD', takes: 'EVERY', rules: { create: { startsIn: '2026-01', rule: { kind: 'FIXED', employeeCentavos: 500_00, employerCentavos: 0 } } } });
    await benefit(93, { name: 'Fund', direction: 'TAKE', takes: 'EVERY', rules: { create: { startsIn: '2026-01', rule: { kind: 'PERCENT', employeeRate: 200, employerRate: 200, floorCentavos: null, capCentavos: null } } } });
    const typed = { tenantId: TENANT, typedById: 'x', typedByName: 'Test OWNER', typedAt: at('2026-11-16', '08:00') };
    await prisma.payAmount.create({ data: { ...typed, memberId: id(10), ...FIRST, what: id(93), employeeCentavos: 123_45 } });
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    await makePlace();
  }, 60000);
  afterAll(() => app.close());

  it('is byte for byte what it was, open, locked before, and locked now', async () => {
    if (process.env.DUMP_PAY) {
      const open = await all(FIRST);
      await lockFirst();
      writeFileSync(process.env.DUMP_PAY, JSON.stringify({ open, rows: await rows(), locked: await all(FIRST), second: await all(SECOND) }, null, 1));
      return;
    }
    const before = JSON.parse(readFileSync(GOLDEN, 'utf8'));
    expect(await all(FIRST)).toEqual(before.open);

    // Locked by the old server
    const { record, lines } = before.rows;
    await prisma.payRecord.create({ data: { ...record, lines: { createMany: { data: lines.map(({ recordId: _, ...l }: any) => l) } } } });
    expect(await all(FIRST)).toEqual(before.locked);
    expect(await all(SECOND)).toEqual(before.second);

    // Locked by this one: the same rows, but for their ids
    await prisma.payRecordLine.deleteMany({ where: { recordId: record.id } });
    await prisma.payRecord.delete({ where: { id: record.id } });
    await lockFirst();
    const withoutIds = ({ record: r, lines: l }: any) => ({ record: { ...r, id: '' }, lines: l.map((x: any) => ({ ...x, id: '', recordId: '' })) });
    expect(withoutIds(await rows())).toEqual(withoutIds(before.rows));
  });
});
