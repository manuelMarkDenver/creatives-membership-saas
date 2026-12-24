/**
 * Who may use Staff pay, who may change that, and the Accountant login: tries to get round the rules as each
 * kind of login, as another place's owner and as a super admin viewing a place as its owner.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { Controller, Get, INestApplication, RequestMethod, UseGuards, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthGuard } from '../src/core/auth/auth.guard';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PayOnly } from '../src/core/guard/pay-access';
import { RBACGuard } from '../src/core/guard/rbac.guard';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { localDateOf } from '../src/modules/access/hours-report';
import { countBillablePeople } from '../src/modules/billing/billable-people';
import { newBillingRecord } from '../src/modules/billing/billing-records';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Login {
  id: string;
  email: string;
  token: string;
}

/** Stands in for Staff pay, and for a new route somebody forgot to protect. */
@Controller('probe')
@UseGuards(AuthGuard, RBACGuard)
class ProbeController {
  @Get('pay')
  @PayOnly()
  pay() {
    return { pay: true };
  }

  @Get('forgotten')
  forgotten() {
    return {};
  }
}

describe('Staff pay access (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: Login;

  const call = (method: Method, path: string, token: string, body?: object, place?: string) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    if (place) req.set('x-tenant-id', place);
    return body ? req.send(body) : req;
  };

  async function login(role: Role, tenantId: string | null, branchId?: string): Promise<Login> {
    const user = await prisma.user.create({
      data: {
        firstName: role, lastName: 'Test', email: `${randomUUID()}@example.test`, role, tenantId, emailVerified: true,
      },
    });
    if (branchId && tenantId) {
      await prisma.gymUserBranch.create({ data: { userId: user.id, branchId, tenantId, accessLevel: 'MANAGER_ACCESS' } });
    }
    return { id: user.id, email: user.email!, token: signLoginToken(user) };
  }

  async function makePlace(staffPay = true) {
    const { id } = await prisma.tenant.create({
      data: {
        name: 'Access Test', slug: `access-${randomUUID()}`, category: 'GYM', placeType: 'gym',
        featureOverrides: { staffPay }, billing: { create: newBillingRecord('gym') },
        adminEmailRecipients: ['private@example.test'],
        branches: { create: { name: 'Main', isMainBranch: true } },
      },
      include: { branches: true },
    });
    const branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: id } })).id;
    const [owner, manager, manager2, staff, accountant] = await Promise.all([
      login('OWNER', id),
      login('MANAGER', id, branchId),
      login('MANAGER', id, branchId),
      login('STAFF', id, branchId),
      login('ACCOUNTANT', id),
    ]);
    const give = (who: Login, by: Login | string, allowed: unknown = true) =>
      call('put', `/admin/staff-logins/${who.id}/pay-access`, typeof by === 'string' ? by : by.token, { allowed }, id);
    return { id, branchId, owner, manager, manager2, staff, accountant, give };
  }

  const mayPay = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).canManagePay;
  const changes = (loginId: string) =>
    prisma.authEvent.findMany({ where: { meta: { path: ['loginId'], equals: loginId } }, orderBy: { createdAt: 'asc' } });
  async function viewAs(tenantId: string, full = false) {
    const { token } = (await call('post', '/admin/view-as', admin.token, { tenantId }).expect(201)).body;
    if (full) await call('post', '/admin/view-as/full-access', token, { reason: 'Helping the owner' }).expect(200);
    return token as string;
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule], controllers: [ProbeController] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    admin = await login('SUPER_ADMIN', null);
  }, 60000);
  afterAll(() => app.close());

  describe('giving and taking the permission', () => {
    it('works from the next request, for a manager and an accountant, and is recorded', async () => {
      const p = await makePlace();
      for (const who of [p.manager, p.accountant]) {
        const pay = () => call('get', '/probe/pay', who.token);
        expect((await pay().expect(403)).body.message).toContain('Access denied'); // doesn't sign them out
        await p.give(who, p.owner).expect(200, { canManagePay: true });
        await pay().expect(200);
        expect((await call('get', '/auth/me', who.token)).body.user.canManagePay).toBe(true);
        await p.give(who, p.owner).expect(200); // again: nothing new to record
        await p.give(who, p.owner, false).expect(200, { canManagePay: false });
        await pay().expect(403);
        expect((await call('get', '/auth/me', who.token)).body.user.canManagePay).toBe(false);
        const log = await changes(who.id);
        expect(log.map((e) => [e.type, e.userId, e.tenantId])).toEqual([
          ['PAY_ACCESS_GIVEN', p.owner.id, p.id],
          ['PAY_ACCESS_TAKEN', p.owner.id, p.id],
        ]);
      }
    });

    it('the owner and a super admin need no permission; staff and members never pass', async () => {
      const p = await makePlace();
      await call('get', '/probe/pay', p.owner.token).expect(200);
      await call('get', '/probe/pay', admin.token).expect(200);
      const member = await login('CLIENT', p.id);
      // Even with the flag left in the database
      await prisma.user.updateMany({ where: { id: { in: [p.staff.id, member.id] } }, data: { canManagePay: true } });
      await call('get', '/probe/pay', p.staff.token).expect(403);
      await call('get', '/probe/pay', member.token).expect(403);
    });

    it('nobody but the owner or a super admin can give it, not even someone who has it', async () => {
      const p = await makePlace();
      await p.give(p.manager, p.owner).expect(200);
      await p.give(p.accountant, p.owner).expect(200);
      for (const by of [p.manager, p.manager2, p.staff, p.accountant]) {
        await p.give(p.manager2, by).expect(403);
        await p.give(by, by).expect(403);
        await p.give(p.manager, by, false).expect(403);
      }
      expect(await mayPay(p.manager2.id)).toBe(false);
      expect(await mayPay(p.manager.id)).toBe(true);
      await p.give(p.manager2, admin).expect(200);
    });

    it("another place's owner gets a 404, whatever place they name", async () => {
      const [p, other] = [await makePlace(), await makePlace()];
      await p.give(p.manager, other.owner).expect(404);
      await p.give(p.manager, p.owner).expect(200);
      await p.give(p.manager, other.owner, false).expect(404);
      expect(await mayPay(p.manager.id)).toBe(true);
    });

    it('only where the add-on is on, only to managers and accountants, only true or false', async () => {
      const off = await makePlace(false);
      await off.give(off.manager, off.owner).expect(400);
      const p = await makePlace();
      await p.give(p.staff, p.owner).expect(400);
      await p.give(p.owner, p.owner).expect(400);
      for (const wrong of ['true', 1, null, {}]) await p.give(p.manager, p.owner, wrong).expect(400);
      await call('put', `/admin/staff-logins/${p.manager.id}/pay-access`, p.owner.token, {}).expect(400);
      expect(await mayPay(p.manager.id)).toBe(false);
      // Taking it away works when the add-on was switched off meanwhile
      await p.give(p.manager, p.owner).expect(200);
      await prisma.tenant.update({ where: { id: p.id }, data: { featureOverrides: { staffPay: false } } });
      await p.give(p.manager, p.owner, false).expect(200);
      expect(await mayPay(p.manager.id)).toBe(false);
    });

    it('no other route takes the field', async () => {
      const p = await makePlace();
      const extra = { canManagePay: true };
      for (const by of [p.owner, p.manager]) {
        await call('patch', `/gym/users/${p.manager.id}`, by.token, extra, p.id).expect(400);
        await call('patch', `/gym/users/${p.manager.id}`, by.token, { firstName: 'X', ...extra }, p.id).expect(400);
        await call('post', '/gym/users', by.token, { firstName: 'A', lastName: 'B', role: 'MANAGER', ...extra }, p.id).expect(400);
      }
      // Inside the fields that take anything
      const free = { businessData: extra, profileMetadata: extra, notifications: extra };
      await call('patch', `/gym/users/${p.manager.id}`, p.manager.token, free, p.id);
      await call('put', '/tenants/current/settings', p.owner.token, { ...extra, users: { updateMany: extra } }, p.id);
      expect(await prisma.user.count({ where: { tenantId: p.id, canManagePay: true } })).toBe(0);
    });

    it('goes away with the role, and does not come back with it', async () => {
      const p = await makePlace();
      await p.give(p.manager, p.owner).expect(200);
      const role = (r: string) => call('patch', `/gym/users/${p.manager.id}`, p.owner.token, { role: r }, p.id).expect(200);
      await role('STAFF');
      expect(await mayPay(p.manager.id)).toBe(false);
      await role('MANAGER');
      expect(await mayPay(p.manager.id)).toBe(false);
      expect((await changes(p.manager.id)).map((e) => e.type)).toEqual([
        'PAY_ACCESS_GIVEN', 'LOGIN_ROLE', 'PAY_ACCESS_TAKEN', 'LOGIN_ROLE',
      ]);
    });

    it("a manager can't take over, remove or let back in a login that sees pay", async () => {
      const p = await makePlace();
      await p.give(p.manager2, p.owner).expect(200);
      for (const target of [p.manager2, p.accountant]) {
        const path = `/gym/users/${target.id}`;
        const tries: [Method, string, object?][] = [
          ['patch', path, { email: p.manager.email.replace('@', '+x@') }],
          ['patch', path, { role: 'STAFF' }],
          ['patch', path, { deletedAt: new Date().toISOString() }],
          ['post', `${path}/soft-delete`, { reason: 'x' }],
          ['post', `${path}/restore`, { reason: 'x' }],
          ['delete', `${path}/photo`],
          ['delete', path],
        ];
        for (const [method, url, body] of tries) {
          const res = await call(method, url, p.manager.token, body, p.id);
          expect([method, url, res.status]).toEqual([method, url, 403]);
        }
        expect(await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({
          email: target.email, deletedAt: null,
        });
      }
      // Their own name they can still change
      await call('patch', `/gym/users/${p.manager2.id}`, p.manager2.token, { firstName: 'New' }, p.id).expect(200);
    });

    it('the public event log takes no made-up permission changes', async () => {
      const p = await makePlace();
      for (const type of ['PAY_ACCESS_GIVEN', 'LOGIN_ROLE', 'VIEW_AS_START', 'OFFICIAL_RATE_CONFIRMED']) {
        await request(app.getHttpServer()).post('/api/v1/auth/events').send({ type, userId: p.owner.id, tenantId: p.id });
      }
      expect(await prisma.authEvent.count({ where: { tenantId: p.id } })).toBe(0);
      await request(app.getHttpServer()).post('/api/v1/auth/events').send({ type: 'LOGIN', userId: p.owner.id, tenantId: p.id });
      expect(await prisma.authEvent.count({ where: { tenantId: p.id } })).toBe(1);
    });
  });

  describe('a super admin viewing the place as its owner', () => {
    it('sees pay, changes the permission only with full access, under their own name', async () => {
      const p = await makePlace();
      const look = await viewAs(p.id);
      await call('get', '/probe/pay', look).expect(200);
      await p.give(p.manager, look).expect(403);
      const full = await viewAs(p.id, true);
      await p.give(p.manager, full).expect(200);
      expect((await changes(p.manager.id)).map((e) => e.userId)).toEqual([admin.id]);
      await call('post', '/admin/view-as/end', full).expect(200);
      await p.give(p.manager, full, false).expect(401);
      expect(await mayPay(p.manager.id)).toBe(true);
    });

    it('reaches no other place', async () => {
      const [p, other] = [await makePlace(), await makePlace()];
      await other.give(other.manager, await viewAs(p.id, true)).expect(404);
      expect(await mayPay(other.manager.id)).toBe(false);
    });
  });

  describe('the Accountant login', () => {
    /** All an accountant without the permission can open. Anything else on the server must say 403. */
    const OPEN = [
      'GET /auth/me', 'POST /auth/change-password', 'POST /auth/set-google-password', 'GET /tenants/:id',
      'GET /place-types/current', 'GET /admin/hours', 'GET /admin/hours/dashboard', 'GET /admin/devices', 'POST /admin/hours/corrections',
      'GET /admin/activities', 'GET /admin/activities/staff',
      'GET /admin/work-days/schedules', 'GET /admin/work-days/people/:memberId/schedule', 'GET /admin/work-days/holidays',
      'GET /admin/work-days/marks', 'GET /admin/work-days/leave-kinds', 'GET /admin/work-days/people/:memberId/leave',
      'POST /admin/work-days/leave/preview', 'POST /admin/work-days/leave',
      'GET /admin/leave-requests', 'GET /admin/leave-requests/count', 'GET /admin/leave-requests/:id/look',
    ];

    /** Every route that asks for a sign-in, read from the server itself, so new ones are tried too. */
    function signedInRoutes() {
      const found: { name: string; method: Method; path: string }[] = [];
      for (const module of app.get(ModulesContainer).values()) {
        for (const { metatype } of module.controllers.values()) {
          if (!metatype) continue;
          const proto = metatype.prototype as Record<string, unknown>;
          const own = (Reflect.getMetadata(GUARDS_METADATA, metatype) ?? []) as unknown[];
          for (const key of Object.getOwnPropertyNames(proto)) {
            const handler = proto[key];
            if (key === 'constructor' || typeof handler !== 'function' || Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
            const guards = [...own, ...((Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as unknown[])];
            if (!guards.includes(AuthGuard)) continue;
            const path = [metatype, handler]
              .map((t) => String(Reflect.getMetadata(PATH_METADATA, t)).replace(/^\/|\/$/g, ''))
              .filter(Boolean)
              .join('/');
            const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
            found.push({ name: `${method} /${path}`, method: method.toLowerCase() as Method, path: `/${path}` });
          }
        }
      }
      return found;
    }

    it('is refused by every route but its own few, new ones included', async () => {
      const p = await makePlace();
      const routes = signedInRoutes();
      expect(routes.length).toBeGreaterThan(150);
      expect(routes.map((r) => r.name)).toEqual(expect.arrayContaining([...OPEN, 'GET /probe/forgotten']));
      const wrong: string[] = [];
      for (const r of routes) {
        if (OPEN.includes(r.name)) continue;
        const path = r.path.replace(/:(\w+)/g, (_, key: string) => (key === 'tenantId' ? p.id : key === 'branchId' ? p.branchId : randomUUID()));
        const res = await call(r.method, path, p.accountant.token, r.method === 'get' ? undefined : {}, p.id);
        if (res.status !== 403 || !String(res.body.message).includes('Access denied')) wrong.push(`${r.name}: ${res.status}`);
      }
      expect(wrong).toEqual([]);
    }, 60000);

    it('its own few work, without the settings and addresses of the place', async () => {
      const p = await makePlace();
      const me = (await call('get', '/auth/me', p.accountant.token).expect(200)).body.user;
      expect(me).toMatchObject({ role: 'ACCOUNTANT', canManagePay: false, tenantId: p.id });
      const place = (await call('get', `/tenants/${p.id}`, p.accountant.token).expect(200)).body;
      expect(place).toMatchObject({ id: p.id, name: 'Access Test' });
      expect(JSON.stringify([me.tenant, place])).not.toContain('private@example.test');
      expect(JSON.stringify([me.tenant, place])).not.toContain(p.owner.email);
      await call('get', '/place-types/current', p.accountant.token).expect(200);
      await call('get', '/admin/activities', p.accountant.token, undefined, p.id).expect(200);
      const other = await makePlace();
      await call('get', `/tenants/${other.id}`, p.accountant.token).expect(404);
    });

    it('sees and corrects hours of the whole place, under their name, and of no other place', async () => {
      const p = await makePlace();
      const second = await prisma.branch.create({ data: { tenantId: p.id, name: 'Second' } });
      const today = localDateOf(new Date(Date.now() - 24 * 3600e3));
      const person = await prisma.user.create({
        data: {
          firstName: 'Ana', lastName: 'Sample', role: 'CLIENT', tenantId: p.id,
          gymMemberProfile: { create: { tenantId: p.id, primaryBranchId: second.id, isStaff: true } },
        },
      });
      await prisma.event.create({
        data: { gymId: second.id, type: 'ACCESS_ALLOW', memberId: person.id, createdAt: new Date(`${today}T09:00:00+08:00`) },
      });
      const hours = (token: string) =>
        call('get', `/admin/hours?from=${today}&to=${today}`, token, undefined, p.id).expect(200).then((r) => r.body);
      expect((await hours(p.accountant.token)).rows).toHaveLength(1);
      const fix = {
        memberId: person.id, date: today, reason: 'Forgot to tap out',
        items: [{ action: 'ADD', kind: 'TAP', branchId: second.id, at: new Date(`${today}T17:00:00+08:00`).toISOString() }],
      };
      await call('post', '/admin/hours/corrections', p.accountant.token, fix, p.id).expect(201);
      const saved = await prisma.eventCorrection.findMany({ where: { tenantId: p.id } });
      expect(saved.map((c) => c.createdById)).toEqual([p.accountant.id]);
      expect(JSON.stringify((await hours(p.owner.token)).rows[0].corrections)).toContain('ACCOUNTANT Test');

      const other = await makePlace();
      expect((await hours(other.accountant.token)).rows).toHaveLength(0);
      await call('post', '/admin/hours/corrections', other.accountant.token, fix, p.id).expect((r) => {
        if (r.status < 400) throw new Error(`Corrected another place's hours: ${r.status}`);
      });
      expect(await prisma.eventCorrection.count({ where: { tenantId: p.id } })).toBe(1);
    });

    it('only the owner makes one', async () => {
      const p = await makePlace();
      const body = { firstName: 'Ac', lastName: 'Count', email: `${randomUUID()}@example.test`, role: 'ACCOUNTANT' };
      await call('post', '/gym/users', p.manager.token, body, p.id).expect(403);
      await call('patch', `/gym/users/${p.staff.id}`, p.manager.token, { role: 'ACCOUNTANT' }, p.id).expect(403);
      const made = (await call('post', '/gym/users', p.owner.token, body, p.id).expect(201)).body;
      expect(made).toMatchObject({ role: 'ACCOUNTANT', canManagePay: false });
      expect((await changes(made.id))[0]).toMatchObject({ type: 'LOGIN_ROLE', userId: p.owner.id });
    });

    it('is not billed, not a member, and has no tablet PIN', async () => {
      const p = await makePlace();
      expect(await countBillablePeople(prisma, p.id)).toBe(0);
      const members = (await call('get', `/gym/users/tenant/${p.id}?role=CLIENT`, p.owner.token, undefined, p.id)).body;
      expect(members).toEqual([]);
      await call('put', `/admin/staff/${p.accountant.id}/kiosk-pin`, p.owner.token, { pin: '4321' }).expect(404);

      // Staff with a PIN who becomes the accountant: the tablet is told to forget them
      await call('put', `/admin/staff/${p.staff.id}/kiosk-pin`, p.owner.token, { pin: '8642' }).expect(200);
      const terminals = app.get(TerminalsService);
      const { id: terminalId, secret } = await terminals.createTerminal({ tenantId: p.id, branchId: p.branchId, name: 'Front' });
      const pull = async (since?: string) =>
        (
          await request(app.getHttpServer())
            .get(`/api/v1/sync/pull${since ? `?cursor=${encodeURIComponent(since)}` : ''}`)
            .set('x-terminal-id-encoded', Buffer.from(terminalId).toString('base64'))
            .set('x-terminal-secret-encoded', Buffer.from(secret).toString('base64'))
            .expect(200)
        ).body;
      const first = await pull();
      expect(first.changes.staff.map((s: { id: string }) => s.id)).toEqual([p.staff.id]);
      await call('patch', `/gym/users/${p.staff.id}`, p.owner.token, { role: 'ACCOUNTANT' }, p.id).expect(200);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: p.staff.id }, omit: { kioskPinHash: false } });
      expect(row.kioskPinHash).toBeNull();
      const later = await pull(first.nextCursor);
      expect(later.changes.staff.find((s: { id: string }) => s.id === p.staff.id)).toMatchObject({ disabled: true, pinHash: '' });
      expect((await pull()).changes.staff).toEqual([]);
    });

    it('stops at once when removed', async () => {
      const p = await makePlace();
      await call('get', `/admin/hours/dashboard`, p.accountant.token).expect(200);
      await call('post', `/gym/users/${p.accountant.id}/soft-delete`, p.owner.token, { reason: 'Left' }, p.id).expect(201);
      await call('get', `/admin/hours/dashboard`, p.accountant.token).expect(401);
    });
  });
});
