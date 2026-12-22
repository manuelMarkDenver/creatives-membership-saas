import { createHmac } from 'crypto';
import { WebhookRefused } from './payment-provider';
import { PaymongoProvider } from './paymongo.provider';
import { ProviderRegistry } from './provider-registry';

const now = new Date('2026-12-22T04:00:00Z');
const seconds = Math.floor(now.getTime() / 1000);

const event = (over: any = {}, attributes: any = {}) => ({
  data: {
    id: 'evt_1',
    type: 'event',
    attributes: {
      type: 'checkout_session.payment.paid',
      livemode: false,
      data: {
        id: 'cs_1',
        type: 'checkout_session',
        attributes: {
          metadata: { app: 'tap1k', invoiceId: 'inv-1' },
          payments: [
            { id: 'pay_0', attributes: { status: 'failed', amount: 49900 } },
            {
              id: 'pay_1',
              attributes: {
                status: 'paid',
                amount: 49900,
                currency: 'PHP',
                source: { type: 'gcash' },
              },
            },
          ],
          ...attributes,
        },
      },
      ...over,
    },
  },
});

describe('PaymongoProvider', () => {
  const env = { ...process.env };
  const provider = new PaymongoProvider();
  beforeEach(() => {
    process.env.PAYMONGO_SECRET_KEY = 'sk_test_x';
    process.env.PAYMONGO_WEBHOOK_SECRET = 'whsk_x';
  });
  afterAll(() => {
    process.env = env;
  });

  const read = (
    body: unknown,
    o: { t?: number; secret?: string; field?: string; header?: string } = {},
  ) => {
    const rawBody = Buffer.from(JSON.stringify(body));
    const t = o.t ?? seconds;
    const signature = createHmac('sha256', o.secret ?? 'whsk_x')
      .update(`${t}.${rawBody.toString()}`)
      .digest('hex');
    const header =
      o.header ??
      (o.field === 'li'
        ? `t=${t},te=,li=${signature}`
        : `t=${t},te=${signature},li=`);
    return provider.readWebhook({
      rawBody,
      header: (name) => (name === 'paymongo-signature' ? header : undefined),
      now,
    });
  };

  it('reads the paid payment out of a signed event', () => {
    expect(read(event())).toEqual({
      checkoutId: 'cs_1',
      ours: true,
      invoiceId: 'inv-1',
      paymentId: 'pay_1',
      amountMinor: 49900,
      currency: 'PHP',
      method: 'GCash',
    });
  });

  it("reads the flatter shape of PayMongo's Hosted Checkout page too", () => {
    const { type, livemode, data } = event().data.attributes;
    expect(
      read({ event_type: 'send.webhook', data: { type, livemode, data } }),
    ).toMatchObject({ paymentId: 'pay_1', invoiceId: 'inv-1' });
  });

  it('refuses a missing, wrong, misplaced or old signature', () => {
    for (const options of [
      { header: '' },
      { header: `t=${seconds},te=,li=` },
      { secret: 'other' },
      { field: 'li' },
      { t: seconds - 4 * 24 * 3600 },
      { t: seconds + 3600 },
    ]) {
      expect(() => read(event(), options)).toThrow(WebhookRefused);
    }
  });

  it('refuses everything while a key is missing', () => {
    delete process.env.PAYMONGO_WEBHOOK_SECRET;
    expect(() => read(event(), { secret: '' })).toThrow('not set up');
    expect(provider.isConfigured()).toBe(false);
  });

  it('live keys only take live payments, with the live signature', () => {
    process.env.PAYMONGO_SECRET_KEY = 'sk_live_x';
    expect(read(event(), { field: 'li' })).toBeNull();
    expect(read(event({ livemode: true }), { field: 'li' })).not.toBeNull();
    expect(() => read(event({ livemode: true }))).toThrow(WebhookRefused);
  });

  it("another product's events are not ours, whatever they look like", () => {
    expect(read(event({ type: 'payment.paid' }))).toBeNull();
    expect(read(event({}, { metadata: null, payments: [] }))).toBeNull();
    expect(
      read(event({}, { metadata: { invoiceId: 'inv-1' } })),
    ).toMatchObject({ ours: false, invoiceId: null });
  });

  it('the country picks the provider, and without keys it is by hand', () => {
    const registry = new ProviderRegistry(provider);
    expect(registry.forCountry('PH')).toBe(provider);
    expect(registry.forCountry('US')).toBeNull();
    delete process.env.PAYMONGO_SECRET_KEY;
    expect(registry.forCountry('PH')).toBeNull();
  });
});
