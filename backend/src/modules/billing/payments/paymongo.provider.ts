import { Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import {
  CheckoutInput,
  CheckoutState,
  CreatedCheckout,
  IncomingWebhook,
  PaymentProvider,
  ReportedPayment,
  WebhookRefused,
} from './payment-provider';

/**
 * The PayMongo account is shared with another product. Every checkout of ours says so in its
 * metadata, which comes back in the webhook. This file only ever touches checkouts it made: never
 * list, change or delete anything else in that account, its webhooks included. And never put a
 * `tenantId` in the metadata: the other product takes that as a payment of its own.
 */
const APP = 'tap1k';

const TIMEOUT_MS = 4000;
/** Making a checkout may take longer than asking about one. */
const CREATE_TIMEOUT_MS = 12000;
/**
 * PayMongo tries a delivery up to 12 more times with growing gaps, and doesn't say whether it signs
 * each try again. So this is wide: a real payment must not be refused because our server was down.
 * A repeat inside it does nothing, since a payment is only ever applied once.
 */
const OLDEST_WEBHOOK_MS = 3 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 10 * 60 * 1000;

const DEFAULT_METHODS = ['gcash', 'paymaya', 'qrph', 'card'];
const METHOD_NAMES: Record<string, string> = {
  gcash: 'GCash',
  paymaya: 'Maya',
  qrph: 'QR Ph',
  card: 'Card',
  grab_pay: 'GrabPay',
  shopeepay: 'ShopeePay',
  shopee_pay: 'ShopeePay',
  dob: 'Online banking',
  brankas: 'Online banking',
  billease: 'BillEase',
};

interface Payment {
  id?: string;
  attributes?: {
    amount?: number;
    currency?: string;
    status?: string;
    source?: { type?: string };
  };
}
interface Session {
  id?: string;
  type?: string;
  attributes?: {
    checkout_url?: string;
    status?: string;
    metadata?: Record<string, unknown> | null;
    payments?: Payment[] | null;
  };
}

/**
 * PayMongo's hosted checkout, one-time payments in PHP.
 * https://docs.paymongo.com/docs/payment-channels-hosted-checkout
 * https://docs.paymongo.com/docs/developer-tools-webhook-setup-management (signature)
 */
@Injectable()
export class PaymongoProvider implements PaymentProvider {
  readonly key = 'paymongo';

  private get secretKey() {
    return process.env.PAYMONGO_SECRET_KEY?.trim() ?? '';
  }
  private get webhookSecret() {
    return process.env.PAYMONGO_WEBHOOK_SECRET?.trim() ?? '';
  }
  private get live() {
    return this.secretKey.startsWith('sk_live_');
  }

  /** Without the webhook secret we could take money and never hear about it, so both are needed. */
  isConfigured() {
    return (
      /^sk_(live|test)_/.test(this.secretKey) && this.webhookSecret.length > 0
    );
  }

  async createCheckout(input: CheckoutInput): Promise<CreatedCheckout> {
    const methods = (process.env.PAYMONGO_PAYMENT_METHODS ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    const { ok, status, session, error } = await this.call(
      'POST',
      '/v2/checkout_sessions',
      CREATE_TIMEOUT_MS,
      {
        data: {
          attributes: {
            line_items: [
              {
                name: input.title,
                amount: input.amountMinor,
                currency: input.currency,
                quantity: 1,
              },
            ],
            payment_method_types: methods.length ? methods : DEFAULT_METHODS,
            description: input.title,
            reference_number: input.reference,
            metadata: { app: APP, invoiceId: input.invoiceId },
            success_url: input.successUrl,
            cancel_url: input.cancelUrl,
            send_email_receipt: false,
          },
        },
      },
    );
    const url = session?.attributes?.checkout_url;
    if (!ok || !session?.id || !url?.startsWith('http')) {
      throw new Error(`PayMongo made no checkout (${status}): ${error}`);
    }
    return { externalId: session.id, url };
  }

  async checkoutState(externalId: string): Promise<CheckoutState> {
    const { ok, status, session, error } = await this.call(
      'GET',
      `/v1/checkout_sessions/${encodeURIComponent(externalId)}`,
    );
    // Not known with these keys (test keys swapped for live ones): nobody can pay it for us.
    if (status === 404) return 'closed';
    if (!ok || !session) {
      throw new Error(`PayMongo didn't say (${status}): ${error}`);
    }
    return stateOf(session);
  }

  async closeCheckout(externalId: string): Promise<CheckoutState> {
    const { ok, status, error } = await this.call(
      'POST',
      `/v1/checkout_sessions/${encodeURIComponent(externalId)}/expire`,
    );
    if (ok || status === 404) return 'closed';
    if (status !== 400) {
      throw new Error(`PayMongo didn't close it (${status}): ${error}`);
    }
    // 400: already expired, paid, or a payment is still going through.
    const state = await this.checkoutState(externalId);
    return state === 'open' ? 'processing' : state;
  }

  readWebhook({
    rawBody,
    header,
    now,
  }: IncomingWebhook): ReportedPayment | null {
    this.checkSignature(rawBody, header('paymongo-signature'), now);
    let body: any;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new WebhookRefused('The message is not JSON');
    }
    // PayMongo's docs show two shapes: the usual event envelope, and a flatter one on the Hosted
    // Checkout page. Both are read.
    const event = body?.data?.attributes?.type
      ? body.data.attributes
      : body?.data;
    if (event?.type !== 'checkout_session.payment.paid') return null;
    // Test money must never pay a live invoice, nor the other way round.
    if (event.livemode !== this.live) return null;
    const session = event.data as Session | undefined;
    const paid = session?.attributes?.payments?.find(
      (p) => p.attributes?.status === 'paid',
    );
    const { amount, currency, source } = paid?.attributes ?? {};
    const metadata = session?.attributes?.metadata;
    const ours = metadata?.app === APP;
    if (
      !session?.id ||
      !paid?.id ||
      !Number.isInteger(amount) ||
      typeof currency !== 'string'
    ) {
      if (!ours) return null;
      throw new WebhookRefused('The message has no paid payment in it');
    }
    const invoiceId = ours ? metadata?.invoiceId : null;
    return {
      checkoutId: session.id,
      ours,
      invoiceId: typeof invoiceId === 'string' ? invoiceId : null,
      paymentId: paid.id,
      amountMinor: amount as number,
      currency: currency.toUpperCase(),
      method: METHOD_NAMES[source?.type ?? ''] ?? 'PayMongo',
    };
  }

  /** Header: t=<unix seconds>,te=<test signature>,li=<live signature>. Signed: "<t>.<raw body>". */
  private checkSignature(
    rawBody: Buffer,
    header: string | undefined,
    now: Date,
  ) {
    if (!this.isConfigured()) {
      throw new WebhookRefused('PayMongo is not set up here', false);
    }
    const parts = new Map(
      (header ?? '').split(',').map((part) => {
        const at = part.indexOf('=');
        return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
      }),
    );
    const time = parts.get('t') ?? '';
    const given = parts.get(this.live ? 'li' : 'te') ?? '';
    if (!/^\d{1,12}$/.test(time) || !/^[0-9a-f]{64}$/i.test(given)) {
      throw new WebhookRefused('No signature');
    }
    const expected = createHmac('sha256', this.webhookSecret)
      .update(`${time}.`)
      .update(rawBody)
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(given, 'hex'))) {
      throw new WebhookRefused('Wrong signature');
    }
    const age = now.getTime() - Number(time) * 1000;
    if (age > OLDEST_WEBHOOK_MS || age < -CLOCK_SKEW_MS) {
      throw new WebhookRefused('The message is too old');
    }
  }

  private async call(
    method: 'GET' | 'POST',
    path: string,
    timeout = TIMEOUT_MS,
    body?: unknown,
  ) {
    const base = process.env.PAYMONGO_API_URL || 'https://api.paymongo.com';
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.secretKey}:`).toString('base64')}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
      redirect: 'error',
    });
    const json = (await response.json().catch(() => null)) as {
      data?: Session;
      errors?: { code?: string; detail?: string }[];
    } | null;
    return {
      ok: response.ok,
      status: response.status,
      session: json?.data,
      error: (json?.errors ?? [])
        .map((e) => `${e.code}: ${e.detail}`)
        .join('; ')
        .slice(0, 300),
    };
  }
}

function stateOf(session: Session): CheckoutState {
  const payments = session.attributes?.payments ?? [];
  const has = (...statuses: string[]) =>
    payments.some((p) => statuses.includes(p.attributes?.status ?? ''));
  if (has('paid')) return 'paid';
  if (session.attributes?.status === 'expired') return 'closed';
  return has('pending', 'processing') ? 'processing' : 'open';
}
