/**
 * The official rates: who may touch them, drafts that never count, confirming, what can't be changed again,
 * and the weekly look at the official pages against a stand-in on this computer.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { gzipSync } from 'zlib';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { OfficialRatesService } from '../src/modules/official-rates/official-rates.service';
import { PageReader, readPage } from '../src/modules/official-rates/page-reader';
import { FIRST_NUMBERS } from '../src/modules/official-rates/rate-numbers';
import { RatePagesService } from '../src/modules/official-rates/rate-pages.service';
import { OFFICIAL_BENEFITS } from '../src/modules/pay/contribution-tables';
import { fakeOfficialSite, HOST, type FakeOfficialSite } from './fake-official-site';

type Method = 'get' | 'post' | 'put' | 'delete';
const DAY = 24 * 3600e3;
const year = Number(new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 4));
const NEXT = year + 1;
const BIG = '<p>Circular on contributions for employers and employees</p>';

let site: FakeOfficialSite;
beforeAll(async () => {
  site = await fakeOfficialSite();
});
afterAll(() => site.close());

describe('Opening an address someone typed', () => {
  const at = (path: string) => `https://${HOST}${path}`;
  const problem = (path: string, reach = site.reach) =>
    readPage(path.startsWith('https') ? path : at(path), reach).then(
      () => 'read it',
      (e: Error) => e.message,
    );

  it('reads a page, plain or packed, and says honestly what it is', async () => {
    site.html('/ok', BIG);
    expect(await readPage(at('/ok'), site.reach)).toEqual(['Circular on contributions for employers and employees']);
    site.on('/gzip', (_q, r) => r.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(gzipSync(BIG)));
    expect(await readPage(at('/gzip'), site.reach)).toHaveLength(1);
    const agent = site.asked[0].headers['user-agent']!;
    expect(agent).toBe('OfficialRatesCheck/1.0 (automated weekly check)');
    expect(agent).not.toMatch(/mozilla|chrome|@|tap1k|tapik/i);
  });

  it('never connects to an address inside our network, also when the name has a good one too', async () => {
    const before = site.asked.length;
    const inside = (...ips: string[]) => ({
      ...site.reach, isAllowed: undefined, resolve: async () => ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    });
    for (const ips of [['127.0.0.1'], ['169.254.169.254'], ['10.0.0.5'], ['8.8.8.8', '127.0.0.1'], ['::1'], ['::ffff:127.0.0.1']]) {
      expect(await problem('/ok', inside(...ips))).toBe('It leads to an address that is not public');
    }
    expect(site.asked).toHaveLength(before);
  });

  it('asks for the name once and connects to the address it checked', async () => {
    let asked = 0;
    // A second question would get another answer
    const resolve = async () => [{ address: asked++ === 0 ? '127.0.0.1' : '169.254.169.254', family: 4 }];
    expect(await problem('/ok', { ...site.reach, resolve })).toBe('read it');
    expect(asked).toBe(1);
  });

  it('checks every redirect from the start, and follows only a few', async () => {
    const to = (path: string, location: string) => site.on(path, (_q, r) => r.writeHead(302, { location }).end());
    to('/r1', '/ok');
    expect(await problem('/r1')).toBe('read it');
    to('/plain', `http://${HOST}/ok`);
    expect(await problem('/plain')).toContain('https');
    to('/meta', 'https://169.254.169.254/latest/meta-data');
    expect(await problem('/meta')).toBe('The address must be a public website');
    to('/port', `https://${HOST}:5432/`);
    expect(await problem('/port')).toContain('port');
    to('/inside', 'https://inside.official.test/ok');
    const resolve = async (h: string) => [{ address: h.startsWith('inside') ? '10.0.0.5' : '127.0.0.1', family: 4 }];
    expect(await problem('/inside', { ...site.reach, resolve })).toBe('It leads to an address that is not public');
    to('/loop', '/loop');
    const before = site.asked.length;
    expect(await problem('/loop')).toContain('too often');
    expect(site.asked.length - before).toBe(4);
  });

  it('stops at too much or too slow, also when a small file unpacks into a big one', async () => {
    const limits = { ms: 600, bytes: 100_000 };
    site.html('/big', 'x'.repeat(200_000));
    expect(await problem('/big', { ...site.reach, limits })).toBe('It is too big');
    site.on('/bomb', (_q, r) =>
      r.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(50_000_000))));
    expect(await problem('/bomb', { ...site.reach, limits })).toBe('It is too big');
    site.on('/silent', () => {});
    expect(await problem('/silent', { ...site.reach, limits })).toBe('It took too long');
    site.on('/drip', (_q, r) => {
      r.writeHead(200, { 'content-type': 'text/html' });
      const t = setInterval(() => r.write('<p>a</p>'), 50);
      r.on('close', () => clearInterval(t));
    });
    expect(await problem('/drip', { ...site.reach, limits })).toBe('It took too long');
  });

  it('says what is wrong', async () => {
    expect(await problem('/nothing')).toBe('The page is gone (404)');
    site.html('/no', 'no', 403);
    expect(await problem('/no')).toBe('It turns programs away (403)');
    site.html('/robot', '<title>Just a moment...</title><p>Checking your browser before you continue</p>');
    expect(await problem('/robot')).toBe('It only shows a robot check');
    site.on('/zip', (_q, r) => r.writeHead(200, { 'content-type': 'application/zip' }).end('x'));
    expect(await problem('/zip')).toBe('It is not a page or a PDF');
    expect(await problem('/ok', { ...site.reach, ca: undefined })).toBe('Its security certificate is not right');
    expect(await problem('https://someone-else.test/ok')).toBe('Its security certificate is not right');
  });
});

describe('Official rates (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let rates: OfficialRatesService;
  let pages: RatePagesService;
  let admin: { id: string; token: string };

  const call = (method: Method, path: string, token = admin.token, body?: object) => {
    const req = request(app.getHttpServer())[method](`/api/v1/admin/official-rates${path}`).set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };
  async function login(role: Role, tenantId: string | null) {
    const user = await prisma.user.create({
      data: { firstName: role, lastName: 'Test', email: `${randomUUID()}@example.test`, role, tenantId, emailVerified: true, canManagePay: true },
    });
    return { id: user.id, token: signLoginToken(user) };
  }
  const draft = (over: object = {}) => ({
    benefit: 'philhealth', from: `${NEXT}-01`, through: `${NEXT}-12`, issuance: 'Circular 2026-0099', source: 'https://www.philhealth.gov.ph/x.pdf',
    numbers: { ...FIRST_NUMBERS.PHILHEALTH, employeeRate: 275, employerRate: 275 }, ...over,
  });
  const addDraft = async (over?: object) => (await call('post', '/drafts', undefined, draft(over)).expect(201)).body.id as string;
  const compare = async (id: string) => (await call('get', `/drafts/${id}/compare`).expect(200)).body;
  const confirm = async (id: string, seen?: string) =>
    call('post', `/drafts/${id}/confirm`, undefined, { seen: seen ?? (await compare(id)).seen, compared: true });
  const benefit = async (key: string) =>
    (await call('get', '').expect(200)).body.benefits.find((b: { key: string }) => b.key === key);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PageReader)
      .useValue({ read: (url: string) => readPage(url, site.reach) })
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    rates = app.get(OfficialRatesService);
    pages = app.get(RatePagesService);
    pages.pauseMs = 0;
    admin = await login('SUPER_ADMIN', null);
  }, 60000);
  afterAll(() => app.close());

  it('starts with the tested tables as confirmed, once', async () => {
    for (const key of ['sss', 'philhealth', 'pagibig'] as const) {
      expect(await rates.rulesFor(key)).toEqual(OFFICIAL_BENEFITS[key].rules);
    }
    await rates.onApplicationBootstrap();
    expect(await prisma.officialRate.count()).toBe(3);
  });

  it('only a super admin by their own sign-in gets in, not one viewing a place as its owner', async () => {
    const place = await prisma.tenant.create({
      data: { name: 'P', slug: `or-${randomUUID()}`, category: 'GYM', featureOverrides: { staffPay: true }, branches: { create: { name: 'Main' } } },
    });
    const viewing = async (full: boolean) => {
      const http = request(app.getHttpServer());
      const { token } = (await http.post('/api/v1/admin/view-as').set('Authorization', `Bearer ${admin.token}`).send({ tenantId: place.id }).expect(201)).body;
      if (full) await http.post('/api/v1/admin/view-as/full-access').set('Authorization', `Bearer ${token}`).send({ reason: 'Helping the owner' }).expect(200);
      return token as string;
    };
    const id = await addDraft();
    const routes: [Method, string, object?][] = [
      ['get', ''], ['get', '/notices'], ['post', '/drafts', draft()], ['put', `/drafts/${id}`, draft()], ['get', `/drafts/${id}/compare`],
      ['post', `/drafts/${id}/confirm`, { seen: 'x', compared: true }], ['delete', `/drafts/${id}`],
      ['post', '/sss/still-valid', { rateId: 'first-sss', through: `${NEXT}-12`, compared: true }],
      ['put', '/sss/page', { url: 'https://evil.example.com' }], ['post', '/sss/page/check'], ['post', '/sss/page/seen', {}],
    ];
    const tokens = [
      ...(await Promise.all((['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF', 'CLIENT'] as const).map((r) => login(r, place.id)))).map((l) => l.token),
      await viewing(true),
    ];
    for (const token of tokens) {
      for (const [method, path, body] of routes) {
        const res = await call(method, path, token, body);
        expect([path, res.status]).toEqual([path, 403]);
      }
    }
    await request(app.getHttpServer()).get('/api/v1/admin/official-rates').expect(401);
    expect(await prisma.officialRate.count({ where: { status: 'CONFIRMED' } })).toBe(3);
    expect((await prisma.officialRatePage.findMany()).every((p) => p.url.includes('.gov.ph'))).toBe(true);
    await call('delete', `/drafts/${id}`).expect(200);
  });

  describe('drafts and confirming', () => {
    it('takes the fields the page sends for each benefit', async () => {
      const { SSS, PHILHEALTH, PAGIBIG } = FIRST_NUMBERS;
      expect(Object.keys(PHILHEALTH).sort()).toEqual(['cap', 'employeeRate', 'employerRate', 'floor']);
      for (const over of [{}, { benefit: 'sss', numbers: SSS }, { benefit: 'pagibig', numbers: { ...PAGIBIG, lowPayUpTo: null, lowPayEmployeeRate: null } }]) {
        await call('delete', `/drafts/${await addDraft(over)}`).expect(200);
      }
    });

    it('refuses wrong drafts with a reason', async () => {
      const wrong: [string, object][] = [
        ['month', { from: '2027-13' }], ['order', { from: `${NEXT}-05`, through: `${NEXT}-01` }], ['too far', { through: `${NEXT + 1}-01` }],
        ['source', { source: 'http://www.philhealth.gov.ph' }], ['script', { source: 'javascript:alert(1)' }], ['no circular', { issuance: '  ' }],
        ['rate', { numbers: { ...FIRST_NUMBERS.PHILHEALTH, employeeRate: 2500 } }], ['benefit', { benefit: 'tax' }],
        ['another benefit', { benefit: 'sss' }], ['status', { status: 'CONFIRMED' }],
      ];
      for (const [name, over] of wrong) {
        const res = await call('post', '/drafts', undefined, draft(over));
        expect([name, res.status]).toEqual([name, 400]);
      }
      expect(await prisma.officialRate.count({ where: { status: 'DRAFT' } })).toBe(0);
    });

    it('a draft never counts; confirmed it does, and the old one ends before it', async () => {
      const id = await addDraft();
      expect(await rates.rulesFor('philhealth')).toHaveLength(1);
      const view = await compare(id);
      expect(view.lines.find((l: { name: string }) => l.name === 'Employee pays')).toEqual({ name: 'Employee pays', before: '2.5%', after: '2.75%', changed: true });
      expect(view.examples.find((e: { payCentavos: number }) => e.payCentavos === 25_000_00)).toMatchObject({
        before: { employeeCentavos: 625_00 }, after: { employeeCentavos: 687_50 }, big: false,
      });
      expect((await call('post', `/drafts/${id}/confirm`, undefined, { seen: view.seen, compared: false })).status).toBe(400);
      expect((await call('post', `/drafts/${id}/confirm`, undefined, { seen: view.seen })).status).toBe(400);
      expect((await confirm(id, 'something else')).status).toBe(409);
      expect(await rates.rulesFor('philhealth')).toHaveLength(1);
      expect((await confirm(id)).status).toBe(200);
      const [old, now] = await rates.rulesFor('philhealth');
      expect([old.from, old.through, now.from, now.through]).toEqual(['2025-01', '2026-12', `${NEXT}-01`, `${NEXT}-12`]);
      expect(now).toMatchObject({ kind: 'PERCENT', employeeRate: 275, issuance: 'Circular 2026-0099' });
      expect(await prisma.authEvent.findMany({ where: { type: 'OFFICIAL_RATE_CONFIRMED' } })).toMatchObject([{ userId: admin.id }]);
    });

    it('a confirmed one can no longer be changed, removed or confirmed again, not even in the database', async () => {
      const row = await prisma.officialRate.findFirstOrThrow({ where: { benefit: 'PHILHEALTH', fromMonth: `${NEXT}-01` } });
      await call('put', `/drafts/${row.id}`, undefined, draft()).expect(404);
      await call('delete', `/drafts/${row.id}`).expect(404);
      await call('post', `/drafts/${row.id}/confirm`, undefined, { seen: 'x', compared: true }).expect(404);
      const where = { id: row.id };
      await expect(prisma.officialRate.update({ where, data: { rule: { kind: 'PERCENT' } } })).rejects.toThrow('never changed');
      await expect(prisma.officialRate.update({ where, data: { fromMonth: '2025-01' } })).rejects.toThrow('never changed');
      await expect(prisma.officialRate.update({ where, data: { status: 'DRAFT' } })).rejects.toThrow('never changed');
      await expect(prisma.officialRate.update({ where, data: { throughMonth: `${NEXT}-01` } })).rejects.toThrow('never changed');
      await expect(prisma.officialRate.delete({ where })).rejects.toThrow('never deleted');
    });

    it('marks a typing mistake, and numbers changed after someone looked are not confirmed', async () => {
      const id = await addDraft({ benefit: 'pagibig', numbers: { ...FIRST_NUMBERS.PAGIBIG, cap: 100_000_00 } });
      const first = await compare(id);
      expect(first.examples.some((e: { big: boolean }) => e.big)).toBe(true);
      expect(first.warnings.join()).toContain('more than a quarter');
      const fixed = draft({ benefit: 'pagibig', numbers: { ...FIRST_NUMBERS.PAGIBIG, cap: 12_000_00 } });
      await call('put', `/drafts/${id}`, undefined, fixed).expect(200);
      expect((await confirm(id, first.seen)).status).toBe(409);
      await call('delete', `/drafts/${id}`).expect(200);
      expect(await rates.rulesFor('pagibig')).toEqual(OFFICIAL_BENEFITS.pagibig.rules);
    });

    it('the same numbers again are sent to "Still valid"; a gap and a past start are said', async () => {
      const same = await addDraft({ benefit: 'pagibig', numbers: FIRST_NUMBERS.PAGIBIG });
      expect((await compare(same)).blocked).toContain('Still valid');
      expect((await confirm(same)).status).toBe(400);
      await call('delete', `/drafts/${same}`).expect(200);
      const late = await addDraft({ benefit: 'pagibig', from: `${NEXT}-03`, numbers: { ...FIRST_NUMBERS.PAGIBIG, cap: 12_000_00 } });
      expect((await compare(late)).warnings.join()).toContain(`No rates are confirmed for January ${NEXT} to February ${NEXT}`);
      await call('delete', `/drafts/${late}`).expect(200);
      const past = await addDraft({ benefit: 'pagibig', from: '2026-10', numbers: { ...FIRST_NUMBERS.PAGIBIG, cap: 12_000_00 } });
      expect((await compare(past)).warnings.join()).toContain('Locked pay stays as it is');
      await call('delete', `/drafts/${past}`).expect(200);
    });

    it('a mistake that was confirmed is put right by a new one with the same start; both stay on record', async () => {
      const id = await addDraft({ issuance: 'Circular 2026-0099, corrected', numbers: { ...FIRST_NUMBERS.PHILHEALTH, employeeRate: 300, employerRate: 300 } });
      expect((await compare(id)).warnings.join()).toContain('replaces');
      expect((await confirm(id)).status).toBe(200);
      const rules = await rates.rulesFor('philhealth');
      expect(rules.map((r) => [r.from, 'employeeRate' in r && r.employeeRate])).toEqual([['2025-01', 250], [`${NEXT}-01`, 300]]);
      expect((await benefit('philhealth')).replaced).toHaveLength(1);
    });

    it('two confirming at the same moment: one wins', async () => {
      const id = await addDraft({ benefit: 'sss', from: `${NEXT}-06`, numbers: { ...FIRST_NUMBERS.SSS, employerRate: 1100 } });
      const { seen } = await compare(id);
      const both = await Promise.all([confirm(id, seen), confirm(id, seen)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
    });
  });

  describe('still valid', () => {
    it('moves the last month forward, never back, with who and when', async () => {
      const still = (over: object = {}) =>
        call('post', '/pagibig/still-valid', undefined, { rateId: 'first-pagibig', through: `${NEXT}-06`, compared: true, ...over });
      await still({ compared: false }).expect(400);
      await still({ through: `${NEXT + 1}-01` }).expect(400);
      await still({ through: '2026-11' }).expect(400);
      await still({ rateId: 'first-sss' }).expect(409);
      await still().expect(200);
      const [rule] = await rates.rulesFor('pagibig');
      expect(rule).toMatchObject({ from: '2024-02', through: `${NEXT}-06`, employeeRate: 200 });
      const { current } = await benefit('pagibig');
      expect(current).toMatchObject({ checkedBy: 'SUPER_ADMIN Test', note: null });
      await still({ through: `${NEXT}-05` }).expect(400);
      await call('post', '/tax/still-valid', undefined, { rateId: 'x', through: `${NEXT}-06`, compared: true }).expect(400);
    });

    it('each December asks for next year, and says when a month has no rates', async () => {
      const at = async (iso: string) => (await rates.coveredThrough(new Date(iso))).map((c) => c.through);
      // SSS has a gap before June, PhilHealth is confirmed for next year, Pag-IBIG through June
      expect(await at(`2026-12-01T00:00:00+08:00`)).toEqual(['2026-12', `${NEXT}-12`, `${NEXT}-06`]);
      expect(await at(`${NEXT}-01-01T00:00:00+08:00`)).toEqual([null, `${NEXT}-12`, `${NEXT}-06`]);
      expect(await at(`2026-12-31T23:59:00+08:00`)).toEqual(['2026-12', `${NEXT}-12`, `${NEXT}-06`]);
      const real = Date.now;
      const noticesAt = async (iso: string) => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setInterval', 'setTimeout', 'clearTimeout', 'clearInterval', 'queueMicrotask', 'performance', 'hrtime'], now: new Date(iso) });
        try {
          const token = signLoginToken((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })));
          return (await call('get', '/notices', token).expect(200)).body.notices.join('\n') as string;
        } finally {
          jest.useRealTimers();
        }
      };
      expect(await noticesAt('2026-11-30T12:00:00+08:00')).not.toContain('are not confirmed yet');
      const december = await noticesAt('2026-12-01T12:00:00+08:00');
      expect(december).toContain('SSS: the rates for 2027 are not confirmed yet.');
      expect(december).not.toContain('PhilHealth: the rates');
      expect(await noticesAt('2027-01-05T12:00:00+08:00')).toContain('SSS: no rates are confirmed for January 2027');
      expect(Date.now).toBe(real);
    });
  });

  describe('the weekly look', () => {
    const URL_ = `https://${HOST}/circulars`;
    let visits = 0;
    let title = 'Circular 2024-006 on contributions of employers and employees';
    const view = () => pages.view('sss');
    const later = (days: number) => new Date(Date.now() + days * DAY);

    beforeAll(async () => {
      site.html('/circulars', () => `<p>${title}</p><p>You are visitor number ${++visits} of this page</p>`);
      site.html('/robot2', '<title>Just a moment...</title>');
      // Only the first page is under test here
      await call('put', '/philhealth/page', undefined, { url: `https://${HOST}/quiet` }).expect(200);
      await call('put', '/pagibig/page', undefined, { url: `https://${HOST}/robot2` }).expect(200);
      site.html('/quiet', BIG);
    });

    it('takes only public https addresses', async () => {
      for (const url of ['http://www.sss.gov.ph', 'https://127.0.0.1', 'https://localhost', 'https://a:b@www.sss.gov.ph', 'file:///etc/passwd', 'x', '']) {
        await call('put', '/sss/page', undefined, { url }).expect(400);
      }
      await call('put', '/sss/page', undefined, { url: URL_ }).expect(200);
      expect(await prisma.authEvent.count({ where: { type: 'OFFICIAL_RATE_PAGE', userId: admin.id } })).toBe(3);
    });

    it('remembers the first reading, and is quiet while nothing changes', async () => {
      const before = await prisma.officialRate.findMany({ orderBy: { id: 'asc' } });
      await pages.checkDue(later(0));
      expect(await view()).toMatchObject({ needsLook: null, problem: null, added: [], removed: [] });
      const n = visits;
      await pages.checkDue(later(6.9)); // not due yet
      expect(visits).toBe(n);
      await pages.checkDue(later(7.1)); // visited twice, and the counter is no news
      expect(visits).toBe(n + 2);
      expect((await view()).needsLook).toBeNull();
      expect(await prisma.officialRate.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    });

    it('catches up after a long sleep, tells what changed, and changes no rate', async () => {
      const before = await rates.rulesFor('sss');
      title = 'Circular 2026-009 on contributions of employers and employees';
      await pages.checkDue(later(60));
      expect(await view()).toMatchObject({
        needsLook: 'CHANGED', added: [title], removed: ['Circular 2024-006 on contributions of employers and employees'],
      });
      expect((await call('get', '/notices').expect(200)).body.notices.join()).toContain('SSS: the official page changed');
      expect(await rates.rulesFor('sss')).toEqual(before);
    });

    it('stays news until someone looked, and only for what they saw', async () => {
      const { reading } = await view();
      title = 'Circular 2026-010 on contributions of employers and employees';
      await pages.checkDue(later(70));
      await call('post', '/sss/page/seen', undefined, { reading }).expect(409);
      await call('post', '/sss/page/seen', undefined, {}).expect(409);
      expect((await view()).needsLook).toBe('CHANGED');
      await call('post', '/sss/page/seen', undefined, { reading: (await view()).reading }).expect(200);
      expect(await view()).toMatchObject({ needsLook: null, lookedBy: 'SUPER_ADMIN Test' });
    });

    it('says when it cannot be read, asks a site that refuses no more often than weekly, and takes "checked by hand"', async () => {
      const hand = await pages.view('pagibig');
      expect(hand).toMatchObject({ needsLook: 'BY_HAND', problem: { refused: true } });
      expect((await call('get', '/notices')).body.notices.join()).toContain('Pag-IBIG: we could not read the official page. Please check it by hand.');
      const asked = () => site.asked.filter((a) => a.url === '/robot2').length;
      const n = asked();
      await pages.checkDue(later(72));
      expect(asked()).toBe(n);
      await call('post', '/pagibig/page/seen', undefined, {}).expect(200);
      expect((await pages.view('pagibig')).needsLook).toBeNull();
      expect((await pages.view('pagibig', later(31))).needsLook).toBe('BY_HAND');

      site.html('/circulars', 'down', 500);
      await pages.checkDue(later(80));
      expect(await view()).toMatchObject({ problem: { refused: false, text: 'The site has a problem (500)' } });
      site.html('/circulars', () => `<p>${title}</p>`);
      await pages.checkDue(later(81.1)); // a failure is tried again the next day
      expect(await view()).toMatchObject({ problem: null, needsLook: null });
    });

    it('two servers at once visit once; "Check now" not twice a minute', async () => {
      site.html('/circulars', () => (visits++, `<p>${title}</p>`));
      const n = visits;
      await Promise.all([pages.checkDue(later(100)), pages.checkDue(later(100))]);
      expect(visits).toBe(n + 2);
      await prisma.officialRatePage.updateMany({ data: { triedAt: null } });
      await call('post', '/sss/page/check').expect(200);
      await call('post', '/sss/page/check').expect(429);
    });

    it('an address changed during a check: the old page is not kept for the new one', async () => {
      await call('put', '/sss/page', undefined, { url: `https://${HOST}/slow` }).expect(200);
      let answer = () => {};
      const waiting = new Promise<void>((arrived) =>
        site.on('/slow', (_q, r) => {
          answer = () => r.writeHead(200, { 'content-type': 'text/html' }).end(BIG);
          arrived();
        }),
      );
      const check = pages.checkDue(later(200));
      await waiting;
      await call('put', '/sss/page', undefined, { url: URL_ }).expect(200);
      site.html('/slow', BIG);
      answer();
      await check;
      expect(await view()).toMatchObject({ url: URL_, readAt: null, reading: null });
    });
  });
});
