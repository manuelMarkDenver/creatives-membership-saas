/**
 * Every phone the server takes: Philippine numbers are saved as +63..., wrong ones are refused, and what
 * was saved before stays. Runs against a real Postgres: set DIRECT_URL to a throwaway database with
 * migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PHONE_PROBLEM } from '../src/common/utils/ph-phone';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { newBillingRecord } from '../src/modules/billing/billing-records';

const GOOD = '0917 123 4567';
const SAVED = '+639171234567';
const OLD = '12345';

describe('Phone numbers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: Record<string, string>;
  const http = () => request(app.getHttpServer());

  async function login(role: Role, tenantId: string | null) {
    const email = `${role.toLowerCase()}-${randomUUID()}@example.test`;
    const user = await prisma.user.create({
      data: {
        firstName: 'Test',
        lastName: role,
        email,
        role,
        tenantId,
        emailVerified: true,
        password: await bcrypt.hash('Sample-pass-1', 4),
      },
    });
    const { body } = await http()
      .post('/api/v1/auth/login')
      .send({ email, password: 'Sample-pass-1' })
      .expect(201);
    const headers: Record<string, string> = {
      authorization: `Bearer ${body.data.token}`,
      ...(tenantId && { 'x-tenant-id': tenantId }),
    };
    return { id: user.id, headers };
  }

  async function makePlace(country = 'PH') {
    const tenant = await prisma.tenant.create({
      data: {
        name: `Phone ${randomUUID()}`,
        slug: `ph-${randomUUID()}`,
        category: 'GYM',
        placeType: 'gym',
        country,
        phoneNumber: OLD,
        billing: { create: newBillingRecord('gym') },
      },
    });
    const branch = await prisma.branch.create({
      data: {
        tenantId: tenant.id,
        name: 'Main',
        address: 'Here',
        isMainBranch: true,
        phoneNumber: OLD,
      },
    });
    const owner = await login('OWNER', tenant.id);
    await prisma.gymUserBranch.create({
      data: {
        userId: owner.id,
        branchId: branch.id,
        tenantId: tenant.id,
        accessLevel: 'FULL_ACCESS',
      },
    });
    const call = (
      method: 'get' | 'post' | 'put' | 'patch',
      path: string,
      body?: object,
      as = owner.headers,
    ) => http()[method](`/api/v1${path}`).set(as).send(body);
    /** Someone saved before there was a check. */
    const oldMember = () =>
      prisma.user.create({
        data: {
          firstName: 'Old',
          lastName: 'Record',
          role: 'CLIENT',
          tenantId: tenant.id,
          phoneNumber: OLD,
          gymMemberProfile: {
            create: {
              tenantId: tenant.id,
              role: 'GYM_MEMBER',
              primaryBranchId: branch.id,
              externalMemberId: randomUUID(),
              emergencyContactPhone: 'ask Ana',
              trainerContactNumber: '99',
            },
          },
        },
        include: { gymMemberProfile: true },
      });
    return { id: tenant.id, branchId: branch.id, owner, call, oldMember };
  }

  const phoneOf = async (id: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id } })).phoneNumber;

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
    admin = (await login('SUPER_ADMIN', null)).headers;
  }, 60000);
  afterAll(() => app.close());

  it('signing up', async () => {
    const signUp = (ownerPhoneNumber?: string) => {
      const ownerEmail = `new-${randomUUID()}@example.test`;
      return http()
        .post('/api/v1/auth/register-tenant')
        .send({
          name: `New ${randomUUID()}`,
          category: 'GYM',
          placeType: 'gym',
          ownerFirstName: 'New',
          ownerLastName: 'Owner',
          ownerEmail,
          ownerPhoneNumber,
        })
        .then(async (res) => ({
          res,
          owner: await prisma.user.findUnique({ where: { email: ownerEmail } }),
        }));
    };
    const bad = await signUp('0917 123');
    expect(bad.res.status).toBe(400);
    expect(bad.res.body.message).toBe(PHONE_PROBLEM);
    expect(bad.owner).toBeNull();
    expect((await signUp(GOOD)).owner?.phoneNumber).toBe(SAVED);
    expect((await signUp()).owner).toMatchObject({ phoneNumber: null });
  });

  it('a new place, its details and its owner (super admin)', async () => {
    const make = (phones: object) =>
      http()
        .post('/api/v1/tenants')
        .set(admin)
        .send({
          name: `Made ${randomUUID()}`,
          category: 'GYM',
          ownerFirstName: 'A',
          ownerLastName: 'B',
          ownerEmail: `made-${randomUUID()}@example.test`,
          ...phones,
        });
    for (const bad of [{ phoneNumber: '1' }, { ownerPhoneNumber: '1' }])
      expect((await make(bad).expect(400)).body.message).toBe(PHONE_PROBLEM);
    await make({}).expect(201);
    const { body } = await make({
      phoneNumber: '(02) 8123-4567',
      ownerPhoneNumber: GOOD,
    }).expect(201);
    expect(
      await prisma.tenant.findUniqueOrThrow({
        where: { id: body.id },
        include: { users: true, branches: true },
      }),
    ).toMatchObject({
      phoneNumber: '+63281234567',
      users: [{ phoneNumber: SAVED }],
      branches: [{ phoneNumber: '+63281234567' }],
    });

    const place = await makePlace();
    const details = (data: object) =>
      place.call('put', `/tenants/${place.id}`, data, admin);
    await details({ address: 'There', phoneNumber: OLD }).expect(200);
    await details({ address: 'There' }).expect(200);
    await details({ phoneNumber: '54321' }).expect(400);
    const now = () =>
      prisma.tenant.findUniqueOrThrow({ where: { id: place.id } });
    expect(await now()).toMatchObject({ address: 'There', phoneNumber: OLD });
    await details({ phoneNumber: GOOD }).expect(200);
    expect((await now()).phoneNumber).toBe(SAVED);
    await details({ phoneNumber: null }).expect(200);
    expect((await now()).phoneNumber).toBeNull();
    await place
      .call('put', '/tenants/current', { phoneNumber: '1' })
      .expect(400);

    await prisma.user.update({
      where: { id: place.owner.id },
      data: { phoneNumber: OLD },
    });
    const owner = (data: object) =>
      place.call('put', `/tenants/${place.id}/owner`, data, admin);
    await owner({ firstName: 'Changed', phoneNumber: OLD }).expect(200);
    await owner({ phoneNumber: '54321' }).expect(400);
    expect(await phoneOf(place.owner.id)).toBe(OLD);
    await owner({ phoneNumber: GOOD }).expect(200);
    expect(await phoneOf(place.owner.id)).toBe(SAVED);
  });

  it.each(['/branches', '/gym/locations'])('a branch (%s)', async (path) => {
    const place = await makePlace();
    const make = (phoneNumber?: string) =>
      place.call('post', path, {
        tenantId: place.id,
        name: randomUUID(),
        address: 'There',
        phoneNumber,
      });
    await make().expect(201);
    expect((await make('032 234 5678').expect(201)).body.phoneNumber).toBe(
      '+63322345678',
    );
    // A landline without its area code
    expect((await make('234 5678').expect(400)).body.message).toBe(
      PHONE_PROBLEM,
    );

    const edit = (data: object) =>
      place.call('put', `${path}/${place.branchId}`, data);
    expect(
      (await edit({ name: 'Renamed', phoneNumber: OLD }).expect(200)).body,
    ).toMatchObject({ name: 'Renamed', phoneNumber: OLD });
    await edit({ name: 'Again' }).expect(200);
    await edit({ phoneNumber: '54321' }).expect(400);
    expect(
      (await edit({ phoneNumber: GOOD }).expect(200)).body.phoneNumber,
    ).toBe(SAVED);
    expect(
      (await edit({ phoneNumber: '' }).expect(200)).body.phoneNumber,
    ).toBeNull();
  });

  it('a business unit', async () => {
    const place = await makePlace();
    const make = (phoneNumber?: string) =>
      place.call('post', '/business-units', {
        name: randomUUID(),
        phoneNumber,
      });
    await make('1').expect(400);
    await make().expect(201);
    const { businessUnit } = (await make(GOOD).expect(201)).body;
    expect(businessUnit.phoneNumber).toBe(SAVED);
    await prisma.businessUnit.update({
      where: { id: businessUnit.id },
      data: { phoneNumber: OLD },
    });
    const edit = (data: object) =>
      place.call('put', `/business-units/${businessUnit.id}`, data);
    await edit({ name: 'Renamed', phoneNumber: OLD }).expect(200);
    await edit({ name: 'Again' }).expect(200);
    await edit({ phoneNumber: '1' }).expect(400);
    expect(
      (await edit({ phoneNumber: GOOD }).expect(200)).body.phoneNumber,
    ).toBe(SAVED);
  });

  it('a staff login', async () => {
    const place = await makePlace();
    const make = (phoneNumber?: string) =>
      place.call('post', '/gym/users', {
        firstName: 'Sam',
        lastName: 'Staff',
        role: 'STAFF',
        email: `sam-${randomUUID()}@example.test`,
        phoneNumber,
      });
    expect((await make('1').expect(400)).body.message).toBe(PHONE_PROBLEM);
    await make().expect(201);
    expect((await make(GOOD).expect(201)).body.phoneNumber).toBe(SAVED);
  });

  it('a member: added, and changed with wrong numbers from before', async () => {
    const place = await makePlace();
    const add = (phones: object) =>
      place.call('post', '/gym/members', {
        firstName: 'Mia',
        lastName: 'Member',
        branchId: place.branchId,
        days: 30,
        paymentAmount: 500,
        ...phones,
      });
    for (const bad of [{ phoneNumber: '1' }, { emergencyContactPhone: '1' }])
      expect((await add(bad).expect(400)).body.message).toBe(PHONE_PROBLEM);
    await add({}).expect(201);
    const { userId } = (
      await add({
        phoneNumber: GOOD,
        emergencyContactPhone: '9171234567',
      }).expect(201)
    ).body;
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: { gymMemberProfile: true },
      }),
    ).toMatchObject({
      phoneNumber: SAVED,
      gymMemberProfile: { emergencyContactPhone: SAVED },
    });

    const old = await place.oldMember();
    const edit = (data: object) =>
      place.call('patch', `/gym/users/${old.id}`, data);
    const now = () =>
      prisma.user.findUniqueOrThrow({
        where: { id: old.id },
        include: { gymMemberProfile: true },
      });
    await edit({ firstName: 'New name' }).expect(200);
    await edit({
      lastName: 'Same phones',
      phoneNumber: OLD,
      emergencyContactPhone: 'ask Ana',
      trainerContactNumber: '99',
    }).expect(200);
    for (const field of [
      'phoneNumber',
      'emergencyContactPhone',
      'trainerContactNumber',
    ])
      expect((await edit({ [field]: '54321' }).expect(400)).body.message).toBe(
        PHONE_PROBLEM,
      );
    expect(await now()).toMatchObject({
      firstName: 'New name',
      lastName: 'Same phones',
      phoneNumber: OLD,
      gymMemberProfile: {
        emergencyContactPhone: 'ask Ana',
        trainerContactNumber: '99',
      },
    });
    await edit({
      phoneNumber: GOOD,
      emergencyContactPhone: '(02) 8123 4567',
      trainerContactNumber: null,
    }).expect(200);
    expect(await now()).toMatchObject({
      phoneNumber: SAVED,
      gymMemberProfile: {
        emergencyContactPhone: '+63281234567',
        trainerContactNumber: null,
      },
    });
  });

  it('is found however it is typed', async () => {
    const place = await makePlace();
    const [found, before] = [await place.oldMember(), await place.oldMember()];
    await prisma.user.update({
      where: { id: found.id },
      data: { phoneNumber: SAVED },
    });
    await prisma.user.update({
      where: { id: before.id },
      data: { phoneNumber: '09171234567' },
    });
    for (const search of [
      '09171234567',
      '0917 123 4567',
      '+639171234567',
      '0917',
      '1234567',
    ]) {
      const { body } = await place
        .call(
          'get',
          `/gym/users/tenant/${place.id}?role=CLIENT&search=${encodeURIComponent(search)}`,
        )
        .expect(200);
      expect(body.map((u: any) => u.id).sort()).toEqual(
        [found.id, before.id].sort(),
      );
    }
    const { body } = await place
      .call('get', `/gym/users/tenant/${place.id}?role=CLIENT&search=0918`)
      .expect(200);
    expect(body).toEqual([]);
  });

  it('an import skips only the rows with a wrong number', async () => {
    const place = await makePlace();
    const old = await place.oldMember();
    const row = (externalMemberId: string, phoneNumber?: string) => ({
      externalMemberId,
      firstName: 'Row',
      lastName: externalMemberId,
      phoneNumber,
    });
    const { body } = await place
      .call(
        'post',
        '/admin/members/import',
        {
          tenantId: place.id,
          branchId: place.branchId,
          members: [
            row('A', '9171234567'),
            row('B', '12'),
            row('C'),
            row(old.gymMemberProfile!.externalMemberId!, OLD),
          ],
        },
        admin,
      )
      .expect(201);
    expect(body.results.map((r: any) => r.status)).toEqual([
      'CREATED',
      'FAILED',
      'CREATED',
      'UPDATED',
    ]);
    expect(body.results[1].error).toBe(PHONE_PROBLEM);
    expect(await phoneOf(body.results[0].memberId)).toBe(SAVED);
    expect(await phoneOf(old.id)).toBe(OLD);
  });

  it('a tablet is never refused over a phone, and gets numbers the way people type them', async () => {
    const place = await makePlace();
    const terminal = await app
      .get(TerminalsService, { strict: false })
      .createTerminal({
        tenantId: place.id,
        branchId: place.branchId,
        name: 'Desk',
      });
    const tablet = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString(
        'base64',
      ),
    };
    const send = async (id: string, phone: string | null, name = 'Tab Let') => {
      const now = Date.now();
      const event = {
        id: randomUUID(),
        type: 'MEMBER_UPSERTED',
        entityId: id,
        createdAt: now,
        deviceCreatedAt: now,
        payload: {
          id,
          name,
          phone,
          tenantId: place.id,
          homeBranchId: place.branchId,
          accessScope: 'HOME',
          allowedBranchIds: [],
          disabled: false,
          createdAt: now,
          updatedAt: now,
        },
      };
      const { body } = await http()
        .post('/api/v1/sync/push')
        .set(tablet)
        .send({ events: [event] })
        .expect(200);
      expect(body).toMatchObject({ accepted: [event.id], rejected: [] });
      return phoneOf(id);
    };
    const [good, wrong] = [randomUUID(), randomUUID()];
    expect(await send(good, '0917 123 4567')).toBe(SAVED);
    expect(await send(wrong, 'call Ana')).toBe('call Ana');
    expect(await send(randomUUID(), null)).toBeNull();

    const { changes } = (
      await http().get('/api/v1/sync/pull').set(tablet).expect(200)
    ).body;
    const phone = (id: string) =>
      changes.members.find((m: any) => m.id === id).phone;
    expect([phone(good), phone(wrong)]).toEqual(['09171234567', 'call Ana']);
    // Sent back with another change, nothing happens to it
    expect(await send(good, phone(good), 'New Name')).toBe(SAVED);
    expect(await send(wrong, phone(wrong), 'New Name')).toBe('call Ana');
  });

  it('places in other countries are not checked', async () => {
    const place = await makePlace('US');
    const { body } = await place
      .call('get', '/place-types/current')
      .expect(200);
    expect(body.country).toBe('US');
    const number = '+1 555 123 4567';
    const old = await place.oldMember();
    await place
      .call('patch', `/gym/users/${old.id}`, { phoneNumber: number })
      .expect(200);
    expect(await phoneOf(old.id)).toBe(number);
    await place
      .call('put', `/branches/${place.branchId}`, { phoneNumber: number })
      .expect(200);
    await place
      .call('put', `/tenants/${place.id}`, { phoneNumber: number }, admin)
      .expect(200);
  });
});
