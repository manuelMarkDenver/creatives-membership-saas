import { BadRequestException } from '@nestjs/common';
import { GymMemberSubscription, Prisma } from '@prisma/client';
import { addDays, DAY_MS, passDate } from './pass-dates';

/**
 * Changes to days already sold: taking a sale back, and freezing a pass.
 *
 * Tablets keep the first copy of a period made on the web, so such a period is never edited: it is
 * cancelled and a new one takes its place. A period sold on a tablet is different. Tablets work its
 * dates out again from the payments, so here only the server's dates change.
 */
type Tx = Prisma.TransactionClient;

/** The sale never happened. */
export const VOIDED_AT_FRONT_DESK = 'Voided at front desk';
/** Another period took its place. */
export const REPLACED = 'Replaced by a new period';
/** The days left are kept until someone unfreezes the pass. */
export const FROZEN = 'Pass frozen';

const HIDDEN = [VOIDED_AT_FRONT_DESK, REPLACED];

/** Is this period only bookkeeping, not something the member had? */
export const isHidden = (p: { cancellationReason: string | null }) =>
  p.cancellationReason !== null && HIDDEN.includes(p.cancellationReason);

/** The same as a filter, for lists of a member's passes. */
export const NOT_HIDDEN: Prisma.GymMemberSubscriptionWhereInput = {
  OR: [
    { cancellationReason: null },
    { cancellationReason: { notIn: HIDDEN } },
  ],
};

/** The period that holds a cancelled one's days now: its replacement, or the pass given back. */
const nextOf = (p: GymMemberSubscription): string | undefined =>
  (p.usageData as { next?: string } | null)?.next;
const daysBetween = (from: Date, to: Date) =>
  Math.round((to.getTime() - from.getTime()) / DAY_MS);
const later = (a: Date, b: Date) => (a > b ? a : b);

/** Cancels a period and puts one with other dates in its place, payment included. */
async function replace(
  tx: Tx,
  p: GymMemberSubscription,
  startDate: Date,
  endDate: Date,
  soldAt: Date,
) {
  const copy = await tx.gymMemberSubscription.create({
    data: {
      tenantId: p.tenantId,
      branchId: p.branchId,
      memberId: p.memberId,
      gymMembershipPlanId: p.gymMembershipPlanId,
      status: 'ACTIVE',
      startDate,
      endDate,
      price: p.price,
      currency: p.currency,
      autoRenew: false,
      createdAt: soldAt,
    },
  });
  await tx.gymMemberSubscription.update({
    where: { id: p.id },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancellationReason: REPLACED,
      usageData: { next: copy.id },
    },
  });
  await tx.customerTransaction.updateMany({
    where: { gymMemberSubscriptionId: p.id },
    data: { gymMemberSubscriptionId: copy.id },
  });
}

/**
 * Moves the periods paid ahead right after `p` earlier, now that `p` ends at `newEnd`. Returns how
 * many days earlier the last of them ends.
 */
async function closeGap(
  tx: Tx,
  p: GymMemberSubscription,
  newEnd: Date,
): Promise<number> {
  const rows = await tx.gymMemberSubscription.findMany({
    where: {
      tenantId: p.tenantId,
      memberId: p.memberId,
      id: { not: p.id },
      startDate: { gte: p.endDate },
      // Periods cancelled or frozen together belong together.
      ...(p.status === 'CANCELLED'
        ? {
            status: 'CANCELLED',
            cancelledAt: p.cancelledAt,
            AND: NOT_HIDDEN,
          }
        : { status: { not: 'CANCELLED' } }),
    },
    orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
  });
  let oldEnd = p.endDate;
  let free = newEnd;
  for (const row of rows) {
    if (row.startDate > oldEnd) return 0; // not paid straight after
    const sale = await tx.memberPayment.findUnique({
      where: { subscriptionId: row.id },
      select: { paidAt: true },
    });
    const soldAt = sale?.paidAt ?? row.createdAt;
    const startDate = later(free, passDate(soldAt));
    if (startDate >= row.startDate) return 0;
    const endDate = addDays(startDate, daysBetween(row.startDate, row.endDate));
    if (sale || row.status === 'CANCELLED') {
      await tx.gymMemberSubscription.update({
        where: { id: row.id },
        data: { startDate, endDate },
      });
    } else {
      await replace(tx, row, startDate, endDate, soldAt);
    }
    oldEnd = row.endDate;
    free = endDate;
  }
  return daysBetween(free, oldEnd);
}

/** A period, or the one that replaced it. */
async function latestCopy(tx: Tx, id: string): Promise<GymMemberSubscription> {
  const p = await tx.gymMemberSubscription.findUniqueOrThrow({ where: { id } });
  return p.cancellationReason === REPLACED ? latestCopy(tx, nextOf(p)!) : p;
}

/** Takes `days` off a period (all of them by default), and off the pass its days went to. */
async function takeOff(tx: Tx, id: string, days?: number): Promise<void> {
  const p = await latestCopy(tx, id);
  if (p.cancellationReason === VOIDED_AT_FRONT_DESK) return;
  const endDate = days === undefined ? p.startDate : addDays(p.endDate, -days);
  const nothingLeft = endDate <= p.startDate;
  const moved = await closeGap(tx, p, nothingLeft ? p.startDate : endDate);
  if (nothingLeft) {
    await tx.gymMemberSubscription.update({
      where: { id: p.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: p.cancelledAt ?? new Date(),
        cancellationReason: VOIDED_AT_FRONT_DESK,
        autoRenew: false,
      },
    });
  } else if (p.status === 'CANCELLED') {
    await tx.gymMemberSubscription.update({
      where: { id: p.id },
      data: { endDate },
    });
  } else {
    await replace(tx, p, p.startDate, endDate, p.createdAt);
  }
  // Frozen or cancelled, then given back: those days come off the pass they went to.
  const next = nextOf(p);
  if (next && moved > 0) await takeOff(tx, next, moved);
}

interface Why {
  reason: string;
  /** The user who did it. */
  by: string | null;
}

/** Takes a payment out of the money. It stays on record. */
export async function voidTransaction(
  tx: Tx,
  t: { id: string; metadata: Prisma.JsonValue },
  { reason, by }: Why,
) {
  await tx.customerTransaction.update({
    where: { id: t.id },
    data: {
      status: 'CANCELLED',
      notes: reason,
      metadata: {
        ...((t.metadata as Prisma.JsonObject | null) ?? {}),
        voidedBy: by,
        voidedAt: new Date().toISOString(),
      },
    },
  });
}

/**
 * Takes a sale back, days and money, as if it never happened: days paid ahead after it move up.
 * Call lockMember first.
 */
export async function voidSale(tx: Tx, periodId: string, why: Why) {
  const { id } = await latestCopy(tx, periodId);
  await takeOff(tx, id);
  const payments = await tx.customerTransaction.findMany({
    where: { gymMemberSubscriptionId: id, status: 'COMPLETED' },
    select: { id: true, metadata: true },
  });
  for (const t of payments) await voidTransaction(tx, t, why);
}

/** Marks periods cancelled together as given back in the period `next`. */
export async function linkGivenBack(
  tx: Tx,
  p: GymMemberSubscription,
  next: string,
) {
  await tx.gymMemberSubscription.updateMany({
    where: {
      tenantId: p.tenantId,
      memberId: p.memberId,
      status: 'CANCELLED',
      cancelledAt: p.cancelledAt,
      AND: NOT_HIDDEN,
    },
    data: { usageData: { next } },
  });
}

/** The last frozen period of a member whose pass is frozen now, or null. */
export async function frozenPass(
  tx: Tx,
  tenantId: string,
  memberId: string,
): Promise<GymMemberSubscription | null> {
  const p = await tx.gymMemberSubscription.findFirst({
    where: {
      tenantId,
      memberId,
      status: 'CANCELLED',
      cancelledAt: { not: null },
      AND: NOT_HIDDEN,
    },
    orderBy: [{ cancelledAt: 'desc' }, { endDate: 'desc' }],
  });
  return p?.cancellationReason === FROZEN && !nextOf(p) ? p : null;
}

/** Days kept in a frozen pass. The day it was frozen counts as used. */
export const frozenDays = (p: { endDate: Date; cancelledAt: Date | null }) =>
  Math.max(0, daysBetween(passDate(p.cancelledAt ?? new Date()), p.endDate));

/**
 * Stops the pass today and keeps the days left. To tablets it is cancelled, so older ones refuse
 * the card too. The member keeps their card. Returns the days kept. Call lockMember first.
 */
export async function freezePass(
  tx: Tx,
  tenantId: string,
  memberId: string,
  notes?: string,
): Promise<number> {
  const running = {
    tenantId,
    memberId,
    status: 'ACTIVE',
    endDate: { gte: passDate() },
  } as const;
  const last = await tx.gymMemberSubscription.findFirst({
    where: running,
    orderBy: { endDate: 'desc' },
  });
  if (!last) {
    throw new BadRequestException('They have no running pass to freeze.');
  }
  const cancelledAt = new Date();
  const days = frozenDays({ endDate: last.endDate, cancelledAt });
  if (days === 0) {
    throw new BadRequestException(
      'Their pass ends today, so there are no days to keep.',
    );
  }
  await tx.gymMemberSubscription.updateMany({
    where: running,
    data: {
      status: 'CANCELLED',
      cancelledAt,
      cancellationReason: FROZEN,
      cancellationNotes: notes,
      autoRenew: false,
    },
  });
  return days;
}

/**
 * Starts a frozen pass again on the day of `at`, with the days it kept, as a new free period.
 * Null when the pass is not frozen or has no days left. Call lockMember first.
 */
export async function unfreezePass(
  tx: Tx,
  tenantId: string,
  memberId: string,
  at: Date | number = Date.now(),
): Promise<GymMemberSubscription | null> {
  const frozen = await frozenPass(tx, tenantId, memberId);
  if (!frozen || frozenDays(frozen) === 0) return null;
  const startDate = later(passDate(at), passDate(frozen.cancelledAt!));
  const pass = await tx.gymMemberSubscription.create({
    data: {
      tenantId,
      memberId,
      branchId: frozen.branchId,
      gymMembershipPlanId: frozen.gymMembershipPlanId,
      status: 'ACTIVE',
      startDate,
      endDate: addDays(startDate, frozenDays(frozen)),
      price: 0, // already paid for
      currency: frozen.currency,
      autoRenew: false,
    },
  });
  await linkGivenBack(tx, frozen, pass.id);
  return pass;
}

