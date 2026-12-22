import { NotFoundException } from '@nestjs/common';
import type { Prisma, TenantBilling } from '@prisma/client';
import {
  PRICE_GROUPS,
  PriceGroupKey,
  priceGroupForPlaceType,
} from '../place-types/price-groups';
import { countBillablePeople } from './billable-people';
import {
  addDays,
  BillingTerms,
  blocksNeeded,
  Day,
  dayOfMonth,
  fromDbDate,
  manilaDay,
  toDbDate,
} from './billing-rules';

/** Same as Tenant.trialDurationDays' default. */
const DEFAULT_TRIAL_DAYS = 28;

/** Today's prices of a group, as the columns of a billing record. */
export function agreedPrices(priceGroup: PriceGroupKey) {
  return { priceGroup, ...PRICE_GROUPS[priceGroup].prices };
}

/** Blocks for this many people, within what the group allows (a home has one block). */
export function blocksFor(priceGroup: PriceGroupKey, people: number): number {
  const group = PRICE_GROUPS[priceGroup];
  const needed = blocksNeeded(people, group.prices.blockSize);
  return group.maxBlocks === null ? needed : Math.min(needed, group.maxBlocks);
}

/** A free period from today: nothing is due until it ends. */
export function trialPeriod(trialDays: number, today: Day) {
  const end = addDays(today, trialDays);
  return {
    periodStart: toDbDate(today),
    periodEnd: toDbDate(end),
    trialEndsOn: toDbDate(end),
    anchorDay: dayOfMonth(end),
    carryBlocks: null,
    nextBlocks: null,
  };
}

/**
 * The billing record of a new place: its type's price group at today's prices, one block, and the
 * free trial. For `billing: { create: newBillingRecord(...) }` when a tenant is created.
 */
export function newBillingRecord(
  placeType: string | null | undefined,
  options: { trialDays?: number; people?: number; now?: Date } = {},
): Prisma.TenantBillingCreateWithoutTenantInput {
  const priceGroup = priceGroupForPlaceType(placeType);
  return {
    ...agreedPrices(priceGroup),
    ...trialPeriod(
      options.trialDays ?? DEFAULT_TRIAL_DAYS,
      manilaDay(options.now ?? new Date()),
    ),
    blocks: blocksFor(priceGroup, options.people ?? 0),
  };
}

/** The place's record. Made here only for a place created without one (seeders). */
export async function ensureBilling(
  db: Prisma.TransactionClient,
  tenantId: string,
  now: Date,
): Promise<TenantBilling> {
  const existing = await db.tenantBilling.findUnique({ where: { tenantId } });
  if (existing) return existing;
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { placeType: true, trialDurationDays: true, isDemo: true },
  });
  if (!tenant) throw new NotFoundException('Place not found');
  await db.tenantBilling.createMany({
    data: [
      {
        ...newBillingRecord(tenant.placeType, {
          trialDays: tenant.trialDurationDays,
          people: await countBillablePeople(db, tenantId, now),
          now,
        }),
        tenantId,
        complimentary: tenant.isDemo,
      },
    ],
    skipDuplicates: true,
  });
  return db.tenantBilling.findUniqueOrThrow({ where: { tenantId } });
}

/** The record as the billing rules read it. */
export function termsOf(b: TenantBilling): BillingTerms {
  return {
    blockSize: b.blockSize,
    firstBlockPrice: b.firstBlockPrice,
    extraBlockPrice: b.extraBlockPrice,
    extraBranchPrice: b.extraBranchPrice,
    yearlyMonths: b.yearlyMonths,
    cycle: b.cycle,
    blocks: b.blocks,
    carryBlocks: b.carryBlocks,
    nextBlocks: b.nextBlocks,
    periodStart: fromDbDate(b.periodStart),
    periodEnd: fromDbDate(b.periodEnd),
    trialEndsOn: b.trialEndsOn ? fromDbDate(b.trialEndsOn) : null,
  };
}
