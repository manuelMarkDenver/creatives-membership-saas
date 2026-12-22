/**
 * The page with what waits for a decision: approving with one button (right, stale, failed check, wrong role),
 * the drafts made by themselves, and the weekly look at the list of proclamations against a stand-in.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { PageProblem, PageReader, readHtml, readPage } from '../src/modules/official-rates/page-reader';
import { FIRST_NUMBERS } from '../src/modules/official-rates/rate-numbers';
import { RatePagesService } from '../src/modules/official-rates/rate-pages.service';
import { HolidayWatchService } from '../src/modules/official-updates/holiday-watch.service';
import { OfficialUpdatesService } from '../src/modules/official-updates/official-updates.service';
import { HolidaysService } from '../src/modules/work-days/holidays.service';
import { fakeOfficialSite, HOST, type FakeOfficialSite } from './fake-official-site';

const DAY = 24 * 3600e3;
/** The lists we know are of 2026 and 2027, so these tests live in December 2026. */
const NOW = new Date('2026-12-22T04:00:00Z');
const later = (days: number) => new Date(NOW.getTime() + days * DAY);

describe('Official updates (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let updates: OfficialUpdatesService;
  let watch: HolidayWatchService;
  let holidays: HolidaysService;
  let site: FakeOfficialSite;
  let admin: { id: string; token: string };

  const call = (method: 'get' | 'post', path: string, body?: object, token = admin.token) => {
    const req = request(app.getHttpServer())[method](`/api/v1/admin/official-updates${path}`).set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };
  async function login(role: Role, tenantId: string | null) {
    const user = await prisma.user.create({
      data: { firstName: role, lastName: 'Test', email: `${randomUUID()}@example.test`, role, tenantId, emailVerified: true, canManagePay: true },
    });
    return { id: user.id, token: signLoginToken(user) };
  }
  const items = async (now = NOW) => (await updates.overview(now)).items;
  const item = async (title: string, now = NOW) => (await items(now)).find((i) => i.title === title)!;
  const states = (checks: { state: string }[]) => checks.map((c) => c.state);

  beforeAll(async () => {
    // Only the clock: "this year" must be the one the known lists are about
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'queueMicrotask', 'hrtime', 'performance'] });
    site = await fakeOfficialSite();
    const toStandIn = (url: string) => (url.startsWith('https://lawphil.net/') ? `https://${HOST}${new URL(url).pathname}` : url);
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PageReader)
      .useValue({ read: (url: string) => readPage(url, site.reach), html: (url: string) => readHtml(toStandIn(url), site.reach) })
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    [prisma, updates, watch, holidays] = [app.get(PrismaService), app.get(OfficialUpdatesService), app.get(HolidayWatchService), app.get(HolidaysService)];
    watch.pauseMs = 0;
    app.get(RatePagesService).pauseMs = 0;
    admin = await login('SUPER_ADMIN', null);
  }, 60000);
  afterAll(async () => {
    await app.close();
    await site.close();
    jest.useRealTimers();
  });

  describe('drafts made by themselves', () => {
    it('both known years are there, once, and no place uses them', async () => {
      await Promise.all([holidays.draftKnownYears(), holidays.draftKnownYears()]);
      const lists = await prisma.holidayList.findMany({ orderBy: { year: 'asc' } });
      expect(lists.map((l) => [l.year, l.status, (l.days as object[]).length])).toEqual([[2026, 'DRAFT', 21], [2027, 'DRAFT', 19]]);
    });

    it('follows the days we know until someone changes it, then leaves it alone', async () => {
      const [draft] = await prisma.holidayList.findMany({ where: { year: 2027 } });
      const at = new Date();
      await prisma.holidayList.update({ where: { id: draft.id }, data: { days: [], createdAt: at, updatedAt: at } }); // as from an older version
      await holidays.draftKnownYears();
      const [renewed] = await prisma.holidayList.findMany({ where: { year: 2027 } });
      expect(renewed.days).toHaveLength(19);

      const mine = (renewed.days as { name: string }[]).filter((d) => d.name !== 'Christmas Eve');
      jest.setSystemTime(NOW.getTime() + 1000);
      await holidays.changeDraft(renewed.id, { year: 2027, days: mine, issuance: renewed.issuance, source: renewed.source });
      await holidays.draftKnownYears();
      expect(await prisma.holidayList.findMany({ where: { year: 2027 } })).toMatchObject([{ id: renewed.id, days: mine }]);
    });
  });

  it('only a super admin by their own sign-in gets in, not one viewing a place as its owner', async () => {
    const place = await prisma.tenant.create({
      data: { name: 'P', slug: `ou-${randomUUID()}`, category: 'GYM', featureOverrides: { staffPay: true }, branches: { create: { name: 'Main' } } },
    });
    const http = request(app.getHttpServer());
    const view = (await http.post('/api/v1/admin/view-as').set('Authorization', `Bearer ${admin.token}`).send({ tenantId: place.id }).expect(201)).body.token;
    await http.post('/api/v1/admin/view-as/full-access').set('Authorization', `Bearer ${view}`).send({ reason: 'Helping the owner' }).expect(200);
    const { id, seen } = await item('Holidays of 2026');
    const tokens = [...(await Promise.all((['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF', 'CLIENT'] as const).map((r) => login(r, place.id)))).map((l) => l.token), view];
    for (const token of tokens) {
      await call('get', '', undefined, token).expect(403);
      for (const path of [`/holidays/${id}/approve`, `/rates/${id}/approve`, '/still-valid/sss/approve', '/proclamations/looked', '/proclamations/2026-1/looked'])
        expect([path, (await call('post', path, { seen }, token)).status]).toEqual([path, 403]);
    }
    await http.get('/api/v1/admin/official-updates').expect(401);
    expect(await prisma.holidayList.count({ where: { status: 'CONFIRMED' } })).toBe(0);
  });

  it('many opening the page at once on a new server: nobody gets an error', async () => {
    await prisma.officialRatePage.deleteMany();
    await prisma.holidayWatch.deleteMany();
    const answers = await Promise.all(Array.from({ length: 8 }, () => call('get', '')));
    expect(answers.map((a) => a.status)).toEqual(Array(8).fill(200));
    expect(await prisma.officialRatePage.count()).toBe(3);
  });

  describe('holidays', () => {
    it('a failed check: no code to approve with, and the button is refused with the real code too', async () => {
      const bad = await item('Holidays of 2027');
      expect(bad.seen).toBeNull();
      expect(states(bad.checks)).toContain('WARN');
      const { seen } = await holidays.compare(bad.id);
      const res = await call('post', `/holidays/${bad.id}/approve`, { seen }).expect(400);
      expect(res.body.message).toContain('A check did not pass');
      expect(await prisma.holidayList.count({ where: { status: 'CONFIRMED' } })).toBe(0);
      // Without the draft someone changed, the next start makes a good one again
      await holidays.removeDraft(bad.id);
      expect(await item('Holidays of 2027')).toMatchObject({ kind: 'NO_HOLIDAYS', seen: null });
      await holidays.draftKnownYears();
    });

    it('a code of something that changed since is refused', async () => {
      const { id, seen } = await item('Holidays of 2027');
      const row = await prisma.holidayList.findUniqueOrThrow({ where: { id } });
      const days = row.days as object[];
      const save = (d: object[]) => holidays.changeDraft(id, { year: 2027, days: d, issuance: row.issuance, source: row.source });
      await save([...days, { date: '2027-07-01', name: 'Made-up Day', kind: 'SPECIAL' }]);
      await call('post', `/holidays/${id}/approve`, { seen }).expect(409);
      await call('post', `/holidays/${id}/approve`, {}).expect(400);
      await save(days);
    });

    it('approves once, for every place, with who and when; then nothing waits', async () => {
      const list = await item('Holidays of 2027');
      expect(list).toMatchObject({ lines: ['19 days: 10 regular holidays, 8 special days, 1 with work.'], source: { name: expect.stringContaining('1427') } });
      expect(states(list.checks)).toEqual(['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'TO_COME']);
      const [a, b] = await Promise.all([1, 2].map(() => call('post', `/holidays/${list.id}/approve`, { seen: list.seen })));
      expect([a.status, b.status].sort()).toEqual([200, 404]);
      expect(await prisma.holidayList.findUnique({ where: { id: list.id } })).toMatchObject({
        status: 'CONFIRMED', confirmedById: admin.id, confirmedByName: 'SUPER_ADMIN Test', confirmedAt: expect.any(Date),
      });
      const events = await prisma.authEvent.findMany({ where: { type: 'HOLIDAYS_CONFIRMED' } });
      expect(events).toMatchObject([{ userId: admin.id, meta: { listId: list.id, year: 2027, onChecks: true } }]);
      expect(await item('Holidays of 2027')).toBeUndefined();
      expect((await updates.overview(NOW)).toCome).toEqual(["Eid'l Fitr 2027", "Eid'l Adha 2027"]);
      await holidays.draftKnownYears();
      expect(await prisma.holidayList.count({ where: { year: 2027 } })).toBe(1);
    });

    it('reminds of Eid from four weeks before until it is confirmed, and says when it is missing', async () => {
      const eid = async (day: string) =>
        (await updates.overview(new Date(`${day}T00:30:00+08:00`))).items.filter((i) => i.kind === 'EID').map((i) => i.title);
      const [soon, missing] = ["Eid'l Fitr 2027 should be announced soon, around March", "Eid'l Fitr 2027 is missing from the holidays"];
      expect(await eid('2026-12-22')).toEqual([]);
      expect(await eid('2027-02-08')).toEqual([]);
      expect(await eid('2027-02-09')).toEqual([soon]);
      expect((await updates.overview(new Date('2027-02-09T04:00:00Z'))).toCome).toEqual(["Eid'l Adha 2027"]);
      expect(await eid('2027-03-12')).toEqual([soon]);
      expect(await eid('2027-03-13')).toEqual([missing]);
      expect(await eid('2027-04-18')).toEqual([missing, "Eid'l Adha 2027 should be announced soon, around May"]);
      const shown = JSON.stringify((await updates.overview(new Date('2027-02-20T04:00:00Z'))).items.filter((i) => i.kind === 'EID'));
      expect(shown).not.toMatch(/Mar(ch)? \d|2027-03-\d/);

      const row = await prisma.holidayList.findFirstOrThrow({ where: { year: 2027, status: 'CONFIRMED' } });
      expect(JSON.stringify(row.days)).not.toMatch(/fitr|adha/i);
      const { id } = await holidays.addDraft(admin, {
        year: 2027, issuance: row.issuance, source: row.source, days: [...(row.days as object[]), { date: '2027-03-10', name: "Eid'l Fitr", kind: 'REGULAR' }],
      });
      expect(await eid('2027-03-01')).toEqual([]); // the draft itself waits there
      await holidays.confirm(admin, id, (await holidays.compare(id)).seen, new Date(Date.now() + 60_000)); // the clock stands still here
      expect(await eid('2027-03-13')).toEqual([]);
      expect(await eid('2027-04-18')).toEqual(["Eid'l Adha 2027 should be announced soon, around May"]);
      expect(await eid('2027-05-20')).toEqual(["Eid'l Adha 2027 is missing from the holidays"]);
    });

    it('a change of a confirmed list says what changes', async () => {
      const row = await prisma.holidayList.findFirstOrThrow({ where: { year: 2027, status: 'CONFIRMED' }, orderBy: { confirmedAt: 'desc' } });
      const days = [...(row.days as { name: string }[]).filter((d) => d.name !== 'Christmas Eve'), { date: '2027-05-17', name: "Eid'l Adha", kind: 'REGULAR' }];
      const { id } = await holidays.addDraft(admin, { year: 2027, days, issuance: row.issuance, source: row.source });
      expect(await item('Holidays of 2027 change')).toMatchObject({ id, seen: null, lines: ["New: Eid'l Adha (May 17). Taken off: Christmas Eve (Dec 24)."] });
      await holidays.removeDraft(id);
    });
  });

  describe('rates', () => {
    const page = (key: string, at = NOW) => prisma.officialRatePage.update({ where: { benefit: key as 'SSS' }, data: { triedAt: at, readAt: at, problem: null, seenLines: ['a'], lastLines: ['a'] } });

    it('running out: waits for a look at the official page, then only January goes on while it is still the year before', async () => {
      const before = await item('SSS rates for 2027');
      expect(before).toMatchObject({ kind: 'STILL_VALID', seen: null, checks: [{ state: 'WARN', text: 'The official page was not read lately' }] });
      await page('SSS');
      const ready = await item('SSS rates for 2027');
      expect(ready).toMatchObject({ checks: [{ state: 'OK' }], seen: expect.any(String) });
      await prisma.officialRatePage.update({ where: { benefit: 'SSS' }, data: { lastLines: ['a', 'Circular 2027-001'] } });
      await call('post', '/still-valid/sss/approve', { seen: ready.seen }).expect(409);
      expect((await item('SSS rates for 2027')).seen).toBeNull();
      await page('SSS');
      await call('post', '/still-valid/sss/approve', { seen: ready.seen }).expect(200);
      expect(await prisma.officialRate.findUnique({ where: { id: 'first-sss' } })).toMatchObject({ throughMonth: '2027-01', checkedByName: 'SUPER_ADMIN Test' });
      expect(await prisma.authEvent.findMany({ where: { type: 'OFFICIAL_RATE_STILL_VALID' } })).toMatchObject([{ userId: admin.id, meta: { through: '2027-01', onChecks: true } }]);
      expect(await item('SSS rates for 2027')).toBeUndefined();
      await call('post', '/still-valid/sss/approve', { seen: ready.seen }).expect(409);
    });

    it('asks again from January 1 for the rest of the year, and still when January has run out', async () => {
      const at = (day: string) => new Date(`${day}T00:30:00+08:00`);
      const title = 'SSS rates for 2027';
      expect(await item(title, at('2026-12-31'))).toBeUndefined();
      for (const [day, first] of [['2027-01-01', 'Confirmed only through January 2027'], ['2027-01-31', 'Confirmed only through January 2027'], ['2027-02-01', 'None are confirmed for February 2027']]) {
        await page('SSS', at(day));
        const again = await item(title, at(day));
        expect([day, again.lines]).toEqual([day, [`${first}. The same numbers can go on through December 2027.`]]);
        expect(again.seen).toEqual(expect.any(String));
      }
      await page('SSS', at('2027-01-01'));
      const { seen } = await item(title, at('2027-01-01'));
      await updates.approveStillValid(admin, 'sss', seen!, at('2027-01-01'));
      expect((await prisma.officialRate.findUniqueOrThrow({ where: { id: 'first-sss' } })).throughMonth).toBe('2027-12');
      for (const day of ['2027-01-01', '2027-01-31', '2027-02-01']) expect(await item(title, at(day))).toBeUndefined();
    });

    it('an open question about a rate is shown and stays', async () => {
      await page('PAGIBIG');
      const it_ = await item('Pag-IBIG rates for 2027');
      expect(it_.lines.slice(0, 2)).toEqual([
        'Confirmed only through December 2026. The same numbers can go on through January 2027.',
        'New rates can still come, so we ask again in January for the rest of the year.',
      ]);
      expect(it_.lines[2]).toContain('Still open: Read from a copy');
      await call('post', '/still-valid/pagibig/approve', { seen: it_.seen }).expect(200);
      expect((await prisma.officialRate.findUniqueOrThrow({ where: { id: 'first-pagibig' } })).note).toContain('Read from a copy');
    });

    it('a new rate shows every changed number; a big change or a strange link needs the full page', async () => {
      const add = async (employeeRate: number, source = 'https://www.philhealth.gov.ph/x.pdf') =>
        (await request(app.getHttpServer()).post('/api/v1/admin/official-rates/drafts').set('Authorization', `Bearer ${admin.token}`)
          .send({ benefit: 'philhealth', from: '2027-01', through: '2027-12', issuance: 'Circular 2026-0099', source, numbers: { ...FIRST_NUMBERS.PHILHEALTH, employeeRate } })
          .expect(201)).body.id as string;
      const find = async (id: string) => (await items()).find((i) => i.id === id)!;
      const [big, strange, good] = [await add(500), await add(275, 'https://philhealth.gov.ph.example.com/x'), await add(275)];
      for (const id of [big, strange]) {
        expect((await find(id)).seen).toBeNull();
        const { seen } = (await request(app.getHttpServer()).get(`/api/v1/admin/official-rates/drafts/${id}/compare`).set('Authorization', `Bearer ${admin.token}`)).body;
        await call('post', `/rates/${id}/approve`, { seen }).expect(400);
        await prisma.officialRate.delete({ where: { id } });
      }
      const ready = await find(good);
      expect(ready.lines.join()).toMatch(/2\.5%.* becomes 2\.75%/);
      expect((await items()).some((i) => i.title === 'PhilHealth rates for 2027')).toBe(false); // the draft takes over
      await call('post', `/rates/${good}/approve`, { seen: 'x' }).expect(409);
      await call('post', `/rates/${good}/approve`, { seen: ready.seen }).expect(200);
      expect(await prisma.officialRate.findUnique({ where: { id: good } })).toMatchObject({ status: 'CONFIRMED', confirmedById: admin.id });
    });
  });

  describe('the weekly look at the proclamations', () => {
    const row = (n: number, date: string, title: string, year = 2026) =>
      `<tr class="xy"><td><a href="proc_${n}_${year}.html">Proclamation No. ${n}</a><br />${date}</td><td>${title}</td><td></td></tr>`;
    const path = (year: number) => `/executive/proc/proc${year}/proc${year}.html`;
    const list = (year: number, ...rows: string[]) => site.html(path(year), `<table>${rows.join('')}</table>`);
    const whole = row(1427, 'September 8, 2026', 'Declaring the Regular Holidays and Special (Non-Working) Days for the Year 2027');
    const local = row(1454, 'September 24, 2026', 'Declaring Monday, 5 October 2026, a Special (Non-Working) Day in the Municipality of Example');
    const added = row(1500, 'December 18, 2026', 'Declaring Monday, 28 December 2026, a Special (Non-Working) Day Throughout the Country');
    const asked = () => site.asked.filter((a) => a.url === path(2026)).length;
    let before: unknown;
    const confirmed = () => Promise.all([prisma.holidayList.findMany({ orderBy: { id: 'asc' } }), prisma.officialRate.findMany({ orderBy: { id: 'asc' } })]);

    beforeAll(async () => {
      before = await confirmed();
      list(2025, row(1006, 'September 3, 2025', 'Declaring the Regular Holidays and Special (Non-Working) Days for the Year 2026', 2025));
    });

    it('what we used already is no news, and one city is only counted; once a week, by one server', async () => {
      list(2026, local, whole);
      await Promise.all([watch.checkDue(NOW), watch.checkDue(NOW)]);
      expect(asked()).toBe(1);
      expect(await watch.view(NOW)).toMatchObject({ news: [], problem: null, localCount: 1, newestOn: '2026-09-24' });
      await watch.checkDue(later(6.9));
      expect(asked()).toBe(1);
    });

    it('tells about a new one until someone looked, and changes no list, date or rate', async () => {
      list(2026, added, local, whole);
      await watch.checkDue(later(7.1));
      const news = await item('New proclamation found: Declaring Monday, 28 December 2026, a Special (Non-Working) Day Throughout the Country', later(7.1));
      expect(news).toMatchObject({ kind: 'PROCLAMATION', id: '2026-1500', seen: null, source: { link: 'https://lawphil.net/executive/proc/proc2026/proc_1500_2026.html' } });
      expect(await confirmed()).toEqual(before);
      await call('post', '/proclamations/2026-1500/looked').expect(200);
      await call('post', '/proclamations/2026-1500/looked').expect(404);
      await watch.checkDue(later(14.2)); // still on the list, no longer news
      expect((await watch.view(later(14.2))).news).toEqual([]);
      expect(await prisma.authEvent.count({ where: { type: 'HOLIDAY_PROCLAMATION_LOOKED', userId: admin.id } })).toBe(1);
    });

    it('says when it could not be read, tries a failure again the next day, and takes "I looked"', async () => {
      site.html(path(2026), '<p>Welcome to our new website, with everything about the law in one place</p>');
      await watch.checkDue(later(22));
      const title = 'We could not read the list of proclamations';
      expect(await item(title, later(22))).toMatchObject({ lines: ['The list looks different than before. Please look there yourself for new holidays.'] });
      expect(await item(title, later(22))).toBeDefined();
      await call('post', '/proclamations/looked').expect(200);
      expect(await item(title, later(22))).toBeUndefined();
      list(2026, whole);
      await watch.checkDue(later(23.1));
      expect((await watch.view(later(23.1))).problem).toBeNull();
      await call('post', '/proclamations/looked').expect(400);
    });

    it('stays away when robots.txt says so', async () => {
      const n = asked();
      site.on('/robots.txt', (_q, r) => r.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *\nDisallow: /executive/'));
      await watch.checkDue(later(31));
      expect(asked()).toBe(n);
      expect(await prisma.holidayWatch.findFirst()).toMatchObject({ problem: 'REFUSED', problemText: 'It asks programs to stay away' });
      await expect(readHtml(`https://${HOST}${path(2026)}`, site.reach)).rejects.toThrow(PageProblem);
      expect(await confirmed()).toEqual(before);
    });
  });
});
