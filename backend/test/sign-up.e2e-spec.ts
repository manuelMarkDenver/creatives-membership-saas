/**
 * Sign-up and the first-time steps: the kind of place is asked, sets the price, and is the owner's
 * to change only until those steps are done. Runs against a real Postgres: set DIRECT_URL to a
 * throwaway database with migrations applied.
 */
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';

describe('Sign-up (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  const signUp = (over: object = {}) => {
    const email = `owner-${randomUUID()}@example.test`;
    return http()
      .post('/api/v1/auth/register-tenant')
      .send({
        name: `Place ${randomUUID()}`,
        category: 'GYM',
        ownerFirstName: 'Test',
        ownerLastName: 'Owner',
        ownerEmail: email,
        ...over,
      });
  };
  const place = (id: string) =>
    prisma.tenant.findUniqueOrThrow({ where: { id }, include: { billing: true } });

  /** Follows the emailed link, like a new owner does. */
  async function verified(over: object = {}) {
    const res = await signUp(over).expect(201);
    const { tenantId } = res.body.data;
    const owner = await prisma.user.findFirstOrThrow({
      where: { tenantId, role: 'OWNER' },
      omit: { emailVerificationToken: false },
    });
    const link = owner.emailVerificationToken;
    const ok = await http().get(`/api/v1/auth/verify-email/${link}`).expect(200);
    return { tenantId, link, email: owner.email, token: ok.body.data.token as string };
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    prisma = app.get(PrismaService);
  });
  afterAll(() => app.close());

  it('shows the kinds of place without a login, but not a place', async () => {
    const res = await http().get('/api/v1/place-types').expect(200);
    expect(res.body.types.map((t: any) => t.key)).toEqual(
      expect.arrayContaining(['gym', 'office', 'home', 'general']),
    );
    await http().get('/api/v1/place-types/current').expect(401);
  });

  it('keeps the kind of place that was picked, with its price', async () => {
    const office = await place((await signUp({ placeType: 'office' }).expect(201)).body.data.tenantId);
    const gym = await place((await signUp({ placeType: 'gym' }).expect(201)).body.data.tenantId);
    expect(office.placeType).toBe('office');
    expect(office.category).toBe('GYM');
    expect(office.billing?.priceGroup).not.toBe(gym.billing?.priceGroup);
  });

  it('still works without a kind, and refuses an unknown one', async () => {
    const res = await signUp().expect(201);
    expect((await place(res.body.data.tenantId)).placeType).toBe('gym');
    await signUp({ placeType: 'spaceship' }).expect(400);
  });

  it('lets a new owner set a password, sign in and use the people list', async () => {
    const { link, email, tenantId } = await verified({ placeType: 'office' });
    await http()
      .post('/api/v1/auth/set-initial-password')
      .send({ token: link, password: 'Sample-pass-1' })
      .expect(201);
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email, password: 'Sample-pass-1' })
      .expect(201);
    await http()
      .get(`/api/v1/gym/users/tenant/${tenantId}`)
      .set('Authorization', `Bearer ${res.body.data.token}`)
      .set('x-tenant-id', tenantId)
      .expect(200);
  });

  it('lets the owner change the kind only until the first-time steps are done', async () => {
    const { tenantId, token } = await verified();
    const change = (placeType: string) =>
      http()
        .put('/api/v1/tenants/current')
        .set('Authorization', `Bearer ${token}`)
        .set('x-tenant-id', tenantId)
        .send({ placeType, featureOverrides: { hours: false }, freeBranchOverride: 5 })
        .expect(200);

    const before = await place(tenantId);
    await change('home');
    let now = await place(tenantId);
    expect(now.placeType).toBe('home');
    expect(now.billing?.priceGroup).not.toBe(before.billing?.priceGroup);
    expect(now.featureOverrides).toBeNull();
    expect(now.freeBranchOverride).toBe(0);

    await http()
      .post(`/api/v1/tenants/${tenantId}/complete-onboarding`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-tenant-id', tenantId)
      .expect(201);
    await change('gym');
    now = await place(tenantId);
    expect(now.placeType).toBe('home');
  });

  it('gives an owner added by a super admin a password that works, and never logs it', async () => {
    const admin = await prisma.user.create({
      data: {
        firstName: 'Super',
        lastName: 'Admin',
        email: `admin-${randomUUID()}@example.test`,
        role: 'SUPER_ADMIN',
        password: await bcrypt.hash('Sample-pass-1', 4),
      },
    });
    const signIn = (email: string, password: string) =>
      http().post('/api/v1/auth/login').send({ email, password });
    const token = (await signIn(admin.email!, 'Sample-pass-1').expect(201)).body.data.token;
    const log = jest.spyOn(Logger.prototype, 'log');

    const email = `owner-${randomUUID()}@example.test`;
    const made = await http()
      .post('/api/v1/tenants')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: `Place ${randomUUID()}`,
        category: 'GYM',
        placeType: 'office',
        ownerFirstName: 'Test',
        ownerLastName: 'Owner',
        ownerEmail: email,
      })
      .expect(201);
    await signIn(email, made.body.tempPassword).expect(201);

    // An owner who signed up but never opened the link gets in with a new password too
    await prisma.user.update({ where: { email }, data: { emailVerified: false } });
    const reset = await http()
      .post(`/api/v1/tenants/${made.body.id}/owner/reset-password`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    await signIn(email, made.body.tempPassword).expect(401);
    await signIn(email, reset.body.tempPassword).expect(201);

    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain(made.body.tempPassword);
    expect(logged).not.toContain(reset.body.tempPassword);
    log.mockRestore();
  });

  it('never logs the emailed link, which signs its owner in', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');
    const { link } = await verified();
    const logged = JSON.stringify(log.mock.calls);
    log.mockRestore();
    expect(link!.length).toBeGreaterThan(50);
    expect(logged).not.toContain(link!.slice(0, 40));
    expect(logged).not.toContain('verify-email?token');
  });

  it('has no open addresses for sending notices', async () => {
    for (const path of ['send', 'bulk', 'welcome']) {
      await http().post(`/api/v1/notifications/${path}`).send({}).expect(404);
    }
    await http().get('/api/v1/notifications/health').expect(404);
  });
});
