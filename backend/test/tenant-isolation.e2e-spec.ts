/**
 * Every route that takes a record id is limited to the caller's tenant: another tenant's owner gets
 * 404 and nothing changes; the tenant's own owner succeeds. Real sign-ins and signed tokens.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signEmailVerificationToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { STORAGE_PROVIDER } from '../src/core/storage/storage.module';

const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = 'e2e-password-1';

interface Place {
  tenantId: string;
  branchId: string;
  branch2Id: string;
  planId: string;
  owner: string; // tokens
  manager: string;
  ownerId: string;
  managerId: string;
}

describe('Tenant isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordHash: string;
  let a: Place;
  let b: Place;
  let admin: string;

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = (
    method: Method,
    path: string,
    token: string,
    body?: object,
    tenantHeader?: string,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);
    if (tenantHeader) req.set('x-tenant-id', tenantHeader);
    return body ? req.send(body) : req;
  };

  async function signIn(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(201);
    return res.body.data.token;
  }

  async function user(
    role: 'OWNER' | 'MANAGER' | 'STAFF' | 'CLIENT' | 'SUPER_ADMIN',
    tenantId: string | null,
  ) {
    const email = `${role.toLowerCase()}-${randomUUID()}@example.test`;
    return prisma.user.create({
      data: {
        firstName: role,
        lastName: 'Test',
        email,
        role,
        tenantId,
        password: passwordHash,
        emailVerified: true,
      },
    });
  }

  async function place(): Promise<Place> {
    const { id: tenantId } = await prisma.tenant.create({
      data: {
        name: `Gym ${randomUUID()}`,
        slug: `iso-${randomUUID()}`,
        category: 'GYM',
        freeBranchOverride: 50,
      },
    });
    const branch = (name: string) =>
      prisma.branch.create({ data: { tenantId, name } });
    const branchId = (await branch('First')).id;
    const branch2Id = (await branch('Second')).id;
    const plan = await prisma.gymMembershipPlan.create({
      data: {
        tenantId,
        name: 'Monthly',
        price: 1000,
        duration: 30,
        type: 'MONTHLY',
      },
    });
    const owner = await user('OWNER', tenantId);
    const manager = await user('MANAGER', tenantId);
    await prisma.gymUserBranch.create({
      data: {
        userId: manager.id,
        branchId,
        tenantId,
        accessLevel: 'MANAGER_ACCESS',
      },
    });
    return {
      tenantId,
      branchId,
      branch2Id,
      planId: plan.id,
      ownerId: owner.id,
      managerId: manager.id,
      owner: await signIn(owner.email!),
      manager: await signIn(manager.email!),
    };
  }

  /** A member of place A. sub: their latest subscription, if any. */
  async function member(
    sub?: 'ACTIVE' | 'CANCELLED' | 'EXPIRED',
    opts: { branchId?: string; deleted?: boolean; card?: 'on' | 'off' } = {},
  ) {
    const primaryBranchId = opts.branchId ?? a.branchId;
    const u = await prisma.user.create({
      data: {
        firstName: 'Mem',
        lastName: 'Ber',
        role: 'CLIENT',
        tenantId: a.tenantId,
      },
    });
    const uid = opts.card ? `C-${randomUUID()}` : null;
    await prisma.gymMemberProfile.create({
      data: {
        userId: u.id,
        tenantId: a.tenantId,
        role: 'GYM_MEMBER',
        status: 'ACTIVE',
        primaryBranchId,
        cardStatus:
          opts.card === 'on' ? 'ACTIVE' : opts.card ? 'DISABLED' : 'NO_CARD',
        cardUid: uid,
        deletedAt: opts.deleted ? new Date() : null,
      },
    });
    if (uid) {
      await prisma.inventoryCard.create({
        data: { uid, allocatedGymId: primaryBranchId, status: 'ASSIGNED' },
      });
      await prisma.card.create({
        data: {
          uid,
          gymId: primaryBranchId,
          memberId: u.id,
          type: 'MONTHLY',
          active: opts.card === 'on',
        },
      });
    }
    if (sub) {
      await prisma.gymMemberSubscription.create({
        data: {
          tenantId: a.tenantId,
          cancelledAt: sub === 'CANCELLED' ? new Date() : null,
          branchId: primaryBranchId,
          memberId: u.id,
          gymMembershipPlanId: a.planId,
          status: sub,
          startDate: new Date(Date.now() - 20 * DAY),
          endDate: new Date(Date.now() + (sub === 'EXPIRED' ? -1 : 10) * DAY),
          price: 1000,
        },
      });
    }
    return { id: u.id, uid };
  }

  const newBranch = async (isActive = true) =>
    (
      await prisma.branch.create({
        data: { tenantId: a.tenantId, name: `Extra ${randomUUID()}`, isActive },
      })
    ).id;
  const dailyEntry = async (
    status: 'RECORDED' | 'VOIDED',
    gymId = a.branchId,
  ) =>
    (
      await prisma.dailyEntry.create({
        data: {
          gymId,
          cardUid: 'DAILY',
          amount: 150,
          status,
          occurredAt: new Date(),
        },
      })
    ).id;
  const availableCard = (gymId: string) =>
    prisma.inventoryCard.create({
      data: {
        uid: `INV-${randomUUID()}`,
        allocatedGymId: gymId,
        status: 'AVAILABLE',
      },
    });
  const pending = async (gymId: string) => {
    const m = await member(undefined, { branchId: gymId });
    await prisma.pendingMemberAssignment.create({
      data: {
        gymId,
        memberId: m.id,
        purpose: 'ONBOARD',
        expiresAt: new Date(Date.now() + 600_000),
        createdByUserId: a.ownerId,
      },
    });
  };
  const template = async (tenantId: string | null = a.tenantId) =>
    (
      await prisma.emailTemplate.create({
        data: {
          tenantId,
          templateType: 'welcome',
          name: 'T',
          subject: 'S',
          htmlContent: 'H',
        },
      })
    ).id;

  beforeAll(async () => {
    const storage = {
      uploadMemberPhoto: jest
        .fn()
        .mockResolvedValue({ url: 'https://photos.example.test/p.jpg' }),
      deleteMemberPhoto: jest.fn().mockResolvedValue(undefined),
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(STORAGE_PROVIDER)
      .useValue(storage)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    prisma = app.get(PrismaService);
    passwordHash = await bcrypt.hash(PASSWORD, 4);
    a = await place();
    b = await place();
    admin = await signIn((await user('SUPER_ADMIN', null)).email!);
  });

  afterAll(async () => {
    await app?.close();
  });

  /** [method, route, makes a record of place A and gives the path, body] */
  const cases: [Method, string, () => Promise<string>, (() => object)?][] = [
    // members
    [
      'post',
      'gym/members/:id/renew',
      async () => `/gym/members/${(await member('EXPIRED')).id}/renew`,
      () => ({ membershipPlanId: a.planId }),
    ],
    [
      'post',
      'gym/members/:id/renew-membership',
      async () =>
        `/gym/members/${(await member('ACTIVE')).id}/renew-membership`,
      () => ({ days: 30, amount: 500 }),
    ],
    [
      'post',
      'gym/members/:id/cancel',
      async () => `/gym/members/${(await member('ACTIVE')).id}/cancel`,
      () => ({ reason: 'x' }),
    ],
    [
      'post',
      'gym/members/:id/activate',
      async () => `/gym/members/${(await member('CANCELLED')).id}/activate`,
      () => ({ reason: 'x' }),
    ],
    [
      'post',
      'gym/members/:id/assign-plan',
      async () => `/gym/members/${(await member()).id}/assign-plan`,
      () => ({ membershipPlanId: a.planId }),
    ],
    [
      'post',
      'gym/members/:id/assign-card',
      async () => {
        await availableCard(a.branchId);
        return `/gym/members/${(await member()).id}/assign-card`;
      },
      () => ({}),
    ],
    [
      'post',
      'gym/members/:id/soft-delete',
      async () => `/gym/members/${(await member()).id}/soft-delete`,
      () => ({ reason: 'x' }),
    ],
    [
      'post',
      'gym/members/:id/restore',
      async () =>
        `/gym/members/${(await member(undefined, { deleted: true })).id}/restore`,
      () => ({ reason: 'x' }),
    ],
    [
      'get',
      'gym/members/:id/status',
      async () => `/gym/members/${(await member()).id}/status`,
    ],
    [
      'get',
      'gym/members/:id/history',
      async () => `/gym/members/${(await member()).id}/history`,
    ],
    [
      'get',
      'gym/members/expiring/:tenantId',
      async () => `/gym/members/expiring/${a.tenantId}`,
    ],
    [
      'get',
      'gym/members/expiring/:tenantId/notifications',
      async () => `/gym/members/expiring/${a.tenantId}/notifications`,
    ],
    [
      'get',
      'gym/members/expiring-count/:tenantId',
      async () => `/gym/members/expiring-count/${a.tenantId}`,
    ],
    // cards
    [
      'post',
      'admin/members/:id/assign-card',
      async () => {
        await availableCard(a.branchId);
        return `/admin/members/${(await member()).id}/assign-card`;
      },
      () => ({}),
    ],
    [
      'post',
      'admin/members/:id/replace/start',
      async () => {
        await availableCard(a.branchId);
        return `/admin/members/${(await member('ACTIVE', { card: 'on' })).id}/replace/start`;
      },
    ],
    [
      'post',
      'admin/members/:id/disable-card',
      async () =>
        `/admin/members/${(await member('ACTIVE', { card: 'on' })).id}/disable-card`,
      () => ({}),
    ],
    [
      'post',
      'admin/members/:id/cancel',
      async () => `/admin/members/${(await member('ACTIVE')).id}/cancel`,
      () => ({}),
    ],
    [
      'get',
      'admin/members/pending-assignment',
      async () => {
        const id = await newBranch();
        await pending(id);
        return `/admin/members/pending-assignment?gymId=${id}`;
      },
    ],
    [
      'delete',
      'admin/members/pending-assignment',
      async () => {
        const id = await newBranch();
        await pending(id);
        return `/admin/members/pending-assignment?gymId=${id}`;
      },
    ],
    // daily
    [
      'post',
      'admin/daily-entries/:id/void',
      async () => `/admin/daily-entries/${await dailyEntry('RECORDED')}/void`,
      () => ({ reason: 'x' }),
    ],
    [
      'post',
      'admin/daily-entries/:id/unvoid',
      async () => `/admin/daily-entries/${await dailyEntry('VOIDED')}/unvoid`,
      () => ({ reason: 'x' }),
    ],
    // branches
    ['get', 'branches/:id', async () => `/branches/${a.branchId}`],
    [
      'put',
      'branches/:id',
      async () => `/branches/${await newBranch()}`,
      () => ({ address: 'x' }),
    ],
    ['delete', 'branches/:id', async () => `/branches/${await newBranch()}`],
    [
      'put',
      'branches/:id/restore',
      async () => `/branches/${await newBranch(false)}/restore`,
    ],
    ['get', 'branches/:id/users', async () => `/branches/${a.branchId}/users`],
    [
      'delete',
      'branches/:id/force',
      async () => `/branches/${await newBranch()}/force`,
      () => ({ reason: 'x', confirmationText: 'FORCE DELETE' }),
    ],
    [
      'put',
      'branches/:id/users/:userId',
      async () => `/branches/${a.branchId}/users/${a.managerId}`,
      () => ({ accessLevel: 'MANAGER_ACCESS' }),
    ],
    ['get', 'gym/locations/:id', async () => `/gym/locations/${a.branchId}`],
    [
      'put',
      'gym/locations/:id',
      async () => `/gym/locations/${await newBranch()}`,
      () => ({ address: 'x' }),
    ],
    [
      'delete',
      'gym/locations/:id',
      async () => `/gym/locations/${await newBranch()}`,
    ],
    [
      'put',
      'gym/locations/:id/staff/:userId',
      async () => `/gym/locations/${a.branchId}/staff/${a.managerId}`,
      () => ({ accessLevel: 'MANAGER_ACCESS' }),
    ],
    // users
    [
      'get',
      'gym/users?tenantId',
      async () => `/gym/users?tenantId=${a.tenantId}`,
    ],
    [
      'get',
      'gym/users/tenant/:tenantId',
      async () => `/gym/users/tenant/${a.tenantId}`,
    ],
    ['get', 'gym/users/:id', async () => `/gym/users/${(await member()).id}`],
    [
      'patch',
      'gym/users/:id',
      async () => `/gym/users/${(await member()).id}`,
      () => ({ firstName: 'New', primaryBranchId: a.branch2Id }),
    ],
    [
      'delete',
      'gym/users/:id',
      async () => `/gym/users/${(await member()).id}`,
    ],
    [
      'post',
      'gym/users/:id/soft-delete',
      async () => `/gym/users/${(await member()).id}/soft-delete`,
      () => ({ reason: 'x' }),
    ],
    [
      'post',
      'gym/users/:id/restore',
      async () => `/gym/users/${(await member('CANCELLED')).id}/restore`,
      () => ({ reason: 'x' }),
    ],
    [
      'delete',
      'gym/users/:id/photo',
      async () => `/gym/users/${(await member()).id}/photo`,
    ],
    // tenants
    ['get', 'tenants/:id', async () => `/tenants/${a.tenantId}`],
    [
      'get',
      'tenants/:id/onboarding-status',
      async () => `/tenants/${a.tenantId}/onboarding-status`,
    ],
    [
      'post',
      'tenants/:id/complete-onboarding',
      async () => `/tenants/${a.tenantId}/complete-onboarding`,
    ],
    [
      'post',
      'tenants/:id/mark-password-changed',
      async () => `/tenants/${a.tenantId}/mark-password-changed`,
    ],
    // email templates
    [
      'put',
      'email/templates/:id',
      async () => `/email/templates/${await template()}`,
      () => ({ subject: 'New' }),
    ],
    [
      'delete',
      'email/templates/:id',
      async () => `/email/templates/${await template()}`,
    ],
  ];

  const routes = cases.map(([method, route, path, body]) => ({
    method,
    route,
    path,
    body,
  }));

  it.each(routes)(
    '$method $route: 404 for another tenant, works for its own',
    async ({ method, path, body }) => {
      const url = await path();
      const theirs = await call(method, url, b.owner, body?.(), b.tenantId);
      expect([url, theirs.status]).toEqual([url, 404]);
      const own = await call(method, url, a.owner, body?.(), a.tenantId);
      expect([url, own.status, own.status < 300 ? '' : own.body]).toEqual([
        url,
        own.status,
        '',
      ]);
    },
  );

  it.each(routes)(
    '$method $route: a super admin still reaches it',
    async ({ method, path, body }) => {
      const url = await path();
      const res = await call(method, url, admin, body?.(), a.tenantId);
      expect([url, res.status, res.status < 300 ? '' : res.body]).toEqual([
        url,
        res.status,
        '',
      ]);
    },
  );

  it('enable-card and restart need the member to be in the tenant', async () => {
    const off = await member('ACTIVE', { card: 'off' });
    const path = `/admin/members/${off.id}/enable-card`;
    await call('post', path, b.owner, { cardUid: off.uid }).expect(404);
    await call('post', path, a.owner, { cardUid: off.uid }).expect(201);

    const on = await member('ACTIVE', {
      card: 'on',
      branchId: await newBranch(),
    });
    const restart = '/admin/members/pending-assignment/restart';
    await call('post', restart, b.owner, { memberId: on.id }).expect(404);
    await call('post', restart, a.owner, { memberId: on.id }).expect(201);
  });

  it('photo upload is limited to the tenant', async () => {
    const { id } = await member();
    const upload = (token: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/gym/users/${id}/photo`)
        .set('Authorization', `Bearer ${token}`)
        .attach('photo', Buffer.from('img'), {
          filename: 'p.png',
          contentType: 'image/png',
        });
    await upload(b.owner).expect(404);
    await upload(a.owner).expect(201);
  });

  it("a plan must be the member's own gym's", async () => {
    const renewing = await member('EXPIRED');
    await call('post', `/gym/members/${renewing.id}/renew`, a.owner, {
      membershipPlanId: b.planId,
    }).expect(404);
    const fresh = await member();
    await call('post', `/gym/members/${fresh.id}/assign-plan`, a.owner, {
      membershipPlanId: b.planId,
    }).expect(404);
    expect(
      await prisma.gymMemberSubscription.count({
        where: { gymMembershipPlanId: b.planId },
      }),
    ).toBe(0);
  });

  it('managers keep to their assigned branches where that rule exists', async () => {
    const elsewhere = await member('ACTIVE', {
      card: 'on',
      branchId: a.branch2Id,
    });
    await call(
      'post',
      `/admin/members/${elsewhere.id}/disable-card`,
      a.manager,
      {},
    ).expect(403);
    const here = await member('ACTIVE', { card: 'on' });
    await call(
      'post',
      `/admin/members/${here.id}/disable-card`,
      a.manager,
      {},
    ).expect(201);

    await call(
      'post',
      `/admin/daily-entries/${await dailyEntry('RECORDED', a.branch2Id)}/void`,
      a.manager,
      { reason: 'x' },
    ).expect(404);
    await call(
      'post',
      `/admin/daily-entries/${await dailyEntry('RECORDED')}/void`,
      a.manager,
      { reason: 'x' },
    ).expect(201);

    await call('put', `/gym/locations/${a.branch2Id}`, a.manager, {
      address: 'x',
    }).expect(403);
    await call('put', `/gym/locations/${a.branchId}`, a.manager, {
      address: 'x',
    }).expect(200);
  });

  it.each(['branches', 'gym/locations'])(
    '%s: only people of the same tenant can be assigned',
    async (base) => {
      const sub = base === 'branches' ? 'users' : 'staff';
      const path = `/${base}/${a.branchId}/${sub}`;
      const mine = await user('STAFF', a.tenantId);
      const body = (userId: string) => ({
        userId,
        accessLevel: 'STAFF_ACCESS',
      });
      await call('post', path, a.owner, body(b.managerId)).expect(404);
      await call('post', path, b.owner, body(b.managerId)).expect(404);
      await call('post', path, a.owner, body(mine.id)).expect(201);
    },
  );

  it('bulk reassign is limited to the tenant', async () => {
    const from = await newBranch();
    const m = await member(undefined, { branchId: from });
    const body = { userIds: [m.id], toBranchId: a.branch2Id };
    await call(
      'post',
      `/branches/${from}/users/bulk-reassign`,
      b.owner,
      body,
    ).expect(404);
    await call(
      'post',
      `/branches/${from}/users/bulk-reassign`,
      a.owner,
      body,
    ).expect(201);
  });

  it('a user stays in their tenant and roles cannot be raised above the caller', async () => {
    const { id } = await member();
    const patch = (token: string, tenant: string, body: object) =>
      call('patch', `/gym/users/${id}`, token, body, tenant);
    await patch(a.owner, a.tenantId, { tenantId: b.tenantId }).expect(404);
    await patch(a.owner, a.tenantId, { primaryBranchId: b.branchId }).expect(
      404,
    );
    await patch(a.owner, a.tenantId, { role: 'SUPER_ADMIN' }).expect(403);
    await patch(a.manager, a.tenantId, { role: 'OWNER' }).expect(403);

    const create = (token: string, body: object) =>
      call(
        'post',
        '/gym/users',
        token,
        { firstName: 'N', lastName: 'U', ...body },
        a.tenantId,
      );
    await create(a.owner, { role: 'SUPER_ADMIN' }).expect(403);
    const made = await create(a.owner, { role: 'STAFF' }).expect(201);
    expect(made.body.tenantId).toBe(a.tenantId);
  });

  it.each<[Method, string]>([
    ['get', '/tenants'],
    ['get', '/tenants/system/stats'],
    ['post', '/tenants'],
    ['put', '/tenants/:a/owner'],
    ['post', '/tenants/:a/owner/reset-password'],
  ])('%s %s is for super admins', async (method, path) => {
    const url = path.replace(':a', a.tenantId);
    // Refused in the guard, so the empty body is never reached.
    await call(method, url, a.owner, method === 'get' ? undefined : {}).expect(
      (res) => {
        expect([400, 403]).toContain(res.status);
      },
    );
    if (method === 'get') await call(method, url, admin).expect(200);
  });

  it('super admin can still change and reset a tenant owner', async () => {
    const p = await place();
    await call('put', `/tenants/${p.tenantId}/owner`, admin, {
      firstName: 'Neo',
    }).expect(200);
    await call(
      'post',
      `/tenants/${p.tenantId}/owner/reset-password`,
      admin,
    ).expect(201);
  });

  it('tenant settings: staff read their own, only the owner changes them', async () => {
    const res = await call(
      'get',
      '/tenants/current/settings',
      a.manager,
    ).expect(200);
    expect(res.body.id).toBe(a.tenantId);
    await call('put', '/tenants/current/settings', a.manager, {
      welcomeEmailEnabled: true,
    }).expect(403);
    await call('put', '/tenants/current/settings', a.owner, {
      welcomeEmailEnabled: true,
    }).expect(200);
  });

  it('email templates and logs only ever show the caller’s tenant', async () => {
    const mine = await template(a.tenantId);
    const theirs = await template(b.tenantId);
    const shared = await template(null);
    await prisma.emailLog.createMany({
      data: [a, b].map((p) => ({
        tenantId: p.tenantId,
        recipientEmail: 'x@example.test',
        provider: 'smtp',
        templateType: 'welcome',
        subject: 'S',
        status: 'SENT',
      })) as any,
    });

    const list = await call(
      'get',
      `/email/templates?tenantId=${b.tenantId}`,
      a.owner,
    ).expect(200);
    const ids = list.body.map((t: any) => t.id);
    expect(ids).toEqual(expect.arrayContaining([mine, shared]));
    expect(ids).not.toContain(theirs);
    await call('put', `/email/templates/${shared}`, a.owner, {
      subject: 'New',
    }).expect(404);

    for (const query of ['', `?tenantId=${b.tenantId}`]) {
      const logs = await call('get', `/email/logs${query}`, a.owner).expect(
        200,
      );
      expect(logs.body.length).toBeGreaterThan(0);
      expect(logs.body.every((l: any) => l.tenantId === a.tenantId)).toBe(true);
    }
    const made = await call('post', '/email/templates', a.owner, {
      tenantId: b.tenantId,
      templateType: 'welcome',
      name: 'N',
      subject: 'S',
      htmlContent: 'H',
    }).expect(201);
    expect(made.body.tenantId).toBe(a.tenantId);
  });

  it.each([
    'revenue-metrics',
    'branch-performance',
    'member-growth',
    'owner-insights',
  ])('gym/analytics/%s is for the owner only', async (route) => {
    const path = `/gym/analytics/${route}`;
    for (const role of ['CLIENT', 'STAFF', 'MANAGER'] as const) {
      const token = await signIn((await user(role, a.tenantId)).email!);
      const res = await call('get', path, token);
      expect([role, res.status]).toEqual([role, 403]);
      // The web app signs people out on a 403 unless the message names a role.
      expect(res.body.message).toContain('role');
    }
    await call('get', path, a.owner).expect(200);
    await call('get', path, admin).expect(400); // no place of their own
  });

  it('an account with no tenant cannot borrow one from the request', async () => {
    const token = await signIn((await user('OWNER', null)).email!);
    await call('get', '/branches', token, undefined, a.tenantId).expect(403);
    await call(
      'get',
      `/gym/users/tenant/${a.tenantId}`,
      token,
      undefined,
      a.tenantId,
    ).expect(403);
  });

  it("a place's subscription with its payments is only for that place and super admins", async () => {
    const plan = await prisma.plan.create({
      data: { name: `Plan ${randomUUID()}`, price: 499, billingCycle: 'MONTHLY' },
    });
    const { id } = await prisma.subscription.create({
      data: {
        branchId: a.branchId,
        planId: plan.id,
        status: 'ACTIVE',
        startDate: new Date(),
        endDate: new Date(Date.now() + 30 * DAY),
      } as any,
    });
    await call('get', `/subscriptions/${id}`, b.owner).expect(404);
    await call('get', `/subscriptions/${id}`, b.manager).expect(404);
    await call('get', `/subscriptions/${id}`, b.owner, undefined, a.tenantId).expect(404);
    await call('get', `/subscriptions/${id}`, a.owner).expect(200);
    await call('get', `/subscriptions/${id}`, a.manager).expect(200);
    await call('get', `/subscriptions/${id}`, admin).expect(200);
  });

  describe('sign-in tokens over HTTP', () => {
    const me = (token: string) => call('get', '/auth/me', token);

    it('a signed token works; unsigned and email-verification tokens get 401', async () => {
      const owner = await prisma.user.findUniqueOrThrow({
        where: { id: a.ownerId },
      });
      await me(a.owner).expect(200);
      const unsigned = Buffer.from(
        JSON.stringify({ userId: owner.id, email: owner.email }),
      ).toString('base64');
      await me(unsigned).expect(401);
      await me(signEmailVerificationToken(owner.email!)).expect(401);
    });

    it('a deactivated account loses access at once and cannot sign in', async () => {
      const u = await user('STAFF', a.tenantId);
      const token = await signIn(u.email!);
      await me(token).expect(200);
      await prisma.user.update({
        where: { id: u.id },
        data: { deletedAt: new Date() },
      });
      await me(token).expect(401);
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: PASSWORD })
        .expect(401);
    });

    it('email verification still signs the person in', async () => {
      const email = `new-${randomUUID()}@example.test`;
      const token = signEmailVerificationToken(email);
      await prisma.user.create({
        data: {
          firstName: 'N',
          lastName: 'O',
          email,
          role: 'OWNER',
          tenantId: a.tenantId,
          emailVerificationToken: token,
        },
      });
      const res = await request(app.getHttpServer())
        .get(`/api/v1/auth/verify-email/${token}`)
        .expect(200);
      await me(res.body.data.token).expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/auth/verify-email/${a.owner}`)
        .expect(400);
    });
  });
});
