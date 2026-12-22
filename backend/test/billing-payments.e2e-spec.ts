/**
 * Paying Tap1k: the public pay page, PayMongo checkouts and webhooks (against a local fake), pasted
 * links, and the billing events for the email tool (against a local receiver).
 * Runs against a real Postgres: set DIRECT_URL to a throwaway LOCAL database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { createServer } from 'http';
import request from 'supertest';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { NotificationsModule } from '../src/core/notifications/notifications.module';
import { BillingModule } from '../src/modules/billing/billing.module';
import { newBillingRecord } from '../src/modules/billing/billing-records';
import { addDays, manilaDay } from '../src/modules/billing/billing-rules';
import { BillingService } from '../src/modules/billing/billing.service';
import { BillingEventsService } from '../src/modules/billing/events/billing-events.service';
import { PaymentsService } from '../src/modules/billing/payments/payments.service';
import { FakePaymongo, listen, paidEvent, read, sign } from './fake-paymongo';

const SECRET = 'whsk_fake';
const WEBHOOK = '/api/v1/webhooks/payments/paymongo';
const HOUR = 60 * 60 * 1000;

describe('Paying Tap1k (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let billing: BillingService;
  let events: BillingEventsService;
  let admin: { id: string; email: string };
  const paymongo = new FakePaymongo();

  const http = () => request(app.getHttpServer());
  const as = (who: { email: string }) => ({
    'x-bypass-auth': 'true',
    'x-bypass-user': who.email,
  });
  const login = (role: any, tenantId: string | null) =>
    prisma.user.create({
      data: {
        firstName: 'Test',
        lastName: String(role),
        email: `${randomUUID()}@example.test`,
        role,
        tenantId,
      },
    }) as Promise<{ id: string; email: string }>;

  const makePlace = async (tenant: any = {}, record: any = {}) => {
    const { id } = await prisma.tenant.create({
      data: {
        name: 'Pay Test',
        slug: `pay-test-${randomUUID()}`,
        category: 'GYM',
        placeType: 'office',
        adminEmailRecipients: [],
        onboardingCompletedAt: new Date(),
        ...tenant,
        billing: { create: { ...newBillingRecord('office'), ...record } },
      },
    });
    await prisma.branch.create({
      data: { tenantId: id, name: 'Main', isMainBranch: true },
    });
    return { id, owner: await login('OWNER', id) };
  };
  type Place = Awaited<ReturnType<typeof makePlace>>;

  const renew = async (place: Place) =>
    (
      await billing.requestRenewal(
        place.id,
        'MONTHLY',
        undefined,
        place.owner.id,
      )
    ).invoice;
  const invoiceOf = (id: string) =>
    prisma.tenantInvoice.findUniqueOrThrow({ where: { id } });
  const checkout = (payToken: string) =>
    http().post(`/api/v1/pay/${payToken}/checkout`);
  /** Presses Pay and returns the checkout's id at the fake. */
  const openCheckout = async (payToken: string) => {
    const res = await checkout(payToken).expect(200);
    return (res.body.url as string).split('/').pop()!;
  };
  const deliver = (event: unknown, header?: string) => {
    const raw = JSON.stringify(event);
    return http()
      .post(WEBHOOK)
      .set('Content-Type', 'application/json')
      .set('Paymongo-Signature', header ?? sign(raw, SECRET))
      .send(raw);
  };
  const paymentFor = (id: string) =>
    prisma.providerPayment.findUnique({
      where: {
        provider_externalId: { provider: 'paymongo', externalId: `pay_${id}` },
      },
    });

  beforeAll(async () => {
    const host = new URL(process.env.DIRECT_URL ?? 'postgresql://unset')
      .hostname;
    if (!['localhost', '127.0.0.1', 'postgres'].includes(host)) {
      throw new Error(
        `Refusing to run against "${host}": local database only.`,
      );
    }
    process.env.PAYMONGO_API_URL = await paymongo.start();
    process.env.FRONTEND_URL = 'https://app.example.test';
    delete process.env.BILLING_EVENTS_URL;
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        NotificationsModule,
        BillingModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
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
    events = app.get(BillingEventsService);
    admin = await login('SUPER_ADMIN', null);
  });
  beforeEach(() => {
    process.env.PAYMONGO_SECRET_KEY = 'sk_test_fake';
    process.env.PAYMONGO_WEBHOOK_SECRET = SECRET;
    paymongo.broken = null;
    paymongo.delayMs = 0;
  });
  afterAll(async () => {
    await app?.close();
    await paymongo.stop();
  });

  describe('the pay page', () => {
    it('shows only what it must, to anyone with the address', async () => {
      const place = await makePlace({
        phoneNumber: '000',
        email: 'x@example.test',
      });
      const invoice = await renew(place);
      const { body } = await http()
        .get(`/api/v1/pay/${invoice.payToken}`)
        .expect(200);
      expect(body).toEqual({
        placeName: 'Pay Test',
        number: 1,
        status: 'PENDING',
        whatFor: 'One month, 1 block',
        periodStart: invoice.periodStart,
        lastDay: invoice.lastDay,
        amount: 499,
        currency: 'PHP',
        paidOn: null,
        canPayOnline: true,
        howToPay: expect.any(String),
      });
      for (const wrong of ['x', '0'.repeat(64), invoice.id]) {
        await http().get(`/api/v1/pay/${wrong}`).expect(404);
        await checkout(wrong).expect(404);
      }
    });

    it('addresses are long and never the same', async () => {
      const tokens = new Set<string>();
      for (let i = 0; i < 5; i++) {
        tokens.add((await renew(await makePlace())).payToken);
      }
      expect(tokens.size).toBe(5);
      for (const t of tokens) expect(t).toMatch(/^[0-9a-f]{64}$/);
    });

    it('without keys, or outside the Philippines, it is by hand', async () => {
      const abroad = await renew(await makePlace({ country: 'US' }));
      const view = await http().get(`/api/v1/pay/${abroad.payToken}`);
      expect(view.body.canPayOnline).toBe(false);
      await checkout(abroad.payToken).expect(409);

      delete process.env.PAYMONGO_SECRET_KEY;
      const place = await makePlace();
      const invoice = await renew(place);
      const byHand = await http().get(`/api/v1/pay/${invoice.payToken}`);
      expect(byHand.body.canPayOnline).toBe(false);
      await checkout(invoice.payToken).expect(409);
      await http()
        .post(`/api/v1/admin/billing/invoices/${invoice.id}/mark-paid`)
        .set(as(admin))
        .send({ method: 'GCash' })
        .expect(200);
      const paid = await http().get(`/api/v1/pay/${invoice.payToken}`);
      expect(paid.body).toMatchObject({
        status: 'PAID',
        paidOn: manilaDay(new Date()),
        canPayOnline: false,
        howToPay: '',
      });
    });
  });

  describe('the PayMongo checkout', () => {
    it('is made on demand, in centavos, marked as ours, and used again', async () => {
      const invoice = await renew(await makePlace());
      const id = await openCheckout(invoice.payToken);
      expect(paymongo.sessions.get(id).attributes).toMatchObject({
        line_items: [
          {
            name: 'Tap1k invoice #1: One month, 1 block',
            amount: 49900,
            currency: 'PHP',
            quantity: 1,
          },
        ],
        payment_method_types: ['gcash', 'paymaya', 'qrph', 'card'],
        metadata: { app: 'tap1k', invoiceId: invoice.id },
        success_url: `https://app.example.test/pay/${invoice.payToken}?back=1`,
        cancel_url: `https://app.example.test/pay/${invoice.payToken}`,
      });
      expect(await openCheckout(invoice.payToken)).toBe(id);
      expect((await invoiceOf(invoice.id)).status).toBe('PENDING');
    });

    it('pressed many times at once, there is still only one', async () => {
      const invoice = await renew(await makePlace());
      paymongo.delayMs = 100;
      const ids = await Promise.all(
        Array.from({ length: 5 }, () => openCheckout(invoice.payToken)),
      );
      expect(new Set(ids).size).toBe(1);
    });

    it('an expired one is replaced', async () => {
      const invoice = await renew(await makePlace());
      const first = await openCheckout(invoice.payToken);
      paymongo.sessions.get(first).attributes.status = 'expired';
      const second = await openCheckout(invoice.payToken);
      expect(second).not.toBe(first);
      expect(await openCheckout(invoice.payToken)).toBe(second);
    });

    it('PayMongo down: a plain message, and it works again later', async () => {
      const invoice = await renew(await makePlace());
      paymongo.broken = 500;
      const res = await checkout(invoice.payToken).expect(502);
      expect(res.body.message).toContain('try again later');
      paymongo.broken = null;
      const id = await openCheckout(invoice.payToken);
      // Down again: the one we have is handed out rather than a second one.
      paymongo.broken = 500;
      expect(await openCheckout(invoice.payToken)).toBe(id);
    });

    it('cancelling closes it, and is refused while money is coming in', async () => {
      const place = await makePlace();
      const invoice = await renew(place);
      const id = await openCheckout(invoice.payToken);
      const session = paymongo.sessions.get(id);
      const cancel = () =>
        http()
          .post(`/api/v1/billing/invoices/${invoice.id}/cancel`)
          .set(as(place.owner));
      session.attributes.payments = [
        { id: 'p', attributes: { status: 'processing' } },
      ];
      await cancel().expect(409);
      expect((await invoiceOf(invoice.id)).status).toBe('PENDING');
      session.attributes.payments = [];
      await cancel().expect(200);
      expect(session.attributes.status).toBe('expired');
      await checkout(invoice.payToken).expect(409);
    });

    it('marked paid by hand: the open checkout is closed', async () => {
      const invoice = await renew(await makePlace());
      const id = await openCheckout(invoice.payToken);
      await billing.markInvoicePaid(invoice.id, { method: 'Cash' });
      await app.get(PaymentsService).closeLeftovers();
      expect(paymongo.sessions.get(id).attributes.status).toBe('expired');
    });

    it('only ever touches checkouts, never webhooks or lists', () => {
      for (const line of paymongo.requests) {
        expect(line).toMatch(
          /^(POST \/v2\/checkout_sessions|GET \/v1\/checkout_sessions\/[^/]+|POST \/v1\/checkout_sessions\/[^/]+\/expire)$/,
        );
      }
    });
  });

  describe('the webhook', () => {
    it('pays the invoice once, however often it is told', async () => {
      const place = await makePlace();
      const before = await billing.overview(place.id);
      const invoice = await renew(place);
      const id = await openCheckout(invoice.payToken);
      const event = paymongo.pay(id);
      // Coming back to the page changes nothing by itself.
      const view = await http().get(`/api/v1/pay/${invoice.payToken}?back=1`);
      expect(view.body.status).toBe('PENDING');

      const raw = JSON.stringify(event);
      const header = sign(raw, SECRET);
      const all = await Promise.all([
        deliver(event, header),
        deliver(event, header),
        deliver(event),
      ]);
      expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
      await deliver(event, header).expect(200);

      expect(await invoiceOf(invoice.id)).toMatchObject({
        status: 'PAID',
        paymentMethod: 'GCash',
        paymentRef: `pay_${id}`,
        paidById: null,
      });
      expect((await billing.overview(place.id)).periodStart).toBe(
        before.periodEnd,
      );
      expect(await paymentFor(id)).toMatchObject({
        outcome: 'APPLIED',
        problem: null,
      });
      await checkout(invoice.payToken).expect(409);
    });

    it('refuses a bad signature and an old message, and changes nothing', async () => {
      const invoice = await renew(await makePlace());
      const id = await openCheckout(invoice.payToken);
      const event = paymongo.pay(id);
      const raw = JSON.stringify(event);
      await deliver(event, '').expect(401);
      await deliver(event, sign(raw, 'other')).expect(401);
      await deliver(event, sign(`${raw} `, SECRET)).expect(401);
      await deliver(
        event,
        sign(raw, SECRET, Date.now() - 5 * 24 * HOUR),
      ).expect(401);
      expect((await invoiceOf(invoice.id)).status).toBe('PENDING');
      expect(await paymentFor(id)).toBeNull();
    });

    it('fails closed when the secret is missing', async () => {
      const invoice = await renew(await makePlace());
      const id = await openCheckout(invoice.payToken);
      const event = paymongo.pay(id);
      delete process.env.PAYMONGO_WEBHOOK_SECRET;
      await deliver(event, sign(JSON.stringify(event), '')).expect(503);
      expect((await invoiceOf(invoice.id)).status).toBe('PENDING');
      await http().post('/api/v1/webhooks/payments/other').expect(404);
    });

    it('a wrong amount or currency is kept for a super admin, not applied', async () => {
      const place = await makePlace();
      const invoice = await renew(place);
      const id = await openCheckout(invoice.payToken);
      await deliver(paymongo.pay(id, { amount: 100 })).expect(200);
      expect((await invoiceOf(invoice.id)).status).toBe('PENDING');

      const other = await renew(await makePlace());
      const otherId = await openCheckout(other.payToken);
      await deliver(paymongo.pay(otherId, { currency: 'USD' })).expect(200);
      expect((await invoiceOf(other.id)).status).toBe('PENDING');

      const list = await http()
        .get('/api/v1/admin/billing/payment-problems')
        .set(as(admin))
        .expect(200);
      const found = list.body.find((p: any) => p.reference === `pay_${id}`);
      expect(found).toMatchObject({
        problem: 'The amount is not the invoice amount',
        amount: 1,
        invoiceAmount: 499,
        invoiceNumber: 1,
        placeName: 'Pay Test',
      });
      expect(
        list.body.find((p: any) => p.reference === `pay_${otherId}`).problem,
      ).toContain('USD');

      const resolve = (who: any) =>
        http()
          .post(`/api/v1/admin/billing/payment-problems/${found.id}/resolve`)
          .set(as(who));
      await resolve(place.owner).expect(403);
      await resolve(admin).expect(200);
      await resolve(admin).expect(404);
    });

    it('a payment for a cancelled or already paid invoice is kept, not applied', async () => {
      const place = await makePlace();
      const cancelled = await renew(place);
      const first = await openCheckout(cancelled.payToken);
      paymongo.broken = 500; // PayMongo can't be reached to close it
      await http()
        .post(`/api/v1/billing/invoices/${cancelled.id}/cancel`)
        .set(as(place.owner))
        .expect(200);
      paymongo.broken = null;
      await deliver(paymongo.pay(first)).expect(200);
      expect((await invoiceOf(cancelled.id)).status).toBe('CANCELLED');
      expect((await paymentFor(first))?.problem).toBe(
        'The invoice was cancelled',
      );

      const paid = await renew(place);
      const second = await openCheckout(paid.payToken);
      const event = paymongo.pay(second);
      await billing.markInvoicePaid(paid.id, { method: 'Cash' });
      const { periodEnd } = await billing.overview(place.id);
      await deliver(event).expect(200);
      expect((await paymentFor(second))?.problem).toBe(
        'The invoice was already paid',
      );
      expect((await billing.overview(place.id)).periodEnd).toBe(periodEnd);
    });

    it("another product's payment on the shared account: 200, and no trace", async () => {
      const invoice = await renew(await makePlace());
      const count = () => prisma.providerPayment.count();
      const before = await count();
      const foreign = (metadata: any) =>
        paidEvent({
          id: `cs_foreign_${randomUUID()}`,
          type: 'checkout_session',
          attributes: {
            metadata,
            payments: [
              {
                id: `pay_${randomUUID()}`,
                attributes: { status: 'paid', amount: 49900, currency: 'PHP' },
              },
            ],
          },
        });
      await deliver(foreign(null)).expect(200);
      await deliver(foreign({ tenantId: 'someone' })).expect(200);
      // Even when it names one of our invoices without our mark.
      await deliver(foreign({ invoiceId: invoice.id })).expect(200);
      await deliver({
        data: {
          id: 'evt_x',
          attributes: { type: 'payment.paid', livemode: false, data: {} },
        },
      }).expect(200);
      expect(await count()).toBe(before);
      expect((await invoiceOf(invoice.id)).status).toBe('PENDING');
    });

    it('marked as ours but with no invoice we know: kept', async () => {
      const id = `cs_lost_${randomUUID()}`;
      await deliver(
        paidEvent({
          id,
          attributes: {
            metadata: { app: 'tap1k', invoiceId: randomUUID() },
            payments: [
              {
                id: `pay_${id}`,
                attributes: { status: 'paid', amount: 100, currency: 'PHP' },
              },
            ],
          },
        }),
      ).expect(200);
      expect((await paymentFor(id))?.problem).toBe('The invoice was not found');
    });
  });

  describe('who may do what', () => {
    it('payment links: super admin only, https only, and the link wins', async () => {
      const place = await makePlace();
      const invoice = await renew(place);
      const id = await openCheckout(invoice.payToken);
      const set = (who: any, link: unknown) =>
        http()
          .put(`/api/v1/admin/billing/invoices/${invoice.id}/payment-link`)
          .set(as(who))
          .send({ link });
      const url = 'https://pm.link/example/abc';
      for (const role of ['MANAGER', 'STAFF']) {
        await set(await login(role, place.id), url).expect(403);
      }
      await set(place.owner, url).expect(403);
      for (const bad of [
        'http://pm.link/a',
        'javascript:alert(1)',
        'https://bank.example@evil.example/',
        'pm.link/a',
        '',
        5,
      ]) {
        await set(admin, bad).expect(400);
      }
      await set(admin, url).expect(200);
      expect(paymongo.sessions.get(id).attributes.status).toBe('expired');
      expect((await checkout(invoice.payToken)).body.url).toBe(url);

      await set(admin, null).expect(200);
      expect(await openCheckout(invoice.payToken)).not.toBe(id);

      await billing.markInvoicePaid(invoice.id, { method: 'Cash' });
      await set(admin, url).expect(409);
    });

    it('"How to pay" is written by a super admin and shown on unpaid invoices', async () => {
      const place = await makePlace();
      const invoice = await renew(place);
      const path = '/api/v1/admin/billing/how-to-pay';
      const text = 'GCash: Sample Name\n<b>Bank</b>: Sample';
      await http().put(path).set(as(place.owner)).send({ text }).expect(403);
      await http().get(path).set(as(place.owner)).expect(403);
      await http().put(path).set(as(admin)).send({ text }).expect(200);
      const view = await http().get(`/api/v1/pay/${invoice.payToken}`);
      expect(view.body.howToPay).toBe(text);
      await http().put(path).set(as(admin)).send({ text: '' }).expect(200);
    });

    it('an owner never sees or cancels the invoice of another place', async () => {
      const place = await makePlace();
      const other = await makePlace();
      const invoice = await renew(place);
      await http()
        .post(`/api/v1/billing/invoices/${invoice.id}/cancel`)
        .set(as(other.owner))
        .set('x-tenant-id', place.id)
        .expect(404);
      const mine = await http()
        .get('/api/v1/billing')
        .set(as(other.owner))
        .set('x-tenant-id', place.id)
        .expect(200);
      expect(mine.body.invoices).toEqual([]);
      const own = await http().get('/api/v1/billing').set(as(place.owner));
      expect(own.body.invoices[0].payToken).toBe(invoice.payToken);
      expect(own.body.invoices[0]).not.toHaveProperty('paymentLink');
      for (const role of ['MANAGER', 'STAFF']) {
        await http()
          .get('/api/v1/billing')
          .set(as(await login(role, place.id)))
          .expect(403);
      }
    });

    it('the cron needs its secret, and refuses everyone without one', async () => {
      const run = (secret?: string) => {
        const req = http().post('/api/v1/cron/billing');
        return secret === undefined ? req : req.set('x-cron-secret', secret);
      };
      delete process.env.CRON_SECRET;
      await run('').expect(401);
      await run('undefined').expect(401);
      process.env.CRON_SECRET = 'cron-test';
      await run().expect(401);
      await run('wrong').expect(401);
      await run('cron-test').expect(200);
    });
  });

  describe('events for the email tool', () => {
    let received: any[] = [];
    let status = 200;
    let url = '';
    const receiver = createServer((req, res) => {
      void read(req).then((body) => {
        received.push(JSON.parse(body));
        res.writeHead(status).end();
      });
    });
    const about = (place: Place) =>
      received.filter((e) => e.contact.tenantId === place.id);
    /** A place whose last paid day is `days` from today (0 = today). */
    const endingIn = (days: number, tenant: any = {}, record: any = {}) => {
      const end = new Date(addDays(manilaDay(new Date()), days + 1));
      return makePlace(tenant, {
        periodStart: new Date(end.getTime() - 30 * 24 * HOUR),
        periodEnd: end,
        trialEndsOn: null,
        ...record,
      });
    };
    /** Noon in Manila, some days from today. */
    const noon = (days = 0) =>
      new Date(`${addDays(manilaDay(new Date()), days)}T04:00:00Z`);

    beforeAll(async () => {
      url = await listen(receiver);
    });
    beforeEach(async () => {
      await prisma.billingEvent.deleteMany();
      received = [];
      status = 200;
      process.env.BILLING_EVENTS_URL = url;
    });
    afterEach(() => {
      delete process.env.BILLING_EVENTS_URL;
    });
    afterAll(() => {
      receiver.closeAllConnections();
      receiver.close();
    });

    it('off while the address is unset: nothing is written', async () => {
      delete process.env.BILLING_EVENTS_URL;
      await renew(await makePlace());
      await endingIn(6);
      expect(await events.writeNotices(noon())).toBe(0);
      expect(await prisma.billingEvent.count()).toBe(0);
    });

    it('invoice made, paid and cancelled: one event each, to the owner', async () => {
      const place = await makePlace();
      const one = await renew(place);
      await events.deliver();
      await billing.cancelInvoice(place.id, one.id, place.owner.id);
      const two = await renew(place);
      await events.deliver();
      const pay = () =>
        billing.markInvoicePaid(two.id, { method: 'GCash', reference: 'r' });
      await pay();
      await pay();
      await events.deliver();
      await events.deliver();
      const got = about(place);
      expect(got.map((e) => [e.type, e.data.invoiceNumber])).toEqual([
        ['tap1k.invoice.created', '1'],
        ['tap1k.invoice.cancelled', '1'],
        ['tap1k.invoice.created', '2'],
        ['tap1k.invoice.paid', '2'],
      ]);
      expect(got[0]).toMatchObject({
        version: 1,
        contact: { email: place.owner.email, ownerName: 'Test OWNER' },
        data: {
          amountText: '₱499',
          payUrl: `https://app.example.test/pay/${one.payToken}`,
          qrImageUrl: `https://app.example.test/pay/${one.payToken}/qr.png`,
        },
      });
      expect(new Set(got.map((e) => e.id)).size).toBe(4);
    });

    it('a dead or failing receiver never stops billing, and is tried again', async () => {
      status = 500;
      const place = await makePlace();
      await renew(place);
      await events.deliver();
      const event = () =>
        prisma.billingEvent.findFirstOrThrow({ where: { tenantId: place.id } });
      expect(await event()).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        lastError: 'Answered 500',
      });
      const tries = received.length;
      await events.deliver(); // not due yet
      expect(received.length).toBe(tries);
      let at = Date.now();
      for (let i = 0; i < 12; i++) {
        at += 25 * HOUR;
        await events.deliver(new Date(at));
      }
      expect(await event()).toMatchObject({ status: 'DEAD', attempts: 9 });
      expect(new Set(about(place).map((e) => e.id)).size).toBe(1);

      process.env.BILLING_EVENTS_URL = 'http://127.0.0.1:1';
      const other = await makePlace();
      expect((await renew(other)).status).toBe('PENDING');
    });

    it('a broken event does not undo the invoice', async () => {
      const place = await makePlace();
      const write = jest
        .spyOn(events as any, 'write')
        .mockImplementationOnce(
          (tx: any) => tx.$queryRaw`SELECT * FROM "NoSuchTable"`,
        );
      const invoice = await renew(place);
      write.mockRestore();
      expect((await invoiceOf(invoice.id)).status).toBe('PENDING');
    });

    it('an invoice paid before its event got out asks for nothing', async () => {
      status = 500;
      const place = await makePlace();
      const invoice = await renew(place);
      await events.deliver();
      await billing.markInvoicePaid(invoice.id, { method: 'Cash' });
      status = 200;
      received = [];
      await events.deliver(new Date(Date.now() + HOUR));
      expect(about(place).map((e) => e.type)).toEqual(['tap1k.invoice.paid']);
    });

    it('each notice once per period, through the whole end of a plan', async () => {
      const place = await endingIn(9);
      for (let day = 0; day <= 20; day++) {
        await events.writeNotices(noon(day));
        await events.writeNotices(noon(day));
        await events.deliver(noon(day));
      }
      expect(
        about(place).map((e) => [
          e.type,
          e.data.daysLeftText,
          e.occurredAt.slice(0, 10),
        ]),
      ).toEqual([
        ['tap1k.period.ending', '7 days', addDays(manilaDay(new Date()), 3)],
        ['tap1k.period.ending', '1 day', addDays(manilaDay(new Date()), 9)],
        ['tap1k.period.ended', '', addDays(manilaDay(new Date()), 10)],
        ['tap1k.taps.stopping', '', addDays(manilaDay(new Date()), 16)],
      ]);
      expect(about(place)[0].data).toMatchObject({
        payUrl: 'https://app.example.test/billing',
        qrImageUrl: '',
      });
    });

    it('caught up after a sleep, with the unpaid invoice in it, and not at night', async () => {
      const place = await endingIn(4);
      const invoice = await renew(place);
      await events.deliver();
      received = [];
      const midnight = new Date(noon().getTime() - 11 * HOUR);
      expect(await events.writeNotices(midnight)).toBe(0);
      await events.writeNotices(noon());
      await events.deliver(noon());
      expect(about(place)).toHaveLength(1);
      expect(about(place)[0].data).toMatchObject({
        daysLeftText: '5 days',
        payUrl: `https://app.example.test/pay/${invoice.payToken}`,
      });
    });

    it('free and demo places hear nothing', async () => {
      const free = await endingIn(0, {}, { complimentary: true });
      const demo = await endingIn(0, { isDemo: true });
      await renew(demo);
      await events.writeNotices(noon());
      await events.deliver(noon());
      expect([...about(free), ...about(demo)]).toEqual([]);
    });
  });
});
