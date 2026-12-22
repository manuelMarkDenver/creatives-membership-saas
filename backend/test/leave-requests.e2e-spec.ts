/**
 * Asking for leave without a login: who gets in, what they reach, and what approving does.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { getJwtSecret } from '../src/core/auth/jwt-secret';
import { EmailService } from '../src/core/email/email.service';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { localDateOf } from '../src/modules/access/hours-report';
import { newBillingRecord } from '../src/modules/billing/billing-records';
import { LeavePageLimits } from '../src/modules/leave-requests/leave-page-security';
import { addDays } from '../src/modules/pay/pay-periods';
import { WorkDaysService } from '../src/modules/work-days/work-days.service';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type RoleName = 'OWNER' | 'MANAGER' | 'STAFF' | 'ACCOUNTANT' | 'SUPER_ADMIN';

const today = localDateOf(new Date());
const day = (n: number) => addDays(today, n);
const YEAR = Number(day(-3).slice(0, 4));
const NEXT = Number(today.slice(0, 4)) + 1;
const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);
const HOURS = { start: '08:00', end: '17:00', breakMinutes: 60 };
const EVERY_DAY = Array.from({ length: 7 }, () => HOURS);
const PIN = '482615';
const OTHER_PIN = '730194';

jest.setTimeout(120_000);

describe('Leave requests (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let workDays: WorkDaysService;
  let admin: string;
  let sent: jest.SpyInstance;

  const http = (token: string | null, method: Method, path: string, body?: object, picked?: string) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    if (picked) req.set('x-tenant-id', picked);
    return body ? req.send(body) : req;
  };
  /** The page without a login. */
  const page = (link: string, method: Method, path: string, body?: object, token?: string) => {
    const req = request(app.getHttpServer())[method](`/api/v1/leave-page${path}`).set('x-leave-link', link);
    if (token) req.set('Authorization', `Bearer ${token}`);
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

  async function makePlace({ isOn = true } = {}) {
    const { id } = await prisma.tenant.create({
      data: {
        name: 'Leave Test', slug: `leave-${randomUUID()}`, category: 'GYM', placeType: 'gym',
        featureOverrides: { staffPay: true, staffHours: true }, billing: { create: newBillingRecord('gym') },
      },
    });
    const branch = (name: string) => prisma.branch.create({ data: { tenantId: id, name } });
    const [north, south] = [await branch('North'), await branch('South')];
    const owner = await login('OWNER', id);
    const call = (method: Method, path: string, body?: object, token = owner) => http(token, method, `/admin${path}`, body, id);
    const schedule = (await call('post', '/work-days/schedules', { name: 'Day', days: EVERY_DAY, graceMinutes: 5, usualFrom: day(-40) }).expect(201)).body.id as string;
    const kind = async (name: string, more: object = {}) =>
      (await call('post', '/work-days/leave-kinds', { name, paid: true, daysPerYear: 5, ...more }).expect(201)).body.id as string;
    const [vacation, sick] = [await kind('Vacation'), await kind('Sick', { askAfterwards: true })];
    const link = isOn ? ((await call('put', '/leave-requests/settings', { isOn: true }).expect(200)).body.link as string) : '';
    let n = 0;
    const person = async (firstName: string, more: object = {}) => {
      const externalMemberId = `E-${String(++n).padStart(3, '0')}`;
      const { id: userId } = await prisma.user.create({
        data: {
          firstName, lastName: 'Sample', role: 'CLIENT', tenantId: id,
          gymMemberProfile: { create: { tenantId: id, primaryBranchId: north.id, isStaff: true, externalMemberId, joinedDate: at(day(-60), '00:00'), ...more } },
        },
      });
      return { id: userId, code: externalMemberId };
    };
    const give = async (memberId: string, token = owner) =>
      (await call('post', `/leave-requests/people/${memberId}/access`, undefined, token).expect(201)).body.oneTimeCode as string;
    /** With access and a PIN of their own, signed in. */
    const staff = async (firstName: string, more: object = {}, pin = PIN) => {
      const who = await person(firstName, more);
      const oneTimeCode = await give(who.id);
      const { token } = (await page(link, 'post', '/set-pin', { code: who.code, oneTimeCode, pin }).expect(200)).body;
      const ask = (kindId: string, from: string, to = from, rest: object = {}) =>
        page(link, 'post', '/requests', { kindId, from, to, half: false, ...rest }, token);
      const asked = async (kindId: string, from: string, to = from, rest: object = {}) => {
        await ask(kindId, from, to, rest).expect(201);
        return (await prisma.leaveRequest.findFirstOrThrow({ where: { memberId: who.id }, orderBy: { createdAt: 'desc' } })).id;
      };
      const mine = async () => (await page(link, 'get', '/mine', undefined, token).expect(200)).body;
      return { ...who, token: token as string, ask, asked, mine };
    };
    const look = async (request: string, token = owner) => (await call('get', `/leave-requests/${request}/look`, undefined, token).expect(200)).body;
    const approve = (request: string, dates: string[], token = owner) => call('post', `/leave-requests/${request}/approve`, { dates }, token);
    const decline = (request: string, reason = 'Too busy that week', token = owner) => call('post', `/leave-requests/${request}/decline`, { reason }, token);
    const signIn = (code: string, pin: string, l = link) => page(l, 'post', '/sign-in', { code, pin });
    return { id, north: north.id, south: south.id, owner, call, schedule, vacation, sick, link, person, give, staff, look, approve, decline, signIn };
  }
  type Place = Awaited<ReturnType<typeof makePlace>>;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0); // one server for requests sent together
    prisma = app.get(PrismaService);
    workDays = app.get(WorkDaysService);
    admin = await login('SUPER_ADMIN', null);
  });
  afterAll(() => app.close());
  beforeEach(() => {
    app.get(LeavePageLimits).clear(); // every test comes from one address
    sent = jest.spyOn(app.get(EmailService) as any, 'sendEmail').mockResolvedValue(undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const status = async (res: PromiseLike<{ status: number; body: any }>) => {
    const { status, body } = await res;
    return [status, body.code];
  };

  describe('getting in', () => {
    it('off at first; the link shows only the place, and an unknown one nothing', async () => {
      const p = await makePlace({ isOn: false });
      expect((await p.call('get', '/leave-requests/settings')).body).toMatchObject({ isOn: false, link: null });
      expect((await p.call('get', '/leave-requests/count')).body).toEqual({ isOn: false, waiting: 0 });
      const on = await makePlace();
      await on.person('Secretana');
      expect(on.link).toMatch(/^[0-9a-f]{64}$/);
      const res = await page(on.link, 'get', '');
      expect(res.body).toEqual({ placeName: 'Leave Test' });
      expect(res.headers['cache-control']).toBe('no-store');
      for (const bad of ['', 'x', 'f'.repeat(64)]) await page(bad, 'get', '').expect(404);
    });

    it('a one-time code gives a PIN once; weak PINs, old codes and a second use are refused', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      const oneTimeCode = await p.give(ana.id);
      const set = (code: string, pin = PIN) => page(p.link, 'post', '/set-pin', { code: ana.code, oneTimeCode: code, pin });
      for (const weak of ['000000', '123456', '777777', '654321', '121212']) await set(oneTimeCode, weak).expect(400);
      await set(oneTimeCode, '12345').expect(400);
      await set(oneTimeCode.toLowerCase().replace('-', ' ')).expect(200);
      expect(await status(set(oneTimeCode, OTHER_PIN))).toEqual([401, 'WRONG']);
      await p.signIn(ana.code, PIN).expect(200);

      // Neither the code nor the PIN can be read anywhere, only their hashes
      const row = await prisma.leaveAccess.findUniqueOrThrow({ where: { memberId: ana.id }, omit: { pinHash: false, codeHash: false } });
      expect(row.codeHash).toBeNull();
      expect(row.pinHash).toMatch(/^pbkdf2-sha256\$100000\$/);
      expect(await prisma.leaveAccess.findUnique({ where: { memberId: ana.id } })).not.toHaveProperty('pinHash');

      const second = await p.give(ana.id);
      expect(second).not.toBe(oneTimeCode);
      const hours = (await prisma.leaveAccess.findUniqueOrThrow({ where: { memberId: ana.id } })).codeExpiresAt!.getTime() - Date.now();
      expect(Math.round(hours / 3_600_000)).toBe(24);
      await prisma.leaveAccess.update({ where: { memberId: ana.id }, data: { codeExpiresAt: new Date(Date.now() - 1000) } });
      expect(await status(set(second))).toEqual([401, 'WRONG']);
      expect((await p.call('get', `/leave-requests/people/${ana.id}/access`)).body).toMatchObject({ state: 'CODE_OVER' });
    });

    it('two uses of one code at the same moment give one PIN', async () => {
      const p = await makePlace();
      const ana = await p.person('Ana');
      const oneTimeCode = await p.give(ana.id);
      const pins = [PIN, OTHER_PIN, '905172', '361948'];
      const all = await Promise.all(pins.map((pin) => page(p.link, 'post', '/set-pin', { code: ana.code, oneTimeCode, pin })));
      expect(all.filter((r) => r.status === 200)).toHaveLength(1);
      const works = await Promise.all(pins.map((pin) => p.signIn(ana.code, pin)));
      expect(works.map((r) => r.status === 200)).toEqual(all.map((r) => r.status === 200));
    });

    it('the same answer and the same work for a wrong PIN, an unknown code, no access and someone who left', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const none = await p.person('No access');
      const left = await p.staff('Left');
      await prisma.gymMemberProfile.update({ where: { userId: left.id }, data: { endedOn: day(-1) } });
      const deleted = await p.staff('Deleted');
      await prisma.gymMemberProfile.update({ where: { userId: deleted.id }, data: { deletedAt: new Date() } });
      const waiting = await p.person('Only a code');
      await p.give(waiting.id);
      const crypto = jest.requireActual<typeof import('crypto')>('crypto');
      const hashes = jest.spyOn(crypto, 'pbkdf2');
      const query = jest.spyOn(prisma, '$queryRaw');

      const answers: unknown[] = [];
      for (const [code, pin] of [[ana.code, OTHER_PIN], ['E-999', PIN], [none.code, PIN], [left.code, PIN], [deleted.code, PIN], [waiting.code, PIN], ['%', PIN], ['E-00_', PIN]]) {
        const [h, q] = [hashes.mock.calls.length, query.mock.calls.length];
        const res = await p.signIn(code, pin);
        answers.push([res.status, res.body, hashes.mock.calls.length - h, query.mock.calls.length - q]);
      }
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      expect(answers[0]).toEqual([401, { statusCode: 401, code: 'WRONG', message: 'That did not work. Check your employee code and PIN.' }, 1, 2]);
      // The same with a one-time code
      const codes = await Promise.all(
        [waiting.code, 'E-998', none.code, left.code].map((code) => page(p.link, 'post', '/set-pin', { code, oneTimeCode: 'AAAA-AAAA', pin: PIN })),
      );
      expect(new Set(codes.map((r) => JSON.stringify([r.status, r.body]))).size).toBe(1);
      await p.signIn(` ${ana.code.toLowerCase()} `, PIN).expect(200);
    });

    it.each([['somebody', true], ['nobody', false]])('5 wrong tries stop the code of %s for 15 minutes, also 30 at once', async (_, exists) => {
      const p = await makePlace();
      const code = exists ? (await p.staff('Ana')).code : 'E-777';
      const wrong = Array.from({ length: 29 }, (_, i) => String(500_017 + i * 137));
      const verify = jest.spyOn(jest.requireActual<typeof import('crypto')>('crypto'), 'pbkdf2');
      const all = await Promise.all(wrong.map((pin) => p.signIn(code, pin)));
      const count = (n: string) => all.filter((r) => r.body.code === n).length;
      expect([count('WRONG'), count('BLOCKED')]).toEqual([4, 25]);
      expect(verify.mock.calls.length).toBe(5);
      // The right one doesn't help now, and says the same
      expect(await status(p.signIn(code, PIN))).toEqual([429, 'BLOCKED']);
      expect(await status(p.signIn(code.toLowerCase(), PIN))).toEqual([429, 'BLOCKED']);
      expect(await status(page(p.link, 'post', '/set-pin', { code, oneTimeCode: 'AAAA-AAAA', pin: PIN }))).toEqual([429, 'BLOCKED']);
      const row = await prisma.leaveSignInTry.findFirstOrThrow({ where: { tenantId: p.id } });
      expect(Math.round((row.blockedUntil!.getTime() - Date.now()) / 60_000)).toBe(15);
      expect(row.codeKey).not.toContain(code);

      // Trying on doesn't make it longer, and it ends by itself
      await prisma.leaveSignInTry.updateMany({ where: { tenantId: p.id }, data: { blockedUntil: new Date(Date.now() - 1000) } });
      expect((await p.signIn(code, PIN)).status).toBe(exists ? 200 : 401);
    });

    it('wrong tries one after another add up, and signing in or a new code starts again', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      for (let i = 0; i < 4; i++) expect(await status(p.signIn(ana.code, OTHER_PIN))).toEqual([401, 'WRONG']);
      await p.signIn(ana.code, PIN).expect(200);
      for (let i = 0; i < 4; i++) expect(await status(p.signIn(ana.code, OTHER_PIN))).toEqual([401, 'WRONG']);
      expect(await status(p.signIn(ana.code, OTHER_PIN))).toEqual([429, 'BLOCKED']);
      const ben = await p.staff('Ben');
      await p.signIn(ben.code, PIN).expect(200); // only Ana's
      const oneTimeCode = await p.give(ana.id);
      await page(p.link, 'post', '/set-pin', { code: ana.code, oneTimeCode, pin: OTHER_PIN }).expect(200);
    });

    it('stops guessing over many codes, from one address and on one link', async () => {
      const p = await makePlace();
      const limits = app.get(LeavePageLimits);
      let stopped = 0;
      for (let i = 0; i < 31; i++) if ((await p.signIn(`X-${i}`, PIN)).body.code === 'TOO_MANY') stopped++;
      expect(stopped).toBe(1);
      // A header from the caller makes it no other address
      const res = await page(p.link, 'post', '/sign-in', { code: 'X-50', pin: PIN }).set('x-forwarded-for', '9.9.9.9').set('cf-connecting-ip', '8.8.8.8');
      expect(res.body.code).toBe('TOO_MANY');
      limits.clear();
      for (let i = 0; i < 60; i++) limits.tryToSignIn(`10.0.${i}.1`, 'one-place');
      expect(() => limits.tryToSignIn('10.9.9.9', 'one-place')).toThrow('Too many tries');
      limits.tryToSignIn('10.9.9.9', 'another-place');
      for (let i = 0; i < 600; i++) limits.call('10.8.8.8');
      expect(() => limits.call('10.8.8.8')).toThrow('Too many tries');
    });

    it('right sign-ins use up no tries', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      for (let i = 0; i < 35; i++) await p.signIn(ana.code, PIN).expect(200);
    });

    it('writes no PIN, code, link or sign-in to the log or the event list', async () => {
      const written: string[] = [];
      for (const out of [process.stdout, process.stderr])
        jest.spyOn(out, 'write').mockImplementation(((text: string) => (written.push(String(text)), true)) as never);
      for (const m of ['log', 'warn', 'error', 'debug', 'info'] as const) jest.spyOn(console, m).mockImplementation((...a) => void written.push(a.map(String).join(' ')));
      const p = await makePlace();
      const ana = await p.person('Ana');
      const oneTimeCode = await p.give(ana.id);
      const { token } = (await page(p.link, 'post', '/set-pin', { code: ana.code, oneTimeCode, pin: PIN })).body;
      await p.signIn(ana.code, OTHER_PIN);
      await page(p.link, 'post', '/requests', { kindId: p.vacation, from: day(8), to: day(8), half: false }, token).expect(201);
      const events = JSON.stringify(await prisma.authEvent.findMany({ where: { tenantId: p.id } }));
      for (const secret of [PIN, OTHER_PIN, oneTimeCode, token, p.link]) expect([written.join('\n').includes(secret), events.includes(secret)]).toEqual([false, false]);
      expect(events).toContain('LEAVE_ACCESS_GIVEN');
    });
  });

  describe('the sign-in of the page', () => {
    it('opens no other route, and no login opens the page', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const instance = app.getHttpAdapter().getInstance() as { router?: { stack: any[] }; _router?: { stack: any[] } };
      const routes = (instance.router ?? instance._router!).stack
        .filter((l) => l.route)
        .flatMap((l) => Object.keys(l.route.methods).map((method) => ({ method: method as Method, path: String(l.route.path).replace('/api/v1', '') })))
        .filter((r) => ['get', 'post', 'put', 'patch', 'delete'].includes(r.method) && !r.path.startsWith('/leave-page') && !r.path.includes('*'));
      expect(routes.length).toBeGreaterThan(200);
      let guarded = 0;
      for (const { method, path } of routes) {
        const url = path.replace(/:tenantId/g, p.id).replace(/:memberId/g, ana.id).replace(/:\w+/g, ana.id);
        if ((await http(null, method, url)).status !== 401) continue;
        guarded++;
        const res = await http(ana.token, method, url, undefined, p.id);
        expect([method, path, res.status]).toEqual([method, path, 401]);
      }
      expect(guarded).toBeGreaterThan(150);
      for (const token of [p.owner, admin, undefined, 'x', `${ana.token}x`]) {
        expect(await status(page(p.link, 'get', '/mine', undefined, token))).toEqual([401, 'SIGNED_OUT']);
        expect(await status(page(p.link, 'post', '/requests', { kindId: p.vacation, from: day(5), to: day(5), half: false }, token))).toEqual([401, 'SIGNED_OUT']);
      }
    });

    it('lasts 15 minutes and says nothing about who it is', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const claims = jwt.decode(ana.token) as jwt.JwtPayload;
      expect(claims.exp! - claims.iat!).toBe(15 * 60);
      expect(JSON.stringify(claims)).not.toContain(ana.id);
      const resign = (more: object, secret = getJwtSecret()) => jwt.sign({ ...claims, ...more }, secret, { algorithm: 'HS256' });
      const now = Math.floor(Date.now() / 1000);
      expect((await page(p.link, 'get', '/mine', undefined, resign({}))).status).toBe(200);
      for (const bad of [resign({ exp: now - 1 }), resign({ iat: now - 16 * 60, exp: now + 999 }), resign({ type: 'login' }), resign({}, 'another-secret'), jwt.sign(claims, '', { algorithm: 'none' })])
        expect(await status(page(p.link, 'get', '/mine', undefined, bad))).toEqual([401, 'SIGNED_OUT']);
    });

    const ends: [string, (p: Place, ana: { id: string; code: string }) => PromiseLike<unknown>, [number, string | undefined]][] = [
      ['a new one-time code', (p, a) => p.give(a.id), [401, 'SIGNED_OUT']],
      ['access taken away', (p, a) => p.call('delete', `/leave-requests/people/${a.id}/access`).expect(200), [401, 'SIGNED_OUT']],
      ['their last day', (_, a) => prisma.gymMemberProfile.update({ where: { userId: a.id }, data: { endedOn: day(-1) } }), [401, 'SIGNED_OUT']],
      ['being deleted', (_, a) => prisma.gymMemberProfile.update({ where: { userId: a.id }, data: { deletedAt: new Date() } }), [401, 'SIGNED_OUT']],
      ['not working here any more', (_, a) => prisma.gymMemberProfile.update({ where: { userId: a.id }, data: { isStaff: false } }), [401, 'SIGNED_OUT']],
      ['the switch going off', (p) => p.call('put', '/leave-requests/settings', { isOn: false }).expect(200), [404, undefined]],
      ['a renewed link', (p) => p.call('post', '/leave-requests/settings/new-link').expect(200), [404, undefined]],
      ['a plan that ended', (p) => prisma.tenantBilling.update({ where: { tenantId: p.id }, data: { complimentary: false, periodEnd: new Date('2020-01-01') } }), [404, undefined]],
    ];
    it.each(ends)('ends at once with %s', async (_, end, expected) => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const id = await ana.asked(p.vacation, day(8));
      await end(p, ana);
      expect(await status(page(p.link, 'get', '/mine', undefined, ana.token))).toEqual(expected);
      expect(await status(ana.ask(p.vacation, day(9)))).toEqual(expected);
      expect(await status(page(p.link, 'post', `/requests/${id}/cancel`, undefined, ana.token))).toEqual(expected);
      expect(await prisma.leaveRequest.count({ where: { memberId: ana.id, status: 'WAITING' } })).toBe(1);
    });

    it('ends with a new PIN, and stays ended when the page is on again or the link is new', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const oneTimeCode = await p.give(ana.id);
      expect(await status(p.signIn(ana.code, PIN))).toEqual([401, 'WRONG']); // the old PIN is over
      const { token } = (await page(p.link, 'post', '/set-pin', { code: ana.code, oneTimeCode, pin: OTHER_PIN }).expect(200)).body;
      expect(await status(page(p.link, 'get', '/mine', undefined, ana.token))).toEqual([401, 'SIGNED_OUT']);
      await page(p.link, 'get', '/mine', undefined, token).expect(200);

      await p.call('put', '/leave-requests/settings', { isOn: false }).expect(200);
      await p.signIn(ana.code, OTHER_PIN).expect(404);
      await p.call('put', '/leave-requests/settings', { isOn: true }).expect(200);
      expect(await status(page(p.link, 'get', '/mine', undefined, token))).toEqual([401, 'SIGNED_OUT']);

      const again = (await p.signIn(ana.code, OTHER_PIN).expect(200)).body.token;
      const { link } = (await p.call('post', '/leave-requests/settings/new-link').expect(200)).body;
      expect(link).not.toBe(p.link);
      await p.signIn(ana.code, OTHER_PIN).expect(404);
      expect(await status(page(link, 'get', '/mine', undefined, again))).toEqual([401, 'SIGNED_OUT']);
      await p.signIn(ana.code, OTHER_PIN, link).expect(200);
    });

    it("another place's link, code and sign-in don't mix", async () => {
      const [p, q] = [await makePlace(), await makePlace()];
      const [ana, ben] = [await p.staff('Ana'), await q.staff('Ben', {}, OTHER_PIN)];
      expect(await status(page(q.link, 'get', '/mine', undefined, ana.token))).toEqual([401, 'SIGNED_OUT']);
      expect(await status(p.signIn(ben.code, OTHER_PIN))).toEqual([401, 'WRONG']); // the same code, another place's PIN
      const id = await ben.asked(q.vacation, day(8));
      expect((await page(p.link, 'post', `/requests/${id}/cancel`, undefined, ana.token)).status).toBe(409);
      expect((await ana.ask(q.vacation, day(8))).status).toBe(400); // their kind of leave
      // Somebody who moved from one place to the other starts again there
      await prisma.gymMemberProfile.update({ where: { userId: ana.id }, data: { tenantId: q.id, primaryBranchId: q.north, externalMemberId: 'E-77' } });
      expect(await status(page(q.link, 'get', '/mine', undefined, ana.token))).toEqual([401, 'SIGNED_OUT']);
      expect(await status(page(p.link, 'get', '/mine', undefined, ana.token))).toEqual([401, 'SIGNED_OUT']);
      expect(await status(q.signIn('E-77', PIN))).toEqual([401, 'WRONG']);
    });
  });

  describe('asking', () => {
    it('shows only their own requests and days left, and nothing else about the place', async () => {
      const p = await makePlace();
      const [ana, ben] = [await p.staff('Ana', { cardUid: 'CARD-SECRET' }), await p.staff('Ben')];
      await ben.asked(p.vacation, day(8), day(8), { note: 'Bens secret' });
      await ana.asked(p.vacation, day(8), day(9), { half: true, note: '<img src=x onerror=alert(1)>\u202e\nnew line' });
      const mine = await ana.mine();
      expect(Object.keys(mine).sort()).toEqual(['daysAfterwards', 'firstName', 'kinds', 'requests', 'today', 'year']);
      expect(mine.kinds).toEqual([
        { id: p.vacation, name: 'Vacation', askAfterwards: false, used: 0, left: 5 },
        { id: p.sick, name: 'Sick', askAfterwards: true, used: 0, left: 5 },
      ]);
      expect(mine.requests).toEqual([
        { id: expect.any(String), kind: 'Vacation', from: day(8), to: day(9), half: true, days: 1, note: '<img src=x onerror=alert(1)> new line', status: 'WAITING', reason: null, askedAt: expect.any(String) },
      ]);
      expect(JSON.stringify(mine)).not.toMatch(new RegExp(`Ben|secret|CARD|${ana.id}|${p.id}|Sample`));
      const bens = await prisma.leaveRequest.findFirstOrThrow({ where: { memberId: ben.id } });
      await page(p.link, 'post', `/requests/${bens.id}/cancel`, undefined, ana.token).expect(409);
      // Whose leave it is can't be chosen
      await ana.ask(p.vacation, day(20), day(20), { memberId: ben.id }).expect(400);
    });

    it('says how many days it takes, and lets them go over with a warning', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const look = (from: string, to: string, half = false) => page(p.link, 'post', '/preview', { kindId: p.vacation, from, to, half }, ana.token).expect(200);
      expect((await look(day(10), day(11), true)).body.days).toBe(1);
      const { body } = await look(`${NEXT}-02-01`, `${NEXT}-02-07`);
      expect(body).toMatchObject({ days: 7, balances: [{ year: NEXT, left: -2 }] });
      expect(body.warnings[0]).toContain('2 days more than the 5 days a year of Vacation');
      await ana.ask(p.vacation, `${NEXT}-02-01`, `${NEXT}-02-07`).expect(201);
    });

    it('only from today, or 7 days back for the kinds that allow it', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      await ana.ask(p.vacation, day(-1)).expect(400);
      await ana.ask(p.sick, day(-8)).expect(400);
      await ana.ask(p.sick, day(-7), day(-6)).expect(201);
      await ana.ask(p.vacation, today).expect(201);
      await ana.ask(p.vacation, day(366), day(370)).expect(201);
      await ana.ask(p.vacation, day(375)).expect(400);
      await ana.ask(p.vacation, day(30), day(231)).expect(400);
      await ana.ask(p.vacation, day(9), day(8)).expect(400);
      await ana.ask(p.vacation, '2027-02-31').expect(400);
      await ana.ask(p.vacation, day(12), day(12), { note: 'x'.repeat(201) }).expect(400);
    });

    it('not over their own waiting request or leave, and at most 5 waiting, also when sent together', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const same = await Promise.all(Array.from({ length: 6 }, () => ana.ask(p.vacation, day(10), day(12))));
      expect(same.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
      await ana.ask(p.sick, day(12), day(14)).expect(409);
      await p.call('post', '/work-days/leave', { memberId: ana.id, kindId: p.vacation, from: day(20), to: day(20), half: false }).expect(201);
      const taken = await ana.ask(p.vacation, day(19), day(21));
      expect([taken.status, taken.body.message]).toEqual([409, `You are on leave on ${day(20)} already`]);
      const more = await Promise.all([30, 32, 34, 36, 38, 40].map((n) => ana.ask(p.vacation, day(n))));
      expect(more.filter((r) => r.status === 201)).toHaveLength(4);
      expect(await prisma.leaveRequest.count({ where: { memberId: ana.id, status: 'WAITING' } })).toBe(5);

      // Cancelling makes room, but not without end
      for (let i = 0; i < 5; i++) {
        const waiting = await prisma.leaveRequest.findFirstOrThrow({ where: { memberId: ana.id, status: 'WAITING' } });
        await page(p.link, 'post', `/requests/${waiting.id}/cancel`, undefined, ana.token).expect(200);
        await ana.ask(p.vacation, day(50 + i)).expect(201);
      }
      const waiting = await prisma.leaveRequest.findFirstOrThrow({ where: { memberId: ana.id, status: 'WAITING' } });
      await page(p.link, 'post', `/requests/${waiting.id}/cancel`, undefined, ana.token).expect(200);
      await ana.ask(p.vacation, day(70)).expect(429);
    });

    it('without a schedule or with flexible hours it says so', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      await p.call('put', `/work-days/people/${ana.id}/schedule`, { scheduleId: null, startsOn: day(1) }).expect(200);
      expect((await ana.ask(p.vacation, day(8))).body.message).toBe('You have no work schedule on these days. Ask your manager.');
      await prisma.gymMemberProfile.update({ where: { userId: ana.id }, data: { flexibleHours: true } });
      expect((await ana.ask(p.vacation, day(8))).body.message).toContain('You have flexible hours');
      await p.call('post', `/leave-requests/people/${ana.id}/access`).expect(400);
      const noCode = await p.person('No code', { externalMemberId: null });
      expect((await p.call('post', `/leave-requests/people/${noCode.id}/access`)).body.message).toBe('Give them an employee code first');
    });
  });

  describe('the email', () => {
    const settle = () => new Promise((r) => setTimeout(r, 200));
    it('goes to the usual recipients, says little, and is escaped', async () => {
      const p = await makePlace();
      await prisma.tenant.update({ where: { id: p.id }, data: { adminEmailRecipients: ['boss@example.test', 'hr@example.test'], name: 'A & B <i>' } });
      const ana = await p.staff('<b>Ana</b>');
      await ana.asked(p.sick, day(8), day(9), { note: 'Very private reason' });
      await settle();
      expect(sent.mock.calls.map((c) => c[0])).toEqual(['boss@example.test', 'hr@example.test']);
      const all = JSON.stringify(sent.mock.calls);
      const html = sent.mock.calls[0][2] as string;
      expect(html).toContain('&#60;b&#62;Ana&#60;/b&#62;');
      expect(html).not.toMatch(/<b>|<i>/);
      expect(html).toContain('/leave-requests');
      for (const no of ['private', 'Sick', PIN, p.link, ana.token, ana.id]) expect(all).not.toContain(no);
    });

    it('the owner without recipients; nobody when switched off, or at a demo place', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      await ana.asked(p.vacation, day(8));
      await settle();
      expect(sent).toHaveBeenCalledTimes(1);
      await p.call('put', '/leave-requests/settings', { sendEmail: false }).expect(200);
      await ana.asked(p.vacation, day(9));
      await p.call('put', '/leave-requests/settings', { sendEmail: true }).expect(200);
      await prisma.tenant.update({ where: { id: p.id }, data: { isDemo: true } });
      await ana.asked(p.vacation, day(10));
      await prisma.tenant.update({ where: { id: p.id }, data: { isDemo: false, emailNotificationsEnabled: false } });
      await ana.asked(p.vacation, day(11));
      await settle();
      expect(sent).toHaveBeenCalledTimes(1);
    });

    it('never holds up or fails a request', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      sent.mockImplementation(() => new Promise(() => undefined));
      const start = Date.now();
      await ana.asked(p.vacation, day(8));
      expect(Date.now() - start).toBeLessThan(3000);
      sent.mockRejectedValue(new Error('mail is down'));
      await ana.asked(p.vacation, day(9));
      await settle();
    });
  });

  describe('who may answer', () => {
    it('owner and manager; an accountant looks; front desk and other places nothing', async () => {
      const [p, q] = [await makePlace(), await makePlace()];
      const ana = await p.staff('Ana');
      const id = await ana.asked(p.vacation, day(8));
      const [staff, accountant] = [await login('STAFF', p.id, p.north), await login('ACCOUNTANT', p.id)];
      const reads: [Method, string, object?][] = [['get', '?show=waiting'], ['get', '?show=all'], ['get', '/count'], ['get', `/${id}/look`]];
      const rest: [Method, string, object?][] = [
        ['get', '/settings'], ['get', `/people/${ana.id}/access`], ['post', `/people/${ana.id}/access`], ['delete', `/people/${ana.id}/access`],
        ['put', '/settings', { isOn: false }], ['post', '/settings/new-link'], ['post', `/${id}/approve`, { dates: [day(8)] }], ['post', `/${id}/decline`, { reason: 'No thanks' }],
      ];
      for (const [m, path, body] of [...reads, ...rest]) {
        const no = await p.call(m, `/leave-requests${path}`, body, staff);
        expect([m, path, no.status]).toEqual([m, path, 403]);
        expect(no.body.message).toContain('Access denied');
        expect((await http(null, m, `/admin/leave-requests${path}`, body, p.id)).status).toBe(401);
        const other = await http(q.owner, m, `/admin/leave-requests${path}`, body, p.id);
        expect(other.text).not.toMatch(new RegExp(`Ana|${p.link}`));
        if (path.includes(id) || path.includes(ana.id)) expect([m, path, other.status]).toEqual([m, path, 404]);
      }
      for (const [m, path] of reads) await p.call(m, `/leave-requests${path}`, undefined, accountant).expect(200);
      for (const [m, path, body] of rest) expect([m, path, (await p.call(m, `/leave-requests${path}`, body, accountant)).status]).toEqual([m, path, 403]);
      expect((await p.call('get', '/leave-requests/count')).body).toEqual({ isOn: true, waiting: 1 });
      await page(p.link, 'get', '/mine', undefined, ana.token).expect(200); // nothing of all this changed her access
      expect((await p.call('get', '/leave-requests/settings')).body.link).toBe(p.link);
    });

    it('a manager only for people of their own branches', async () => {
      const p = await makePlace();
      const [ana, ben, dee] = [await p.staff('Ana'), await p.staff('Ben', { primaryBranchId: p.south }), await p.staff('Dee', { primaryBranchId: p.south })];
      const [a, b] = [await ana.asked(p.vacation, day(8)), await ben.asked(p.vacation, day(8))];
      await p.approve(await dee.asked(p.vacation, day(8)), [day(8)]).expect(200);
      const manager = await login('MANAGER', p.id, p.north);
      const as = (m: Method, path: string, body?: object) => p.call(m, `/leave-requests${path}`, body, manager);
      expect((await as('get', '?show=all')).body.requests.map((r: any) => r.name)).toEqual(['Ana Sample']);
      expect((await as('get', '/count')).body.waiting).toBe(1);
      expect((await as('get', `/${a}/look`)).body.others).toEqual([]);
      expect((await p.look(a)).others).toEqual([{ name: 'Dee Sample', dates: [day(8)] }]);
      for (const res of [
        ['get', `/${b}/look`], ['post', `/${b}/approve`, { dates: [day(8)] }], ['post', `/${b}/decline`, { reason: 'No thanks' }],
        ['get', `/people/${ben.id}/access`], ['post', `/people/${ben.id}/access`], ['delete', `/people/${ben.id}/access`],
        ['put', '/settings', { isOn: false }], ['post', '/settings/new-link'],
      ] as [Method, string, object?][]) expect([res[1], (await as(...res)).status]).toEqual([res[1], 403]);
      await as('post', `/${a}/approve`, { dates: [day(8)] }).expect(200);
      expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: b } })).status).toBe('WAITING');
    });

    it('view only changes nothing, full access and a super admin do', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const [a, b] = [await ana.asked(p.vacation, day(8)), await ana.asked(p.vacation, day(9))];
      const { token } = (await http(admin, 'post', '/admin/view-as', { tenantId: p.id }).expect(201)).body;
      await p.call('get', '/leave-requests?show=waiting', undefined, token).expect(200);
      const changes: [Method, string, object?][] = [
        ['post', `/${a}/approve`, { dates: [day(8)] }], ['post', `/${a}/decline`, { reason: 'No thanks' }], ['put', '/settings', { isOn: false }],
        ['post', '/settings/new-link'], ['post', `/people/${ana.id}/access`], ['delete', `/people/${ana.id}/access`],
      ];
      for (const [m, path, body] of changes) expect(await status(p.call(m, `/leave-requests${path}`, body, token))).toEqual([403, 'VIEW_ONLY']);
      expect((await ana.mine()).requests).toHaveLength(2);
      await http(token, 'post', '/admin/view-as/full-access', { reason: 'Helping the owner' }).expect(200);
      await p.approve(a, [day(8)], token).expect(200);
      await p.approve(b, [day(9)], admin).expect(200);
      await http(admin, 'get', '/admin/leave-requests/count').expect(400); // no place picked
    });
  });

  describe('approving', () => {
    /** Everything that counts: marks, balances and pay. */
    const counts = async (p: Place, memberId: string) =>
      JSON.stringify([
        await workDays.daysFor(p.id, [memberId], day(-10), day(12)),
        (await p.call('get', `/work-days/people/${memberId}/leave?year=${YEAR}`).expect(200)).body,
        (await p.call('get', `/work-days/marks?from=${day(-10)}&to=${day(12)}`).expect(200)).body,
        (await p.call('get', `/staff-pay/period?from=${day(-10)}&to=${day(-1)}`).expect(200)).body.people,
      ]);

    it('a waiting, declined or cancelled request changes no mark, balance or pay; approving does', async () => {
      const p = await makePlace();
      await p.call('put', '/staff-pay/settings', { schedule: 'OWN_DATES' }).expect(200);
      const ana = await p.staff('Ana');
      const before = await counts(p, ana.id);
      const [one, two] = [await ana.asked(p.sick, day(-3)), await ana.asked(p.vacation, day(8), day(9))];
      expect(await counts(p, ana.id)).toBe(before);
      await p.decline(one).expect(200);
      expect(await counts(p, ana.id)).toBe(before);
      await page(p.link, 'post', `/requests/${two}/cancel`, undefined, ana.token).expect(200);
      expect(await counts(p, ana.id)).toBe(before);
      expect((await ana.mine()).requests.map((r: any) => [r.status, r.reason])).toEqual([['CANCELLED', null], ['DECLINED', 'Too busy that week']]);
      for (const id of [one, two]) expect((await p.approve(id, [day(-3)])).status).toBe(409);

      const three = await ana.asked(p.sick, day(-3), day(-2), { note: 'Fever' });
      expect(await p.look(three)).toMatchObject({ problem: null, askedDays: 2, found: { days: 2, dates: [day(-3), day(-2)] } });
      await p.approve(three, [day(-3), day(-2)]).expect(200);
      expect(await counts(p, ana.id)).not.toBe(before);
      const leaves = await prisma.leave.findMany({ where: { memberId: ana.id }, include: { days: true } });
      expect(leaves).toHaveLength(1);
      expect(leaves[0]).toMatchObject({ dayCount: 2, note: 'Fever', paid: true, createdByName: 'Test OWNER' });
      expect(leaves[0].days).toHaveLength(2);

      // The same as leave a manager adds: remove it, add it by hand, and everything reads the same
      const without = (s: string) => s.replace(/"(id|leaveId|at)":"[^"]*"/g, '');
      const approved = without(JSON.stringify(await workDays.daysFor(p.id, [ana.id], day(-10), day(12))));
      await p.call('delete', `/work-days/leave/${leaves[0].id}`).expect(200);
      expect((await ana.mine()).requests[0].status).toBe('REMOVED');
      await p.call('post', '/work-days/leave', { memberId: ana.id, kindId: p.sick, from: day(-3), to: day(-2), half: false }).expect(201);
      expect(without(JSON.stringify(await workDays.daysFor(p.id, [ana.id], day(-10), day(12))))).toBe(approved);
    });

    it('many answers at once give one leave and one answer', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const id = await ana.asked(p.vacation, day(8), day(9));
      const dates = [day(8), day(9)];
      const all = await Promise.all([
        p.approve(id, dates), p.approve(id, dates), p.approve(id, dates), p.approve(id, dates), p.decline(id), page(p.link, 'post', `/requests/${id}/cancel`, undefined, ana.token),
      ]);
      expect(all.filter((r) => r.status === 200)).toHaveLength(1);
      expect(all.filter((r) => r.status === 409)).toHaveLength(5);
      const request = await prisma.leaveRequest.findUniqueOrThrow({ where: { id } });
      expect(await prisma.leave.count({ where: { memberId: ana.id } })).toBe(request.status === 'APPROVED' ? 1 : 0);
      expect(!!request.leaveId).toBe(request.status === 'APPROVED');

      const next = await ana.asked(p.vacation, day(20));
      const two = await Promise.all([p.approve(next, [day(20)]), p.approve(next, [day(20)])]);
      expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await prisma.leave.count({ where: { memberId: ana.id, from: day(20) } })).toBe(1);
    });

    it('a changed schedule must be seen first', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const id = await ana.asked(p.vacation, day(8), day(10));
      await p.call('post', '/work-days/holidays', { date: day(9), name: 'Fiesta', kind: 'SPECIAL' }).expect(201);
      expect(await status(p.approve(id, [day(8), day(9), day(10)]))).toEqual([409, 'DAYS_CHANGED']);
      expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id } })).status).toBe('WAITING');
      expect(await p.look(id)).toMatchObject({ askedDays: 3, found: { days: 2, dates: [day(8), day(10)] } });
      await p.approve(id, [day(8), day(10)]).expect(200);
      expect((await prisma.leave.findFirstOrThrow({ where: { memberId: ana.id } })).dayCount).toBe(2);

      const later = await ana.asked(p.vacation, day(20));
      await p.call('put', `/work-days/people/${ana.id}/schedule`, { scheduleId: null, startsOn: day(15) }).expect(200);
      expect((await p.look(later)).problem).toContain('no work schedule');
      await p.approve(later, [day(20)]).expect(400);
    });

    it('not when pay is locked, the kind is gone or leave was added meanwhile, and it says why', async () => {
      const p = await makePlace();
      const ana = await p.staff('Ana');
      const [locked, taken, gone] = [await ana.asked(p.sick, day(-3)), await ana.asked(p.vacation, day(8)), await ana.asked(p.vacation, day(12))];
      await p.call('put', '/staff-pay/settings', { schedule: 'OWN_DATES' }).expect(200);
      const range = { from: day(-10), to: day(-1) };
      await prisma.event.createMany({ data: ['08:00', '17:00'].map((t) => ({ gymId: p.north, type: 'ACCESS_ALLOW', memberId: ana.id, createdAt: at(day(-5), t) })) });
      const { fingerprint } = (await p.call('get', `/staff-pay/period?from=${range.from}&to=${range.to}`).expect(200)).body;
      const { record } = (await p.call('post', '/staff-pay/lock', { ...range, fingerprint, emptyIsFine: true }).expect(201)).body;
      expect((await p.look(locked)).problem).toContain('locked for pay');
      const no = await p.approve(locked, [day(-3)]);
      expect([no.status, no.body.message]).toEqual([409, expect.stringContaining('locked for pay')]);
      expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: locked } })).status).toBe('WAITING');
      await p.call('post', `/staff-pay/records/${record.id}/reopen`, { reason: 'Test' }).expect(201);
      await p.approve(locked, [day(-3)]).expect(200);

      await p.call('post', '/work-days/leave', { memberId: ana.id, kindId: p.sick, from: day(8), to: day(8), half: false }).expect(201);
      expect((await p.look(taken)).problem).toContain('is on leave on');
      await p.approve(taken, [day(8)]).expect(409);
      await p.decline(taken).expect(200);
      await p.call('patch', `/work-days/leave-kinds/${p.vacation}`, { archived: true }).expect(200);
      expect((await p.look(gone)).problem).toContain('was removed');
      await p.approve(gone, [day(12)]).expect(400);
      await p.decline(gone, 'x').expect(400); // a reason is needed
    });
  });
});
