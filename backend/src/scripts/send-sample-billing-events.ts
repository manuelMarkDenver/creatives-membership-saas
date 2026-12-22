/**
 * Posts one sample of each billing event to an address, to teach GoHighLevel (or any other tool) the
 * fields and to try its emails. Made by the same code as the real ones. No database, no real people.
 *
 *   cd backend
 *   npx ts-node src/scripts/send-sample-billing-events.ts <address>
 *   npx ts-node src/scripts/send-sample-billing-events.ts <address> --only=tap1k.invoice.created
 *   npx ts-node src/scripts/send-sample-billing-events.ts <address> --email=you@your-own-address
 *   npx ts-node src/scripts/send-sample-billing-events.ts --print
 *
 * The usual address is owner@example.com, which cannot receive mail. Use --email to see an email.
 */
import { randomUUID } from 'crypto';
import {
  BillingEventType,
  EVENT_TYPES,
  eventPayload,
} from '../modules/billing/events/event-payload';

process.env.FRONTEND_URL ||= 'https://app.example.com';

const args = process.argv.slice(2);
const option = (name: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const url = args.find((a) => !a.startsWith('--'));
const print = args.includes('--print');
const only = option('only');

/** Days left in the period when each notice goes out. */
const DAYS_LEFT: Partial<Record<BillingEventType, number>> = {
  'tap1k.period.ending': 7,
  'tap1k.period.ended': 0,
  'tap1k.taps.stopping': -6,
};

function sample(type: BillingEventType) {
  const paid = type === 'tap1k.invoice.paid';
  return eventPayload({
    id: print ? '00000000-0000-4000-8000-000000000001' : randomUUID(),
    type,
    occurredAt: print ? new Date('2026-12-23T01:00:00Z') : new Date(),
    place: { id: '00000000-0000-4000-8000-000000000002', name: 'Sample Gym' },
    owner: {
      email: option('email') ?? 'owner@example.com',
      firstName: 'Sam',
      lastName: 'Sample',
    },
    facts: {
      periodEnd: paid ? '2027-01-30' : '2026-12-30',
      daysLeft: DAYS_LEFT[type] ?? (paid ? 38 : 7),
      onTrial: false,
      howToPay: 'GCash: Sample Name\nBank: Sample Bank, Sample Name',
      invoice: {
        id: '00000000-0000-4000-8000-000000000003',
        number: 3,
        type: 'RENEWAL',
        amount: 1497,
        currency: 'PHP',
        cycle: 'MONTHLY',
        previousBlocks: 3,
        blocks: 3,
        branches: 1,
        periodStart: new Date('2026-12-30'),
        periodEnd: new Date('2027-01-30'),
        paidAt: paid ? new Date('2026-12-23T01:00:00Z') : null,
        paymentMethod: paid ? 'GCash' : null,
        payToken: '0'.repeat(64),
      },
    },
  });
}

async function main() {
  const types = EVENT_TYPES.filter((type) => !only || type === only);
  if (!types.length || (!url && !print)) {
    console.error(
      `Usage: npx ts-node src/scripts/send-sample-billing-events.ts <address> [--only=type] [--email=address] [--print]\nTypes: ${EVENT_TYPES.join(', ')}`,
    );
    process.exit(1);
  }
  for (const type of types) {
    const event = sample(type);
    if (print) console.log(JSON.stringify(event, null, 2));
    if (!url) continue;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tap1k-Event-Id': event.id,
      },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(15000),
    });
    console.log(`${type}: ${response.status}`);
    if (!response.ok) process.exitCode = 1;
  }
}
void main();
