import type { Prisma } from '@prisma/client';
import { localDayStart } from '../access/hours-report';
import { countBillablePeople } from './billable-people';
import { ensureBilling, termsOf } from './billing-records';
import {
  addDays,
  blocksOn,
  Day,
  fromDbDate,
  GRACE_DAYS,
  manilaDay,
  periodState,
} from './billing-rules';

type Db = Prisma.TransactionClient;

export const PLAN_ENDED_MESSAGE =
  "This place's plan has ended. The owner can renew it on the Billing page.";

/** The first day a place that did not pay is stopped: taps refused, website view-only. */
export const stopsOn = (periodEnd: Day): Day => addDays(periodEnd, GRACE_DAYS);

/**
 * Whether a place is stopped now. One small indexed read and no cache, so a payment or a longer
 * period lifts it at once. Free places never stop, nor does a place with no record yet (its trial
 * starts when the record is made).
 */
export async function isPlaceStopped(
  db: Db,
  tenantId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const billing = await db.tenantBilling.findUnique({
    where: { tenantId },
    select: { complimentary: true, periodEnd: true },
  });
  if (!billing || billing.complimentary) return false;
  const terms = { periodEnd: fromDbDate(billing.periodEnd), trialEndsOn: null };
  return periodState(terms, manilaDay(now)) === 'ended';
}

/** What a tablet needs to stop by itself while offline. Times are epoch ms, 00:00 in Manila. */
export interface PlaceBilling {
  /** Start of the first unpaid day. */
  periodEndsAt: number;
  /** From here on taps are refused. */
  stopsAt: number;
  peopleLimit: number;
  peopleCount: number;
}

/** null = free of charge: never stops, no limit. */
export async function placeBilling(
  db: Db,
  tenantId: string,
  now: Date = new Date(),
): Promise<PlaceBilling | null> {
  const billing = await ensureBilling(db, tenantId, now);
  if (billing.complimentary) return null;
  const terms = termsOf(billing);
  return {
    periodEndsAt: localDayStart(terms.periodEnd).getTime(),
    stopsAt: localDayStart(stopsOn(terms.periodEnd)).getTime(),
    peopleLimit: blocksOn(terms, manilaDay(now)) * billing.blockSize,
    peopleCount: await countBillablePeople(db, tenantId, now),
  };
}
