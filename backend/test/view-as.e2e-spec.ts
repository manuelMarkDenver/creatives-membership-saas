/**
 * A super admin views a place as its owner: view only first, full access with a reason, never its
 * billing or a password, and over when ended or idle. Also: Activities and Hours for the place a
 * super admin picked in the menu.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { signLoginToken } from '../src/core/auth/auth-tokens';
import { PrismaService } from '../src/core/prisma/prisma.service';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

describe('View as owner (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: { id: string; token: string };
  let owner: { id: string; token: string };
  let manager: { id: string; token: string };
  let place: string;
  let other: string;

  const call = (
    method: Method,
    path: string,
    token: string,
    body?: object,
    picked?: string,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);
    if (picked) req.set('x-tenant-id', picked);
    return body ? req.send(body) : req;
  };

  async function person(
    role: 'OWNER' | 'MANAGER' | 'SUPER_ADMIN',
    tenantId: string | null,
  ) {
    const user = await prisma.user.create({
      data: {
        firstName: role,
        lastName: 'Test',
        email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
        role,
        tenantId,
        emailVerified: true,
      },
    });
    return { id: user.id, token: signLoginToken(user) };
  }

  const makePlace = async () =>
    (
      await prisma.tenant.create({
        data: {
          name: `Place ${randomUUID()}`,
          slug: `view-as-${randomUUID()}`,
          category: 'GYM',
          branches: { create: { name: 'Main' } },
        },
      })
    ).id;

  const start = async (tenantId = place) => {
    const res = await call('post', '/admin/view-as', admin.token, {
      tenantId,
    }).expect(201);
    return res.body as {
      token: string;
      session: { id: string; mode: string; expiresAt: string };
    };
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    place = await makePlace();
    other = await makePlace();
    admin = await person('SUPER_ADMIN', null);
    owner = await person('OWNER', place);
    manager = await person('MANAGER', place);
  });
  afterAll(() => app.close());

  it('only a super admin can start, and only for a real place', async () => {
    await call('post', '/admin/view-as', owner.token, {
      tenantId: place,
    }).expect(403);
    await call('post', '/admin/view-as', manager.token, {
      tenantId: place,
    }).expect(403);
    await call('post', '/admin/view-as', admin.token, {
      tenantId: randomUUID(),
    }).expect(404);
  });

  it('sees the place as its owner, and no other place', async () => {
    const { token, session } = await start();
    expect(session.mode).toBe('VIEW_ONLY');
    const me = await call('get', '/auth/me', token).expect(200);
    expect(me.body.user).toMatchObject({
      id: admin.id,
      role: 'OWNER',
      tenantId: place,
    });
    await call('get', '/admin/activities', token).expect(200);
    await call(
      'get',
      `/gym/users/tenant/${place}`,
      token,
      undefined,
      place,
    ).expect(200);
    await call(
      'get',
      `/gym/users/tenant/${other}`,
      token,
      undefined,
      other,
    ).expect(404);
    // Not a super admin meanwhile
    await call('get', '/tenants', token).expect(403);
    await call('post', '/admin/view-as', token, { tenantId: other }).expect(
      403,
    );
  });

  it('naming another place in the header changes nothing for the session', async () => {
    const { token } = await start();
    await call('post', '/admin/view-as/full-access', token, {
      reason: 'Testing the header',
    }).expect(200);
    const made = await call(
      'post',
      '/admin/activities',
      token,
      { name: 'Header test' },
      other,
    ).expect(201);
    const row = await prisma.activity.findUniqueOrThrow({
      where: { id: made.body.id },
    });
    expect(row.tenantId).toBe(place);
  });

  it('view only changes nothing; full access needs a reason and is recorded', async () => {
    const { token, session } = await start();
    const refused = await call('post', '/admin/activities', token, {
      name: 'Lunch',
    }).expect(403);
    expect(refused.body.code).toBe('VIEW_ONLY');
    await call('post', '/admin/view-as/full-access', token, {
      reason: '   short    ',
    }).expect(400);
    await call('post', '/admin/activities', token, { name: 'Lunch' }).expect(
      403,
    );

    const full = await call('post', '/admin/view-as/full-access', token, {
      reason: 'Owner asked me to add Lunch',
    }).expect(200);
    expect(full.body.mode).toBe('FULL');
    const made = await call('post', '/admin/activities', token, {
      name: 'Lunch',
    }).expect(201);
    const row = await prisma.activity.findUniqueOrThrow({
      where: { id: made.body.id },
    });
    expect(row).toMatchObject({ tenantId: place, createdById: admin.id });

    await call('post', '/admin/view-as/end', token).expect(200);
    const events = await prisma.authEvent.findMany({
      where: { meta: { path: ['viewAsSessionId'], equals: session.id } },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => [e.type, e.userId, e.tenantId, e.reason])).toEqual(
      [
        ['VIEW_AS_START', admin.id, place, null],
        ['VIEW_AS_FULL_ACCESS', admin.id, place, 'Owner asked me to add Lunch'],
        ['VIEW_AS_END', admin.id, place, null],
      ],
    );
  });

  it('never changes billing or a password, even with full access', async () => {
    const { token } = await start();
    await call('post', '/admin/view-as/full-access', token, {
      reason: 'Checking the blocks',
    }).expect(200);
    await call('get', '/billing', token).expect(200);
    const billing = await call('post', '/billing/add-blocks', token, {
      blocks: 1,
    }).expect(403);
    expect(billing.body.code).toBe('VIEW_AS_BLOCKED');
    const password = await call('post', '/auth/change-password', token, {
      currentPassword: 'x',
      newPassword: 'y',
    }).expect(403);
    expect(password.body.code).toBe('VIEW_AS_BLOCKED');
  });

  it('is over when ended, idle, replaced by a new one, or the admin is no longer one', async () => {
    const gone = async (token: string) => {
      const res = await call('get', '/admin/activities', token).expect(401);
      expect(res.body.code).toBe('VIEW_AS_ENDED');
    };
    const ended = await start();
    await call('post', '/admin/view-as/end', ended.token).expect(200);
    await gone(ended.token);

    const idle = await start();
    await prisma.viewAsSession.update({
      where: { id: idle.session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await gone(idle.token);
    await call('post', '/admin/view-as/still-here', idle.token).expect(401);

    const first = await start();
    const second = await start(other);
    await gone(first.token);
    await call('get', '/admin/activities', second.token).expect(200);

    await prisma.user.update({
      where: { id: admin.id },
      data: { role: 'OWNER' },
    });
    await gone(second.token);
    await prisma.user.update({
      where: { id: admin.id },
      data: { role: 'SUPER_ADMIN' },
    });
  });

  it('being there keeps it open', async () => {
    const { token, session } = await start();
    await prisma.viewAsSession.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });
    const res = await call('post', '/admin/view-as/still-here', token).expect(
      200,
    );
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 14 * 60_000,
    );
  });

  it('a super admin sees and changes the picked place without viewing as', async () => {
    await call('get', '/admin/activities', admin.token).expect(400);
    await call(
      'get',
      '/admin/activities',
      admin.token,
      undefined,
      other,
    ).expect(200);
    const made = await call(
      'post',
      '/admin/activities',
      admin.token,
      { name: 'Meeting' },
      other,
    ).expect(201);
    const row = await prisma.activity.findUniqueOrThrow({
      where: { id: made.body.id },
    });
    expect(row.tenantId).toBe(other);
    await call(
      'get',
      '/admin/hours?from=2026-12-20&to=2026-12-21',
      admin.token,
      undefined,
      other,
    ).expect(200);
    // An owner naming another place still gets their own
    const mine = await call(
      'post',
      '/admin/activities',
      owner.token,
      { name: 'Break' },
      other,
    ).expect(201);
    expect(
      (await prisma.activity.findUniqueOrThrow({ where: { id: mine.body.id } }))
        .tenantId,
    ).toBe(place);
  });
});
