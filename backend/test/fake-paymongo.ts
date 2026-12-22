import { createHmac } from 'crypto';
import { createServer, IncomingMessage, Server } from 'http';
import type { AddressInfo } from 'net';

export const read = async (req: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
};
export const listen = (server: Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );

/** Just enough of PayMongo's Checkout API, following docs.paymongo.com, to test against locally. */
export class FakePaymongo {
  sessions = new Map<string, any>();
  requests: string[] = [];
  /** Answer everything with this status. */
  broken: number | null = null;
  delayMs = 0;
  private server = createServer((req, res) => void this.answer(req, res));

  start = () => listen(this.server);
  stop = () =>
    new Promise<void>((resolve) => {
      this.server.closeAllConnections();
      this.server.close(() => resolve());
    });

  private async answer(req: IncomingMessage, res: any) {
    const body = await read(req);
    this.requests.push(`${req.method} ${req.url}`);
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    const fail = (status: number, code: string) =>
      send(status, { errors: [{ code, detail: code }] });
    if (this.broken) return fail(this.broken, 'internal_server_error');
    const auth = Buffer.from(
      (req.headers.authorization ?? '').replace('Basic ', ''),
      'base64',
    ).toString();
    if (auth !== 'sk_test_fake:') return fail(401, 'unauthorized');

    if (req.method === 'POST' && req.url === '/v2/checkout_sessions') {
      const { attributes } = JSON.parse(body).data;
      if (!attributes.line_items?.length || !attributes.payment_method_types) {
        return fail(400, 'parameter_required');
      }
      const id = `cs_${this.sessions.size + 1}_${Date.now()}`;
      const session = {
        id,
        type: 'checkout_session',
        attributes: {
          ...attributes,
          checkout_url: `https://checkout.example.test/${id}`,
          status: 'active',
          livemode: false,
          payments: [] as any[],
        },
      };
      this.sessions.set(id, session);
      return send(200, { data: session });
    }
    const [, id, expire] =
      /^\/v1\/checkout_sessions\/([^/]+)(\/expire)?$/.exec(req.url ?? '') ?? [];
    const session = this.sessions.get(id);
    if (!session) return fail(404, 'not_found');
    if (expire) {
      const busy = session.attributes.payments.some((p: any) =>
        ['paid', 'pending', 'processing'].includes(p.attributes.status),
      );
      if (busy || session.attributes.status === 'expired') {
        return fail(400, 'not_allowed');
      }
      session.attributes.status = 'expired';
    }
    return send(200, { data: session });
  }

  /** The payer pays. Returns the event PayMongo would send. */
  pay(id: string, over: { amount?: number; currency?: string } = {}) {
    const session = this.sessions.get(id);
    session.attributes.payments.push({
      id: `pay_${id}`,
      type: 'payment',
      attributes: {
        amount: over.amount ?? session.attributes.line_items[0].amount,
        currency: over.currency ?? 'PHP',
        status: 'paid',
        source: { type: 'gcash' },
      },
    });
    return paidEvent(session);
  }
}

export const paidEvent = (session: any) => ({
  data: {
    id: `evt_${session.id}`,
    type: 'event',
    attributes: {
      type: 'checkout_session.payment.paid',
      livemode: false,
      data: session,
    },
  },
});

export const sign = (raw: string, secret: string, at = Date.now()) => {
  const t = Math.floor(at / 1000);
  const te = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return `t=${t},te=${te},li=`;
};
