/**
 * Sign-in secrets never leave the server, and nobody changes the account of someone above them.
 * Real sign-ins and signed tokens. Runs against a real Postgres: set DIRECT_URL to a throwaway
 * database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';

const PASSWORD = 'e2e-password-1';

describe('Staff data (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  const ids: Record<string, string> = {};
  const emails: Record<string, string> = {};
  const tokens: Record<string, string> = {};

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = (method: Method, path: string, who: string, body?: object) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .set('x-tenant-id', tenantId);
    return body ? req.send(body) : req;
  };
  const login = (email: string, password = PASSWORD) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password });
  const secretsOf = (id: string) =>
    prisma.user.findUniqueOrThrow({
      where: { id },
      select: {
        password: true,
        kioskPinHash: true,
        emailVerificationToken: true,
        googleId: true,
      },
    });

  async function add(name: string, role: Role, tenant: string | null) {
    const email = `${name}-${randomUUID()}@example.test`;
    const user = await prisma.user.create({
      data: {
        firstName: name,
        lastName: 'Test',
        email,
        role,
        tenantId: tenant,
        password: await bcrypt.hash(PASSWORD, 4),
        kioskPinHash: `pin-${randomUUID()}`,
        emailVerificationToken: `link-${randomUUID()}`,
        googleId: `google-${randomUUID()}`,
        emailVerified: true,
      },
    });
    ids[name] = user.id;
    emails[name] = email;
    if (role === 'MANAGER' || role === 'STAFF') {
      await prisma.gymUserBranch.create({
        data: {
          userId: user.id,
          branchId,
          tenantId,
          accessLevel: role === 'MANAGER' ? 'MANAGER_ACCESS' : 'STAFF_ACCESS',
        },
      });
    }
    return user;
  }

  /** Fails if the response holds any secret of anyone in the test, under any name. */
  async function expectNoSecrets(text: string) {
    for (const id of Object.values(ids)) {
      for (const value of Object.values(await secretsOf(id))) {
        if (value) expect(text).not.toContain(value);
      }
    }
    expect(text).not.toMatch(
      /"(password|kioskPinHash|emailVerificationToken|googleId)"/,
    );
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    tenantId = (
      await prisma.tenant.create({
        data: { name: 'Gym', slug: `sd-${randomUUID()}`, category: 'GYM' },
      })
    ).id;
    branchId = (
      await prisma.branch.create({ data: { tenantId, name: 'First' } })
    ).id;
    await add('owner', 'OWNER', tenantId);
    await add('manager', 'MANAGER', tenantId);
    await add('staff', 'STAFF', tenantId);
    await add('client', 'CLIENT', tenantId);
    await add('admin', 'SUPER_ADMIN', null);
    for (const who of ['owner', 'manager', 'staff', 'admin']) {
      tokens[who] = (await login(emails[who]).expect(201)).body.data.token;
    }
  }, 60000);

  afterAll(() => app.close(), 30000);

  it('a record read without asking has no secrets, nested or in a transaction', async () => {
    const user = await prisma.user.findUnique({ where: { id: ids.owner } });
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { users: true },
    });
    const inTx = await prisma.$transaction((tx) =>
      tx.user.findMany({ where: { tenantId } }),
    );
    expect(tenant!.users.length).toBeGreaterThan(3);
    await expectNoSecrets(JSON.stringify([user, tenant, inTx]));
  });

  it.each([
    ['staff', () => `/gym/users/tenant/${tenantId}`],
    ['staff', () => `/gym/users/tenant/${tenantId}?role=OWNER`],
    ['staff', () => `/gym/users/${ids.owner}`],
    ['manager', () => `/gym/users/tenant/${tenantId}`],
    ['manager', () => `/branches/${branchId}/users`],
    ['owner', () => `/gym/users?tenantId=${tenantId}`],
    ['admin', () => `/gym/users`],
    ['admin', () => `/tenants/${tenantId}/owner`],
  ])('%s reads people without their secrets (%#)', async (who, path) => {
    const res = await call('get', path(), who).expect(200);
    expect(res.text.length).toBeGreaterThan(50);
    await expectNoSecrets(res.text);
  });

  it('saving a person does not send their secrets back', async () => {
    const res = await call('patch', `/gym/users/${ids.staff}`, 'manager', {
      phoneNumber: '0917 123 4567',
    }).expect(200);
    await expectNoSecrets(res.text);
  });

  it.each<[Method, string, object?]>([
    ['patch', '', { email: 'taken-over@example.test' }],
    ['patch', '', { firstName: 'Changed' }],
    ['patch', '', { role: 'STAFF' }],
    ['patch', '', { deletedAt: new Date().toISOString() }],
    ['post', '/soft-delete', { reason: 'x' }],
    ['post', '/restore', { reason: 'x' }],
    ['delete', '/photo', {}],
  ])('a manager cannot %s the owner%s', async (method, path, body) => {
    const read = () =>
      prisma.user.findUniqueOrThrow({ where: { id: ids.owner } });
    const before = await read();
    await call(
      method,
      `/gym/users/${ids.owner}${path}`,
      'manager',
      body,
    ).expect(403);
    expect(await read()).toEqual(before);
  });

  it('the people list has everyone added here, pass or not, but no leads', async () => {
    const other = await prisma.branch.create({ data: { tenantId, name: 'Other' } });
    const person = async (name: string, primaryBranchId: string) => {
      const user = await prisma.user.create({
        data: { firstName: name, lastName: 'Listed', role: 'CLIENT', tenantId },
      });
      await prisma.gymMemberProfile.create({
        data: { userId: user.id, tenantId, role: 'GYM_MEMBER', status: 'ACTIVE', primaryBranchId, cardStatus: 'PENDING_CARD' },
      });
    };
    await person('Here', branchId);
    await person('There', other.id);
    const listed = async (who: string, search = '') => {
      const res = await call('get', `/gym/users/tenant/${tenantId}?role=CLIENT${search}`, who).expect(200);
      return res.body.map((u: any) => u.firstName).sort();
    };
    // 'client' has no profile and no pass: a lead
    expect(await listed('owner')).toEqual(['Here', 'There']);
    expect(await listed('admin')).toEqual(['Here', 'There']);
    expect(await listed('manager')).toEqual(['Here']);
    expect(await listed('staff')).toEqual(['Here']);
    expect(await listed('owner', '&search=there')).toEqual(['There']);
    expect(await listed('staff', '&search=there')).toEqual([]);
  });

  it('a manager cannot replace the owner photo', async () => {
    await call('post', `/gym/users/${ids.owner}/photo`, 'manager')
      .attach('photo', Buffer.from('x'), {
        filename: 'a.png',
        contentType: 'image/png',
      })
      .expect(403);
  });

  it('allowed edits still work', async () => {
    const edit = (who: string, target: string) =>
      call('patch', `/gym/users/${ids[target]}`, who, { notes: `by ${who}` });
    await edit('manager', 'manager').expect(200);
    await edit('manager', 'staff').expect(200);
    await edit('manager', 'client').expect(200);
    await edit('owner', 'owner').expect(200);
    await edit('owner', 'manager').expect(200);
    await edit('admin', 'owner').expect(200);
  });

  it('an owner takes staff off a branch, but never off their last one', async () => {
    const second = (
      await prisma.branch.create({ data: { tenantId, name: 'Second' } })
    ).id;
    const off = (who: string, branch: string, user = ids.staff) =>
      call('delete', `/branches/${branch}/users/${user}`, who);
    await off('owner', branchId).expect(409);
    await prisma.gymUserBranch.updateMany({
      where: { userId: ids.staff, branchId },
      data: { isPrimary: true },
    });
    await prisma.gymUserBranch.create({
      data: { userId: ids.staff, branchId: second, tenantId, accessLevel: 'STAFF_ACCESS' },
    });
    await off('manager', second).expect(403);
    await off('staff', second).expect(403);
    await off('owner', branchId, ids.client).expect(404);
    await off('owner', branchId).expect(200);
    const left = await prisma.gymUserBranch.findMany({ where: { userId: ids.staff } });
    expect(left.map((b) => [b.branchId, b.isPrimary])).toEqual([[second, true]]);
    await prisma.gymUserBranch.updateMany({
      where: { userId: ids.staff },
      data: { branchId },
    });

    const other = await prisma.tenant.create({
      data: { name: 'Other', slug: `sd-${randomUUID()}`, category: 'GYM' },
    });
    const theirs = await prisma.branch.create({ data: { tenantId: other.id, name: 'Theirs' } });
    await off('owner', theirs.id).expect(404);
  });

  it('own profile still carries the first-password link code', async () => {
    const res = await call('get', '/auth/me', 'owner').expect(200);
    const { emailVerificationToken } = await secretsOf(ids.owner);
    expect(res.body.user.emailVerificationToken).toBe(emailVerificationToken);
    expect(res.text).not.toContain('"password"');
  });

  it('changing a password and signing in with it still work', async () => {
    const next = 'Another-pass-2!';
    await call('post', '/auth/change-password', 'staff', {
      currentPassword: PASSWORD,
      newPassword: next,
    }).expect(201);
    await login(emails.staff).expect(401);
    await login(emails.staff, next).expect(201);
  });

  it('a tablet PIN can be set, stays unique and is not shown', async () => {
    // Made-up PIN hashes above would not parse, so start clean.
    await prisma.user.updateMany({
      where: { tenantId },
      data: { kioskPinHash: null },
    });
    const pin = (who: string) =>
      call('put', `/admin/staff/${ids[who]}/kiosk-pin`, 'owner', {
        pin: '482913',
      });
    await pin('staff').expect(200);
    await pin('manager').expect(409);
    expect((await secretsOf(ids.staff)).kioskPinHash).toMatch(/^pbkdf2/);
    const res = await call('get', `/gym/users/tenant/${tenantId}`, 'owner');
    await expectNoSecrets(res.text);
  });
});
