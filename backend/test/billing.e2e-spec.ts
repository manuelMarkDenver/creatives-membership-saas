/**
 * What a place pays Tap1k (modules/billing) and the limit on new people.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway LOCAL database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { NotificationsModule } from '../src/core/notifications/notifications.module';
import { TenantsModule } from '../src/core/tenants/tenants.module';
import { TenantsService } from '../src/core/tenants/tenants.service';
import { UsersModule } from '../src/core/users/user.module';
import { AccessModule } from '../src/modules/access/access.module';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { BillingModule } from '../src/modules/billing/billing.module';
import { BillingService } from '../src/modules/billing/billing.service';
import { countBillablePeople } from '../src/modules/billing/billable-people';
import { newBillingRecord } from '../src/modules/billing/billing-records';
import { BranchesModule } from '../src/modules/branches/branches.module';
import { GymMembersModule } from '../src/modules/gym/members/gym-members.module';
import { SyncModule } from '../src/modules/sync/sync.module';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Noon in Manila. */
const noon = (day: string) => new Date(`${day}T04:00:00.000Z`);

describe('Tenant billing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let billing: BillingService;
  let superAdmin: { id: string; email: string };

  const as = (email: string) => ({
    'x-bypass-auth': 'true',
    'x-bypass-user': email,
  });
  const http = () => request(app.getHttpServer());

  const login = (role: any, tenantId: string | null) =>
    prisma.user.create({
      data: {
        firstName: 'Test',
        lastName: String(role),
        email: `${String(role).toLowerCase()}-${randomUUID()}@example.test`,
        role,
        tenantId,
      },
    }) as Promise<{ id: string; email: string }>;

  /** A place with an owner and one branch, on a trial that starts on `from`. */
  const makePlace = async (
    placeType: string,
    from = new Date(),
    overrides?: any,
  ) => {
    const tenant = await prisma.tenant.create({
      data: {
        name: 'Billing Test',
        slug: `billing-test-${randomUUID()}`,
        category: 'GYM',
        placeType,
        featureOverrides: overrides,
        adminEmailRecipients: [],
        onboardingCompletedAt: from, // past the first-time steps
        billing: { create: newBillingRecord(placeType, { now: from }) },
      },
    });
    const branch = await prisma.branch.create({
      data: { tenantId: tenant.id, name: 'Main', isMainBranch: true },
    });
    const owner = await login('OWNER', tenant.id);
    return { id: tenant.id, branchId: branch.id, owner };
  };
  type Place = Awaited<ReturnType<typeof makePlace>>;

  const addPeople = async (
    place: Place,
    count: number,
    options: {
      passDays?: number;
      user?: any;
      profile?: any;
    } = {},
  ) => {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const id = randomUUID();
      ids.push(id);
      await prisma.user.create({
        data: {
          id,
          firstName: 'Person',
          lastName: String(i),
          role: 'CLIENT',
          tenantId: place.id,
          ...options.user,
          gymMemberProfile: {
            create: {
              tenantId: place.id,
              primaryBranchId: place.branchId,
              ...options.profile,
            },
          },
        },
      });
      if (options.passDays !== undefined)
        await addPass(place, id, options.passDays);
    }
    return ids;
  };

  const addPass = async (
    place: Place,
    memberId: string,
    days: number,
    status: any = 'ACTIVE',
  ) => {
    const plan =
      (await prisma.gymMembershipPlan.findFirst({
        where: { tenantId: place.id },
      })) ??
      (await prisma.gymMembershipPlan.create({
        data: {
          tenantId: place.id,
          name: 'Pass',
          price: 1,
          duration: 30,
          type: 'MONTHLY',
        },
      }));
    return prisma.gymMemberSubscription.create({
      data: {
        tenantId: place.id,
        memberId,
        branchId: place.branchId,
        gymMembershipPlanId: plan.id,
        status,
        startDate: new Date(Date.now() - 30 * DAY_MS),
        endDate: new Date(Date.now() + days * DAY_MS),
        price: 1,
      },
    });
  };

  /** Puts the place on a paid month from `start` to `end`. */
  const setPaidPeriod = (
    place: Place,
    start: string,
    end: string,
    data: any = {},
  ) =>
    prisma.tenantBilling.update({
      where: { tenantId: place.id },
      data: {
        periodStart: new Date(start),
        periodEnd: new Date(end),
        anchorDay: Number(end.slice(8)),
        trialEndsOn: null,
        ...data,
      },
    });
  const record = (place: Place) =>
    prisma.tenantBilling.findUniqueOrThrow({ where: { tenantId: place.id } });
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const pay = (invoiceId: string, now?: Date) =>
    billing.markInvoicePaid(
      invoiceId,
      { method: 'Cash', reference: 'OR 1', paidById: superAdmin.id },
      now,
    );

  beforeAll(async () => {
    const host = new URL(process.env.DIRECT_URL ?? 'postgresql://unset')
      .hostname;
    if (!['localhost', '127.0.0.1', 'postgres'].includes(host)) {
      throw new Error(
        `Refusing to run against "${host}": local database only.`,
      );
    }
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        NotificationsModule,
        TenantsModule,
        UsersModule,
        AccessModule,
        BranchesModule,
        GymMembersModule,
        SyncModule,
        BillingModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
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
    billing = app.get(BillingService);
    superAdmin = await login('SUPER_ADMIN', null);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('who counts', () => {
    it('office: every active person once, whatever the branch, and no logins', async () => {
      const place = await makePlace('office');
      const second = await prisma.branch.create({
        data: { tenantId: place.id, name: 'Second' },
      });
      const [first] = await addPeople(place, 3);
      for (const branchId of [place.branchId, second.id]) {
        await prisma.gymUserBranch.create({
          data: {
            userId: first,
            branchId,
            tenantId: place.id,
            accessLevel: 'READ_ONLY',
          },
        });
      }
      await addPeople(place, 1, { user: { deletedAt: new Date() } });
      await addPeople(place, 1, { profile: { deletedAt: new Date() } });
      await addPeople(place, 1, { profile: { status: 'SUSPENDED' } });
      await addPeople(place, 1, { profile: { status: 'CANCELLED' } });
      for (const role of ['OWNER', 'MANAGER', 'STAFF']) {
        await addPeople(place, 1, { user: { role } });
      }
      expect(await countBillablePeople(prisma, place.id)).toBe(3);
    });

    it('gym: only people with a pass valid now', async () => {
      const place = await makePlace('gym');
      await addPeople(place, 2, { passDays: 10 });
      const [twice] = await addPeople(place, 1, { passDays: 5 });
      await addPass(place, twice, 40);
      await addPeople(place, 1);
      await addPeople(place, 1, { passDays: -1 });
      const [cancelled] = await addPeople(place, 1);
      await addPass(place, cancelled, 10, 'CANCELLED');
      expect(await countBillablePeople(prisma, place.id)).toBe(3);
    });

    it("the migration's own count and blocks match", async () => {
      const office = await makePlace('office');
      await addPeople(office, 11);
      await addPeople(office, 1, { profile: { status: 'SUSPENDED' } });
      const gym = await makePlace('gym');
      await addPeople(gym, 2, { passDays: 10 });
      const openGym = await makePlace('gym', new Date(), { expiry: false });
      await addPeople(openGym, 101);
      const home = await makePlace('home');
      await addPeople(home, 11);
      const places = [office, gym, openGym, home];
      const ids = places.map((p) => p.id);
      await prisma.tenantBilling.deleteMany({
        where: { tenantId: { in: ids } },
      });

      const sql = readFileSync(
        join(
          __dirname,
          '../prisma/migrations/20261222090000_tenant_billing/migration.sql',
        ),
        'utf8',
      );
      const backfill = sql.slice(sql.indexOf('WITH place AS'));
      const list = ids.map((id) => `'${id}'`).join(',');
      await prisma.$executeRawUnsafe(
        backfill.replace(
          'FROM counted c;',
          `FROM counted c WHERE c."id" IN (${list});`,
        ),
      );

      const rows = await Promise.all(places.map(record));
      expect(
        rows.map((r) => [r.priceGroup, r.blocks, r.complimentary]),
      ).toEqual([
        ['tens', 2, true],
        ['bands', 1, true],
        ['bands', 2, true],
        ['home', 1, true],
      ]);
      // Same prices and dates as a record made in code.
      for (const [i, type] of ['office', 'gym', 'gym', 'home'].entries()) {
        const { blocks: _blocks, ...fromCode } = newBillingRecord(type);
        expect(rows[i]).toMatchObject(fromCode);
      }
    });
  });

  describe('new places', () => {
    it('get a 28-day trial, not free of charge, and need no old plan', async () => {
      const email = `owner-${randomUUID()}@example.test`;
      const made = await app.get(TenantsService).createTenant({
        name: `Office ${randomUUID()}`,
        category: 'OTHER',
        placeType: 'office',
        ownerEmail: email,
        ownerFirstName: 'Test',
        ownerLastName: 'Owner',
      });
      const view = await billing.overview(made.id!);
      expect(view).toMatchObject({
        state: 'trial',
        onTrial: true,
        complimentary: false,
        limit: 10,
        blocks: 1,
        daysLeft: 28,
        monthlyPrice: 499,
        branches: 1,
      });
      expect(
        await prisma.subscription.count({
          where: { branch: { tenantId: made.id } },
        }),
      ).toBe(0);
    });

    it('a place made without a record (seeders) gets one on first use, and demo places are free', async () => {
      const [plain, demo] = await Promise.all(
        [false, true].map((isDemo) =>
          prisma.tenant.create({
            data: {
              name: 'Seeded',
              slug: randomUUID(),
              category: 'GYM',
              placeType: 'office',
              isDemo,
            },
          }),
        ),
      );
      const [a, b] = await Promise.all([
        billing.overview(plain.id),
        billing.overview(plain.id),
      ]);
      expect([a.state, b.state]).toEqual(['trial', 'trial']);
      expect(
        await prisma.tenantBilling.count({ where: { tenantId: plain.id } }),
      ).toBe(1);
      expect(await billing.overview(demo.id)).toMatchObject({
        complimentary: true,
        limit: null,
      });
    });

    it('branches can always be added, and show in the next price', async () => {
      const place = await makePlace('gym');
      for (const name of ['Two', 'Three']) {
        await http()
          .post('/api/v1/branches')
          .set(as(place.owner.email))
          .send({ name, address: 'Somewhere' })
          .expect(201);
      }
      expect(
        await billing.quoteRenewal(place.id, 'MONTHLY', undefined),
      ).toMatchObject({
        branches: 3,
        amount: 999 + 2 * 299,
      });
    });
  });

  describe('adding blocks', () => {
    it('charges the days left, and the blocks start when it is paid', async () => {
      const place = await makePlace('office');
      await setPaidPeriod(place, '2027-04-01', '2027-05-01', {
        firstBlockPrice: 300,
        extraBlockPrice: 300,
      });
      const now = noon('2027-04-19');
      expect(await billing.quoteAddBlocks(place.id, 1, now)).toMatchObject({
        amount: 120,
        daysLeft: 12,
        daysInPeriod: 30,
        free: false,
      });
      const { invoice } = await billing.requestAddBlocks(
        place.id,
        1,
        place.owner.id,
        now,
      );
      expect(invoice).toMatchObject({
        amount: 120,
        status: 'PENDING',
        blocks: 2,
        number: 1,
      });
      expect((await record(place)).blocks).toBe(1);

      await pay(invoice!.id, now);
      expect((await record(place)).blocks).toBe(2);
      expect(iso((await record(place)).periodEnd)).toBe('2027-05-01');
    });

    it('is free and immediate during the trial', async () => {
      const place = await makePlace('office');
      const result = await billing.requestAddBlocks(
        place.id,
        2,
        place.owner.id,
      );
      expect(result).toEqual({ invoice: null, blocks: 3 });
      expect((await billing.overview(place.id)).limit).toBe(30);
    });

    it('needs a renewal once the period is over', async () => {
      const place = await makePlace('office');
      await setPaidPeriod(place, '2027-04-01', '2027-05-01');
      await expect(
        billing.requestAddBlocks(
          place.id,
          1,
          place.owner.id,
          noon('2027-05-01'),
        ),
      ).rejects.toThrow('Renew instead');
    });

    it('homes have no extra blocks', async () => {
      const place = await makePlace('home');
      await expect(
        billing.requestAddBlocks(place.id, 1, place.owner.id),
      ).rejects.toThrow('no extra blocks');
    });

    it('only one unpaid invoice at a time; a cancelled one cannot be paid', async () => {
      const place = await makePlace('office');
      const { invoice } = await billing.requestRenewal(
        place.id,
        'MONTHLY',
        undefined,
        place.owner.id,
      );
      await expect(
        billing.requestRenewal(place.id, 'YEARLY', undefined, place.owner.id),
      ).rejects.toThrow('not paid yet');
      await expect(billing.setNextBlocks(place.id, 1)).rejects.toThrow(
        'not paid yet',
      );
      await billing.cancelInvoice(place.id, invoice.id, place.owner.id);
      await expect(pay(invoice.id)).rejects.toThrow('cancelled');
      const again = await billing.requestRenewal(
        place.id,
        'YEARLY',
        undefined,
        place.owner.id,
      );
      expect(again.invoice).toMatchObject({ number: 2, amount: 4990 });
    });
  });

  describe('renewing', () => {
    it('moves the end forward by a month, keeping the billing day', async () => {
      const place = await makePlace('office');
      await setPaidPeriod(place, '2026-12-31', '2027-01-31');
      for (const [today, end] of [
        ['2027-01-30', '2027-02-28'],
        ['2027-02-28', '2027-03-31'],
      ]) {
        const { invoice } = await billing.requestRenewal(
          place.id,
          'MONTHLY',
          undefined,
          place.owner.id,
          noon(today),
        );
        await pay(invoice.id, noon(today));
        expect(iso((await record(place)).periodEnd)).toBe(end);
      }
    });

    it('or by a year', async () => {
      const place = await makePlace('gym', noon('2027-01-01'));
      const { invoice } = await billing.requestRenewal(
        place.id,
        'YEARLY',
        undefined,
        place.owner.id,
        noon('2027-01-10'),
      );
      expect(invoice.amount).toBe(9990);
      await pay(invoice.id, noon('2027-01-10'));
      const b = await record(place);
      expect([iso(b.periodStart), iso(b.periodEnd), b.cycle]).toEqual([
        '2027-01-29',
        '2028-01-29',
        'YEARLY',
      ]);
      expect(
        await billing.overview(place.id, false, noon('2027-01-10')),
      ).toMatchObject({ state: 'active', onTrial: false });
    });

    it('in the grace week it continues from the old end; after it, from the day it is paid', async () => {
      const place = await makePlace('office');
      await setPaidPeriod(place, '2027-04-01', '2027-05-01');
      const inGrace = await billing.requestRenewal(
        place.id,
        'MONTHLY',
        undefined,
        place.owner.id,
        noon('2027-05-07'),
      );
      await pay(inGrace.invoice.id, noon('2027-05-07'));
      expect(iso((await record(place)).periodEnd)).toBe('2027-06-01');

      const late = await billing.requestRenewal(
        place.id,
        'MONTHLY',
        undefined,
        place.owner.id,
        noon('2027-08-20'),
      );
      const paid = await pay(late.invoice.id, noon('2027-08-22'));
      expect(iso((await record(place)).periodEnd)).toBe('2027-09-22');
      expect(paid.invoice).toMatchObject({
        periodStart: '2027-08-22',
        lastDay: '2027-09-21',
      });
    });

    it('fewer blocks start with the next period, also when it is paid early', async () => {
      const place = await makePlace('office');
      await addPeople(place, 11);
      await setPaidPeriod(place, '2027-04-01', '2027-05-01', { blocks: 4 });
      const now = noon('2027-04-20');
      await expect(billing.setNextBlocks(place.id, 1, now)).rejects.toThrow(
        'at least 2 blocks',
      );
      await expect(billing.setNextBlocks(place.id, 5, now)).rejects.toThrow(
        'add blocks',
      );
      await billing.setNextBlocks(place.id, 2, now);
      expect(await billing.overview(place.id, false, now)).toMatchObject({
        limit: 40,
        nextBlocks: 2,
      });

      const { invoice } = await billing.requestRenewal(
        place.id,
        'MONTHLY',
        undefined,
        place.owner.id,
        now,
      );
      expect(invoice).toMatchObject({ blocks: 2, amount: 998 });
      await pay(invoice.id, now);
      expect(await billing.overview(place.id, false, now)).toMatchObject({
        limit: 40,
        nextBlocks: 2,
      });
      expect(
        await billing.overview(place.id, false, noon('2027-04-30')),
      ).toMatchObject({ limit: 40 });
      expect(
        await billing.overview(place.id, false, noon('2027-05-01')),
      ).toMatchObject({ limit: 20, nextBlocks: null });
    });

    it('never drops below what people need when more joined before it was paid', async () => {
      const place = await makePlace('office');
      await setPaidPeriod(place, '2027-04-01', '2027-05-01', { blocks: 3 });
      const now = noon('2027-04-30');
      const { invoice } = await billing.requestRenewal(
        place.id,
        'MONTHLY',
        1,
        place.owner.id,
        now,
      );
      await addPeople(place, 11);
      await pay(invoice.id, now);
      expect((await record(place)).blocks).toBe(2);
    });

    it("keeps the agreed price when the code's prices differ, until a super admin updates it", async () => {
      const place = await makePlace('office');
      await prisma.tenantBilling.update({
        where: { tenantId: place.id },
        data: { firstBlockPrice: 400 },
      });
      expect(
        (await billing.quoteRenewal(place.id, 'MONTHLY', undefined)).amount,
      ).toBe(400);
      expect(
        (await billing.overview(place.id, true)).admin?.pricesAreCurrent,
      ).toBe(false);
      await billing.updateByAdmin(
        place.id,
        { useCurrentPrices: true },
        superAdmin.id,
      );
      expect(
        (await billing.quoteRenewal(place.id, 'MONTHLY', undefined)).amount,
      ).toBe(499);
    });
  });

  describe('marking paid', () => {
    it('is applied once, also when called again or at the same time', async () => {
      const place = await makePlace('office');
      const { invoice } = await billing.requestRenewal(
        place.id,
        'MONTHLY',
        undefined,
        place.owner.id,
      );
      const end = (await record(place)).periodEnd;
      const results = await Promise.all([
        pay(invoice.id),
        pay(invoice.id),
        pay(invoice.id),
      ]);
      expect(results.filter((r) => !r.alreadyPaid)).toHaveLength(1);
      expect((await pay(invoice.id)).alreadyPaid).toBe(true);
      const after = await record(place);
      expect(iso(after.periodStart)).toBe(iso(end));
      expect(after.periodEnd.getTime() - end.getTime()).toBeLessThanOrEqual(
        31 * DAY_MS,
      );
    });

    it('two requests at the same time make one invoice', async () => {
      const place = await makePlace('office');
      const results = await Promise.allSettled(
        [1, 2, 3].map(() =>
          billing.requestRenewal(
            place.id,
            'MONTHLY',
            undefined,
            place.owner.id,
          ),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        await prisma.tenantInvoice.count({ where: { tenantId: place.id } }),
      ).toBe(1);
    });

    it('changes nothing when a step fails', async () => {
      const place = await makePlace('office');
      const { invoice } = await billing.requestRenewal(
        place.id,
        'MONTHLY',
        undefined,
        place.owner.id,
      );
      const before = await record(place);
      await expect(
        billing.markInvoicePaid(invoice.id, { method: { bad: true } as any }),
      ).rejects.toThrow();
      expect(await record(place)).toEqual(before);
      expect(
        (
          await prisma.tenantInvoice.findUniqueOrThrow({
            where: { id: invoice.id },
          })
        ).status,
      ).toBe('PENDING');
    });

    it('over HTTP: records how, the reference, who and when; owners cannot', async () => {
      const place = await makePlace('office');
      const res = await http()
        .post('/api/v1/billing/renewal')
        .set(as(place.owner.email))
        .send({ cycle: 'MONTHLY' })
        .expect(201);
      const url = `/api/v1/admin/billing/invoices/${res.body.invoice.id}/mark-paid`;
      await http()
        .post(url)
        .set(as(place.owner.email))
        .send({ method: 'GCash' })
        .expect(403);
      await http()
        .post(url)
        .set(as(superAdmin.email))
        .send({ method: 'GCash', reference: 'ref-9' })
        .expect(200);
      const row = await prisma.tenantInvoice.findUniqueOrThrow({
        where: { id: res.body.invoice.id },
      });
      expect(row).toMatchObject({
        status: 'PAID',
        paymentMethod: 'GCash',
        paymentRef: 'ref-9',
        paidById: superAdmin.id,
        createdById: place.owner.id,
      });
      expect(row.paidAt).toBeInstanceOf(Date);
    });
  });

  describe('the limit', () => {
    const newMember = { name: 'New Person', days: 30, paymentAmount: 1 };
    const create = (place: Place, body: any = newMember) =>
      http().post('/api/v1/gym/members').set(as(place.owner.email)).send(body);

    it('10th person is fine, the 11th is refused with a plain message', async () => {
      const place = await makePlace('office');
      await addPeople(place, 9);
      await create(place).expect(201);
      const res = await create(place).expect(409);
      expect(res.body.message).toBe(
        "This place's limit is 10 employees and it has 10. To add more, the owner can add a block on the Billing page.",
      );
      await billing.requestAddBlocks(place.id, 1, place.owner.id);
      await create(place).expect(201);
    });

    it('days and payment are asked only where people pay', async () => {
      const office = await makePlace('office');
      const res = await create(office, { name: 'No Pass' }).expect(201);
      expect(res.body.subscription).toBeNull();
      expect(await prisma.gymMemberSubscription.count({ where: { memberId: res.body.userId } })).toBe(0);
      expect(await prisma.customerTransaction.count({ where: { customerId: res.body.userId } })).toBe(0);
      const gym = await makePlace('gym');
      await create(gym, { name: 'No Pass' }).expect(400);
      await create(gym).expect(201);
    });

    it('restoring a deleted person is refused too, by every way there is', async () => {
      const place = await makePlace('office');
      await addPeople(place, 10);
      const [byProfile] = await addPeople(place, 1, {
        profile: { deletedAt: new Date() },
      });
      const [byUser] = await addPeople(place, 1, {
        user: { deletedAt: new Date() },
      });
      const post = (url: string) =>
        http()
          .post(url)
          .set({ ...as(place.owner.email), 'x-tenant-id': place.id })
          .send({ reason: 'back' });
      await post(`/api/v1/gym/members/${byProfile}/restore`).expect(409);
      await post(`/api/v1/gym/users/${byUser}/restore`).expect(409);
      await http()
        .patch(`/api/v1/gym/users/${byUser}`)
        .set({ ...as(place.owner.email), 'x-tenant-id': place.id })
        .send({ deletedAt: null })
        .expect(409);
      expect(await countBillablePeople(prisma, place.id)).toBe(10);
    });

    it('people pushed by a tablet are always accepted; the place just shows as over', async () => {
      const place = await makePlace('office');
      await addPeople(place, 10);
      const terminal = await app.get(TerminalsService).createTerminal({
        tenantId: place.id,
        branchId: place.branchId,
        name: 'Front desk',
      });
      const id = randomUUID();
      const at = Date.now();
      const res = await http()
        .post('/api/v1/sync/push')
        .set({
          'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
          'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString(
            'base64',
          ),
        })
        .send({
          events: [
            {
              id: randomUUID(),
              type: 'MEMBER_UPSERTED',
              entityId: id,
              createdAt: at,
              deviceCreatedAt: at,
              payload: {
                id,
                tenantId: place.id,
                name: 'Offline Person',
                homeBranchId: place.branchId,
                accessScope: 'HOME',
                createdAt: at,
              },
            },
          ],
        });
      expect(res.body.rejected).toEqual([]);
      expect(await prisma.user.findUnique({ where: { id } })).not.toBeNull();
      expect(await billing.overview(place.id)).toMatchObject({
        people: 11,
        limit: 10,
        overLimit: true,
      });
      await create(place).expect(409);
    });

    it('a gym over its limit can still renew the people it has', async () => {
      const place = await makePlace('gym');
      await prisma.tenantBilling.update({
        where: { tenantId: place.id },
        data: { blockSize: 2 },
      });
      const [, , lapsed] = [
        ...(await addPeople(place, 2, { passDays: 10 })),
        ...(await addPeople(place, 1, { passDays: -5 })),
      ];
      await create(place).expect(409);
      await http()
        .post(`/api/v1/gym/members/${lapsed}/renew-membership`)
        .set(as(place.owner.email))
        .send({ days: 30, amount: 1 })
        .expect(201);
      expect(await billing.overview(place.id)).toMatchObject({
        people: 3,
        overLimit: true,
      });
    });

    it('free places have no limit and nothing to pay', async () => {
      const place = await makePlace('home');
      await addPeople(place, 10);
      await create(place).expect(409);
      await billing.updateByAdmin(
        place.id,
        { complimentary: true },
        superAdmin.id,
      );
      await create(place).expect(201);
      expect(await billing.overview(place.id)).toMatchObject({
        limit: null,
        overLimit: false,
        state: 'active',
      });
      await expect(
        billing.requestRenewal(place.id, 'MONTHLY', undefined, place.owner.id),
      ).rejects.toThrow('free');
    });
  });

  describe('super admin', () => {
    it('turning billing on gives a fresh trial and enough blocks', async () => {
      const place = await makePlace(
        'office',
        new Date(Date.now() - 200 * DAY_MS),
      );
      await prisma.tenantBilling.update({
        where: { tenantId: place.id },
        data: { complimentary: true },
      });
      await addPeople(place, 21);
      await billing.updateByAdmin(
        place.id,
        { complimentary: false },
        superAdmin.id,
      );
      expect(await billing.overview(place.id)).toMatchObject({
        state: 'trial',
        daysLeft: 28,
        blocks: 3,
        overLimit: false,
      });
    });

    it('another price group, and back to the usual one', async () => {
      const place = await makePlace('gym');
      await addPeople(place, 11, { passDays: 10 });
      await http()
        .patch(`/api/v1/admin/billing/${place.id}`)
        .set(as(superAdmin.email))
        .send({ priceGroup: 'tens' })
        .expect(200);
      expect(await record(place)).toMatchObject({
        priceGroup: 'tens',
        priceGroupOverride: true,
        blocks: 2,
        blockSize: 10,
      });
      await http()
        .patch(`/api/v1/admin/billing/${place.id}`)
        .set(as(superAdmin.email))
        .send({ priceGroup: null })
        .expect(200);
      expect(await record(place)).toMatchObject({
        priceGroup: 'bands',
        priceGroupOverride: false,
        blocks: 1,
      });
    });

    it('extends the period by hand', async () => {
      const place = await makePlace('office');
      await setPaidPeriod(place, '2027-04-01', '2027-05-01');
      await http()
        .post(`/api/v1/admin/billing/${place.id}/extend`)
        .set(as(superAdmin.email))
        .send({ lastDay: '2027-05-20' })
        .expect(200);
      expect(iso((await record(place)).periodEnd)).toBe('2027-05-21');
      await http()
        .post(`/api/v1/admin/billing/${place.id}/extend`)
        .set(as(superAdmin.email))
        .send({ lastDay: '2027-05-01' })
        .expect(400);
      await http()
        .post(`/api/v1/admin/billing/${place.id}/extend`)
        .set(as(superAdmin.email))
        .send({ lastDay: '2027-02-31' })
        .expect(400);
    });

    it('the price group follows a new kind of place, unless picked or invoiced', async () => {
      const tenants = app.get(TenantsService);
      const place = await makePlace('gym');
      await tenants.updateTenant(place.id, { placeType: 'office' });
      expect((await record(place)).priceGroup).toBe('tens');
      const { invoice } = await billing.requestRenewal(
        place.id,
        'MONTHLY',
        undefined,
        place.owner.id,
      );
      await pay(invoice.id);
      await tenants.updateTenant(place.id, { placeType: 'gym' });
      expect((await record(place)).priceGroup).toBe('tens');
    });

    it('an owner cannot change what decides their price', async () => {
      const place = await makePlace('gym');
      await http()
        .put('/api/v1/tenants/current')
        .set(as(place.owner.email))
        .send({
          placeType: 'home',
          featureOverrides: { expiry: false },
          freeBranchOverride: 9,
          description: 'ok',
        })
        .expect(200);
      expect(
        await prisma.tenant.findUniqueOrThrow({ where: { id: place.id } }),
      ).toMatchObject({
        placeType: 'gym',
        featureOverrides: null,
        freeBranchOverride: 0,
        description: 'ok',
      });
    });
  });

  describe('who can see and change it', () => {
    it('managers, staff and members are refused everywhere', async () => {
      const place = await makePlace('office');
      for (const role of ['MANAGER', 'STAFF', 'CLIENT']) {
        const user = await login(role, place.id);
        await http().get('/api/v1/billing').set(as(user.email)).expect(403);
        await http()
          .post('/api/v1/billing/renewal')
          .set(as(user.email))
          .send({ cycle: 'MONTHLY' })
          .expect(403);
        await http()
          .get('/api/v1/admin/billing')
          .set(as(user.email))
          .expect(403);
      }
      await http().get('/api/v1/billing').expect(401);
    });

    it("an owner never reaches another place's billing", async () => {
      const mine = await makePlace('office');
      const theirs = await makePlace('office');
      const { invoice } = await billing.requestRenewal(
        theirs.id,
        'MONTHLY',
        undefined,
        theirs.owner.id,
      );
      const me = as(mine.owner.email);

      await http()
        .get(`/api/v1/billing?tenantId=${theirs.id}`)
        .set(me)
        .expect(403);
      const own = await http()
        .get('/api/v1/billing')
        .set({ ...me, 'x-tenant-id': theirs.id })
        .expect(200);
      expect(own.body.tenant.id).toBe(mine.id);
      expect(own.body.admin).toBeUndefined();
      for (const [path, body] of [
        ['add-blocks', { add: 1 }],
        ['add-blocks/quote', { add: 1 }],
        ['renewal', { cycle: 'MONTHLY' }],
        ['renewal/quote', { cycle: 'MONTHLY' }],
      ] as const) {
        await http()
          .post(`/api/v1/billing/${path}?tenantId=${theirs.id}`)
          .set(me)
          .send(body)
          .expect(403);
      }
      await http()
        .put(`/api/v1/billing/next-blocks?tenantId=${theirs.id}`)
        .set(me)
        .send({ blocks: 1 })
        .expect(403);
      await http()
        .post(`/api/v1/billing/invoices/${invoice.id}/cancel`)
        .set(me)
        .expect(404);
      await http()
        .patch(`/api/v1/admin/billing/${mine.id}`)
        .set(me)
        .send({ complimentary: true })
        .expect(403);
      await http()
        .post(`/api/v1/admin/billing/${mine.id}/extend`)
        .set(me)
        .send({ lastDay: '2030-01-01' })
        .expect(403);
    });

    it('a super admin sees any place, with the admin controls', async () => {
      const place = await makePlace('office');
      const res = await http()
        .get(`/api/v1/billing?tenantId=${place.id}`)
        .set(as(superAdmin.email))
        .expect(200);
      expect(res.body).toMatchObject({
        words: { people: 'Employees' },
        admin: { priceGroup: 'tens' },
      });
      await http().get('/api/v1/billing').set(as(superAdmin.email)).expect(400);
      const list = await http()
        .get('/api/v1/admin/billing')
        .set(as(superAdmin.email))
        .expect(200);
      expect(list.body.find((r: any) => r.tenantId === place.id)).toMatchObject(
        { state: 'trial', unpaid: null },
      );
    });
  });
});
