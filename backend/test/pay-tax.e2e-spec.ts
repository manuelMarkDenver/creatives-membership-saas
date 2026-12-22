/**
 * Withholding tax in Staff pay: what it goes by, what it asks, the check at the end of the year, and who may.
 * In 2025, so that December can be locked. Runs against a real Postgres: set DIRECT_URL to a throwaway database.
 *
 * By the table of 2023 to 2026, twice a month: 937.50 + 20% of what is over 16,667. On 25,000: 2,604.10.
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
const half = (month: string, last: number): { from: string; to: string }[] => [
  { from: `${month}-01`, to: `${month}-15` },
  { from: `${month}-16`, to: `${month}-${last}` },
];
const [OCT1, OCT2] = half('2025-10', 31);
const [NOV1, NOV2] = half('2025-11', 30);
const [DEC1, DEC2] = half('2025-12', 31);

describe('Withholding tax in Staff pay (e2e)', () => {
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

  /** Salaries with flexible hours, so nobody needs taps. */
  async function makePlace({ isOn = true, billing = {} }: { isOn?: boolean; billing?: object } = {}) {
    const { id } = await prisma.tenant.create({
      data: {
        name: 'Tax Test', slug: `tax-${randomUUID()}`, category: 'GYM', placeType: 'office', featureOverrides: { staffPay: true },
        billing: { create: { ...newBillingRecord('office'), ...billing } },
        branches: { create: { name: 'Main', isMainBranch: true } },
      },
    });
    const branch = await prisma.branch.findFirstOrThrow({ where: { tenantId: id } });
    const owner = await login('OWNER', id);
    const pay = (method: Method, path = '', body?: object, token = owner) => http(token, method, `/admin/staff-pay${path}`, body, id);
    const person = async (firstName: string, startsOn: string, { centavos = 50_000_00, unit = 'MONTH', ...more }: any = {}) => {
      const { id: memberId } = await prisma.user.create({
        data: {
          firstName, lastName: 'Sample', role: 'CLIENT', tenantId: id,
          gymMemberProfile: { create: { tenantId: id, primaryBranchId: branch.id, joinedDate: at(startsOn), flexibleHours: unit === 'MONTH', ...more } },
        },
      });
      await prisma.payRate.create({ data: { tenantId: id, memberId, unit, centavos, startsOn: '2020-01-01', createdById: 'x' } });
      return memberId;
    };
    const view = async ({ from, to }: typeof OCT1) => (await pay('get', `/period?from=${from}&to=${to}`).expect(200)).body;
    const line = async (memberId: string, period = OCT1) => (await view(period)).people.find((p: any) => p.memberId === memberId);
    const tax = async (memberId: string, period = OCT1) => (await line(memberId, period)).items.find((i: any) => i.benefitId === 'tax');
    const lock = async (period: typeof OCT1) =>
      (await pay('post', '/lock', { ...period, fingerprint: (await view(period)).fingerprint }).expect(201)).body.record.id as string;
    const type = (memberId: string, period: typeof OCT1, what: string, employeeCentavos: number | null) =>
      pay('put', '/amounts', { memberId, ...period, what, employeeCentavos });
    const answer = (memberId: string, body: object, year = 2025) => pay('put', '/tax/people', { memberId, year, ...body }).expect(200);
    const official = async (key: string) => {
      const list = (await pay('put', '/benefits/official', { official: key, isOn: true }).expect(200)).body;
      return list.find((b: any) => b.official === key).id as string;
    };
    if (isOn) await pay('put', '/tax/switch', { isOn: true }).expect(200);
    return { id, branchId: branch.id, owner, pay, person, view, line, tax, lock, type, answer, official };
  }
  const ORDINARY = { minimumWage: false, earlierEmployer: false };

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

  it('asks until it is answered, uses the shares of this payday, typed ones too, and is in the net pay once', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2025-10-01');
    expect(await p.tax(ana)).toMatchObject({ employeeCentavos: null, missing: ['employee'], note: expect.stringContaining('minimum wage') });
    expect((await p.line(ana)).tax).toMatchObject({ asks: 'PERSON', taxableCentavos: null, paidOn: OCT1.to });
    expect((await p.view(OCT1)).notices.join()).toContain('Withholding tax for 1 person');
    await p.answer(ana, { minimumWage: false });
    // Started this year: somebody else may have paid them before
    expect((await p.tax(ana)).note).toContain('another employer');
    await p.answer(ana, { earlierEmployer: false });
    expect(await p.tax(ana)).toMatchObject({ employeeCentavos: 2_604_10, missing: [], rule: { source: expect.stringContaining('bir.gov.ph') } });

    const sss = await p.official('sss');
    await p.type(ana, OCT1, sss, 1_000_00).expect(200);
    // 24,000: 937.50 + 20% of 7,333
    expect((await p.tax(ana)).employeeCentavos).toBe(2_404_10);
    const line = await p.line(ana);
    expect([line.grossCentavos, line.deductionsCentavos, line.netCentavos]).toEqual([25_000_00, 3_404_10, 21_595_90]);
    expect((await p.view(OCT1)).notIncluded).toBe('Not included: overtime, night and holiday pay, 13th month.');
    // A loan doesn't lower it
    const list = (await p.pay('post', '/benefits', { name: 'Loan', direction: 'TAKE', takes: 'EVERY' }).expect(201)).body;
    await p.type(ana, OCT1, list.find((b: any) => b.name === 'Loan').id, 500_00).expect(200);
    expect((await p.tax(ana)).employeeCentavos).toBe(2_404_10);

    // Typed by hand, also given back; nothing else can be below zero
    await p.type(ana, OCT1, 'tax', -100_00).expect(200);
    expect(await p.tax(ana)).toMatchObject({ employeeCentavos: -100_00, calculated: { employee: 2_404_10 }, typed: { by: 'Test OWNER' } });
    expect((await p.line(ana)).netCentavos).toBe(23_600_00);
    for (const what of [sss, 'missed']) expect((await p.type(ana, OCT1, what, -1)).status).toBe(400);
    await p.type(ana, OCT1, 'tax', null).expect(200);

    // Minimum wage: nothing, from that answer's day on
    await p.answer(ana, { minimumWage: true, startsOn: '2025-10-16' });
    expect([(await p.tax(ana)).employeeCentavos, (await p.tax(ana, OCT2)).employeeCentavos]).toEqual([2_404_10, 0]);

    await p.pay('put', '/tax/switch', { isOn: false }).expect(200);
    expect(await p.tax(ana)).toBeUndefined();
    expect((await p.type(ana, OCT1, 'tax', 1)).status).toBe(404);
  });

  it('a share nobody knows, and an addition nobody said anything about, are asked for', async () => {
    const p = await makePlace();
    const ben = await p.person('Ben', '2025-10-01', { unit: 'DAY', centavos: 2_500_00 });
    for (let day = 1; day <= 10; day++)
      for (const time of ['08:00', '17:00'])
        await prisma.event.create({ data: { gymId: p.branchId, type: 'ACCESS_ALLOW', memberId: ben, createdAt: at(`2025-10-${String(day).padStart(2, '0')}`, time) } });
    await p.answer(ben, ORDINARY);
    expect((await p.tax(ben)).employeeCentavos).toBe(2_604_10);
    // PhilHealth of someone without a salary is typed
    const philhealth = await p.official('philhealth');
    await p.pay('put', `/benefits/${philhealth}`, { takes: 'SPLIT' }).expect(200);
    expect(await p.tax(ben)).toMatchObject({ employeeCentavos: null, note: 'PhilHealth has no amount yet. Type that first.' });
    await p.type(ben, OCT1, philhealth, 1_000_00).expect(200);
    expect((await p.tax(ben)).employeeCentavos).toBe(2_404_10);

    const rule = { kind: 'FIXED', employeeCentavos: 2_000_00, employerCentavos: 0 };
    const list = (await p.pay('post', '/benefits', { name: 'Rice', direction: 'ADD', takes: 'EVERY', startsIn: '2025-01', rule }).expect(201)).body;
    const { id, tax } = list.find((b: any) => b.name === 'Rice');
    expect(tax).toBeNull();
    expect(await p.tax(ben)).toMatchObject({ employeeCentavos: null, note: 'Say whether Rice is taxed.' });
    expect((await p.line(ben)).tax.asks).toBe('ADDITIONS');
    const as = async (kind: string) => {
      await p.pay('put', `/benefits/${id}`, { tax: kind }).expect(200);
      return (await p.tax(ben)).employeeCentavos;
    };
    expect([await as('FREE'), await as('REGULAR'), await as('BENEFIT')]).toEqual([2_404_10, 2_804_10, 2_404_10]);
  });

  it('December settles the year from locked periods; what changes after that is said, and a locked period never changes', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2025-10-01');
    await p.answer(ana, ORDINARY);
    for (const period of [OCT1, OCT2, NOV1]) await p.lock(period);
    const nov2 = await p.lock(NOV2);
    const first = await p.view(OCT1);
    // One payday is not locked: the year isn't known
    expect((await p.tax(ana, DEC2)).note).toContain("isn't known for December 2025");
    expect((await p.tax(ana, DEC2)).employeeCentavos).toBeNull();
    await p.lock(DEC1);
    // 6 x 25,000 = 150,000 is under 250,000, so the 5 x 2,604.10 comes back
    expect(await p.tax(ana, DEC2)).toMatchObject({ employeeCentavos: -13_020_50, short: expect.stringContaining('₱13,020.50 taken before') });
    expect(await p.line(ana, DEC2)).toMatchObject({ netCentavos: 38_020_50, tax: { method: 'YEAR_END' } });
    await p.lock(DEC2);
    const locked = await p.view(DEC2);
    expect(locked.notices).toEqual([]);

    await p.answer(ana, { minimumWage: true });
    expect(await p.view(OCT1)).toEqual(first);
    await p.pay('post', `/records/${nov2}/reopen`, { reason: 'x' }).expect(201);
    const now = await p.view(DEC2);
    expect(now.people).toEqual(locked.people);
    expect(now.notices.join()).toContain('The tax may be off: reopen this period');
  });

  it('someone who was here before: the year before Tap1k is typed, and counts in December', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2024-02-01');
    await p.answer(ana, { minimumWage: false });
    expect(await p.tax(ana)).toMatchObject({ employeeCentavos: null, note: expect.stringContaining('this year before Oct 1') });
    expect((await p.line(ana)).tax.gap).toEqual({ from: '2025-01-01', day: '2025-10-01' });
    const before = { day: '2025-10-01', taxableCentavos: 450_000_00, withheldCentavos: 46_873_80, benefitsCentavos: 0 };
    await p.answer(ana, { before });
    for (const period of [OCT1, OCT2, NOV1, NOV2, DEC1]) {
      expect((await p.tax(ana, period)).employeeCentavos).toBe(2_604_10);
      await p.lock(period);
    }
    // 600,000 for the year: 22,500 + 20% of 200,000 = 62,500, less 23 x 2,604.10
    expect((await p.tax(ana, DEC2)).employeeCentavos).toBe(2_605_70);
    // An earlier period is locked after all: what was typed has it in it, so it is asked again
    await p.lock({ from: '2025-09-16', to: '2025-09-30' }).catch(() => undefined);
    await p.type(ana, { from: '2025-09-16', to: '2025-09-30' }, 'tax', 2_604_10);
    expect((await p.tax(ana, DEC2)).note).toContain('this year before Sep 16');
  });

  it('13th month over the yearly limit is taxed in December, once', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2024-02-01', { centavos: 200_000_00 });
    // 100,000 a half: 16,770.70 + 30% of 16,667 = 21,770.80
    await p.answer(ana, { minimumWage: false, before: { day: '2025-10-01', taxableCentavos: 1_800_000_00, withheldCentavos: 18 * 21_770_80, benefitsCentavos: 0 } });
    for (const period of [OCT1, OCT2, NOV1, NOV2, DEC1]) await p.lock(period);
    expect((await p.tax(ana, DEC2)).note).toContain('Lock its payment first');
    await p.pay('put', '/thirteenth/switch', { isOn: true }).expect(200);
    await p.pay('put', '/thirteenth/amounts', { year: 2025, memberId: ana, centavos: 200_000_00 }).expect(200);
    const { fingerprint, notIncluded } = (await p.pay('get', '/thirteenth?year=2025').expect(200)).body;
    expect(notIncluded).toContain('counted on the last payday of the year');
    await p.pay('post', '/thirteenth/lock', { year: 2025, paidOn: '2025-12-20', fingerprint }).expect(201);
    // 2,400,000 + 110,000 over the limit: 402,500 + 30% of 510,000 = 555,500, less 23 x 21,770.80
    expect((await p.tax(ana, DEC2)).employeeCentavos).toBe(54_771_60);
  });

  it('goes by the pay day: December paid in January is the next year; a year without a confirmed table is typed', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2025-10-01');
    await p.answer(ana, ORDINARY);
    for (const period of [OCT1, OCT2, NOV1, NOV2]) await p.lock(period);
    expect((await p.pay('put', '/tax/payday', { ...DEC2, paidOn: '2025-12-01' })).status).toBe(400);
    await p.pay('put', '/tax/payday', { ...DEC2, paidOn: '2026-01-05' }).expect(200);
    // So December 1 to 15 is the last payday of 2025: 125,000 for the year, 4 x 2,604.10 back
    expect((await p.tax(ana, DEC1)).employeeCentavos).toBe(-10_416_40);
    await p.lock(DEC1);
    // And this one is the first of 2026. Here since before that year
    expect(await p.line(ana, DEC2)).toMatchObject({ tax: { method: 'TABLE', paidOn: '2026-01-05', gap: null } });
    expect((await p.tax(ana, DEC2)).employeeCentavos).toBe(2_604_10);
    const { fingerprint } = await p.view(DEC2);
    await p.pay('put', '/tax/payday', { ...DEC2, paidOn: '2025-12-31' }).expect(200);
    expect((await p.pay('post', '/lock', { ...DEC2, fingerprint })).status).toBe(409); // not what was on the page
    await p.pay('put', '/tax/payday', { ...DEC2, paidOn: '2026-01-05' }).expect(200);
    await p.lock(DEC2);
    expect((await p.pay('put', '/tax/payday', { ...DEC2, paidOn: '2026-01-06' })).status).toBe(409);
    expect((await p.view(DEC2)).paidOn).toBe('2026-01-05');

    const jan = await p.tax(ana, { from: '2028-01-01', to: '2028-01-15' });
    expect(jan).toMatchObject({ employeeCentavos: null, missing: ['employee'], note: 'Tap1k has not confirmed the 2028 tax table yet. Type the amount.' });
  });

  it('someone who leaves is settled with their last pay; an employer before this one has to be typed first', async () => {
    const p = await makePlace();
    const left = await p.person('Left', '2025-10-01', { endedOn: '2025-10-31' });
    await p.answer(left, { minimumWage: false, earlierEmployer: true });
    expect((await p.tax(left)).note).toContain('Type that first');
    const other = { taxableCentavos: 200_000_00, withheldCentavos: 5_000_00, benefitsCentavos: 0, months: 4 };
    await p.answer(left, { other });
    // By the year so far: 225,000 over 9 halves is 25,000 each: 9 x 2,604.10 less 5,000
    expect(await p.line(left)).toMatchObject({ tax: { method: 'CUMULATIVE' } });
    expect((await p.tax(left)).employeeCentavos).toBe(18_436_90);
    await p.lock(OCT1);
    // 250,000 for the year is free, so all that was taken comes back, by the other employer too (RR 11-2018: the last one settles the year)
    expect(await p.tax(left, OCT2)).toMatchObject({ employeeCentavos: -23_436_90 });
  });

  it('CSV and Excel have it, with the pay day', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2025-10-01');
    await p.answer(ana, ORDINARY);
    const [head, row] = (await p.pay('get', `/csv?kind=people&from=${OCT1.from}&to=${OCT1.to}`).expect(200)).text.split('\r\n');
    expect(head).toContain('"Withholding tax, taken (PHP)",Pay day,Taxed pay (PHP),Additions (PHP)');
    expect(row).toContain(',2604.10,2025-10-15,25000.00,0.00,2604.10,22395.90,');
  });

  it('for whoever may use Staff pay at this place; a super admin only looks; a stopped place changes nothing', async () => {
    const p = await makePlace();
    const ana = await p.person('Ana', '2025-10-01');
    const look: [Method, string] = ['get', '/tax?year=2025'];
    const changes: [Method, string, object][] = [
      ['put', '/tax/switch', { isOn: true }], ['put', '/tax/people', { year: 2025, memberId: ana, ...ORDINARY }], ['put', '/tax/payday', { ...OCT1, paidOn: '2025-10-16' }],
    ];
    for (const role of ['MANAGER', 'ACCOUNTANT', 'STAFF', 'CLIENT'] as const) {
      const token = await login(role, p.id);
      for (const [method, path, body] of [look, ...changes] as [Method, string, object?][])
        expect([role, path, (await p.pay(method, path, body, token)).status]).toEqual([role, path, 403]);
    }
    const viewAs = (await http(admin, 'post', '/admin/view-as', { tenantId: p.id }).expect(201)).body.token;
    for (const token of [admin, viewAs]) {
      await p.pay(...look, undefined, token).expect(200);
      for (const [method, path, body] of changes) expect([path, (await p.pay(method, path, body, token)).status]).toEqual([path, 403]);
    }
    await http(viewAs, 'post', '/admin/view-as/full-access', { reason: 'Helping the owner' }).expect(200);
    const accountant = await login('ACCOUNTANT', p.id, true);
    for (const token of [viewAs, accountant]) for (const [method, path, body] of changes) await p.pay(method, path, body, token).expect(200);

    // Another place's owner, naming this one: only their own place
    const other = await makePlace();
    expect((await p.pay(...look, undefined, other.owner).expect(200)).body.people).toEqual([]);
    expect((await p.pay('put', '/tax/people', { year: 2025, memberId: ana, minimumWage: true }, other.owner)).status).toBe(404);
    expect(await prisma.payTaxWage.findMany({ where: { memberId: ana } })).toMatchObject([{ minimumWage: false }]);

    const terminal = await app.get(TerminalsService).createTerminal({ tenantId: p.id, branchId: p.branchId, name: 'Front' });
    const headers = { 'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'), 'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64') };
    await request(app.getHttpServer()).get('/api/v1/admin/staff-pay/tax?year=2025').set(headers).expect(401);

    const today = manilaDay(new Date());
    const stopped = await makePlace({ isOn: false, billing: { trialEndsOn: null, periodStart: toDbDate(addDays(today, -60)), periodEnd: toDbDate(addDays(today, -30)) } });
    await stopped.pay(...look).expect(200);
    for (const [method, path, body] of changes) {
      const res = await stopped.pay(method, path, body);
      expect([path, res.status >= 400, res.body.message]).toEqual([path, true, expect.stringMatching(/plan/i)]);
    }
  });
});
