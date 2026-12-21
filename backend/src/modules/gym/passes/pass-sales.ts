import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  GymMemberSubscription,
  GymMembershipPlan,
  Prisma,
} from '@prisma/client';
import {
  addDays,
  DAY_MS,
  isPassCurrent,
  nextPassStart,
  passDate,
} from './pass-dates';
import {
  frozenPass,
  linkGivenBack,
  NOT_HIDDEN,
  unfreezePass,
} from './pass-changes';

/**
 * Every way a member's pass is sold, cancelled or reopened goes through here.
 *
 * A period that was sold is never edited: tablets keep the first copy of a period they receive, so
 * a changed row would never reach them. Each change is a new row (or a cancelled one) instead.
 */
type Tx = Prisma.TransactionClient;

/** The same sale sent twice within this time is a double click, not a second sale. */
const REPEAT_MS = 10_000;

/** One change to a member's passes at a time (until the transaction ends). */
export async function lockMember(tx: Tx, memberId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${memberId}))`;
}

/** The running (or already paid ahead) period that ends last, if the pass is still good. */
export async function currentPass(
  tx: Tx,
  tenantId: string,
  memberId: string,
  at: Date | number = Date.now(),
): Promise<GymMemberSubscription | null> {
  return tx.gymMemberSubscription.findFirst({
    where: {
      tenantId,
      memberId,
      status: 'ACTIVE',
      endDate: { gte: passDate(at) },
    },
    orderBy: { endDate: 'desc' },
  });
}

/**
 * A plan the system keeps for its own bookkeeping, found by name whatever its state: names are
 * unique per place, so a switched off or deleted one must be reused, never created again.
 */
export async function bookkeepingPlan(
  tx: Tx,
  tenantId: string,
  name: string,
  create: Pick<
    Prisma.GymMembershipPlanUncheckedCreateInput,
    'price' | 'duration' | 'type' | 'isActive' | 'description'
  >,
): Promise<GymMembershipPlan> {
  return tx.gymMembershipPlan.upsert({
    where: { tenantId_name: { tenantId, name } },
    update: {},
    create: { tenantId, name, ...create },
  });
}

/** The plan a sale by days is filed under: one of that length, else a hidden bookkeeping plan. */
export async function planForDays(
  tx: Tx,
  tenantId: string,
  days: number,
  price: Prisma.Decimal | number,
): Promise<GymMembershipPlan> {
  return (
    (await tx.gymMembershipPlan.findFirst({
      where: { tenantId, duration: days, deletedAt: null },
      orderBy: { isActive: 'desc' },
    })) ??
    (await bookkeepingPlan(tx, tenantId, `Front desk renewal (${days} days)`, {
      price,
      duration: days,
      type: 'CUSTOM',
      isActive: false,
    }))
  );
}

export interface PassSale {
  tenantId: string;
  memberId: string;
  branchId: string | null;
  planId: string;
  days: number;
  amount: Prisma.Decimal | number;
  description: string;
  processedBy: string | null;
  paymentMethod?: string;
}

/**
 * Sells `days` more days: they are added to what the member has left, or start today. Records the
 * period and the payment. Refuses the same sale sent twice in a row. A frozen pass starts again, so
 * its days aren't lost. Call lockMember first.
 */
export async function sellPass(
  tx: Tx,
  sale: PassSale,
): Promise<GymMemberSubscription> {
  const now = new Date();
  const repeat = await tx.customerTransaction.findFirst({
    where: {
      tenantId: sale.tenantId,
      customerId: sale.memberId,
      status: 'COMPLETED',
      amount: sale.amount,
      description: sale.description,
      processedBy: sale.processedBy,
      createdAt: { gt: new Date(now.getTime() - REPEAT_MS) },
    },
    select: { id: true },
  });
  if (repeat) {
    throw new ConflictException(
      'This payment was just saved. Check the member before saving it again.',
    );
  }

  await unfreezePass(tx, sale.tenantId, sale.memberId, now);
  const current = await currentPass(tx, sale.tenantId, sale.memberId, now);
  const startDate = nextPassStart(current?.endDate, now);
  const subscription = await tx.gymMemberSubscription.create({
    data: {
      tenantId: sale.tenantId,
      branchId: sale.branchId,
      memberId: sale.memberId,
      gymMembershipPlanId: sale.planId,
      status: 'ACTIVE',
      startDate,
      endDate: addDays(startDate, sale.days),
      price: sale.amount,
      currency: 'PHP',
      autoRenew: false,
    },
  });
  await tx.customerTransaction.create({
    data: {
      tenantId: sale.tenantId,
      customerId: sale.memberId,
      gymMemberSubscriptionId: subscription.id,
      businessType: 'gym',
      transactionCategory: 'membership',
      amount: sale.amount,
      netAmount: sale.amount,
      currency: 'PHP',
      paymentMethod: sale.paymentMethod ?? 'cash',
      transactionType: 'PAYMENT',
      status: 'COMPLETED',
      description: sale.description,
      processedBy: sale.processedBy,
    },
  });
  await tx.gymMemberProfile.updateMany({
    where: {
      userId: sale.memberId,
      tenantId: sale.tenantId,
      status: { in: ['EXPIRED', 'INACTIVE', 'NO_SUBSCRIPTION', 'CANCELLED'] },
    },
    data: { status: 'ACTIVE' },
  });
  return subscription;
}

/** The plan being sold must be this place's, switched on and not deleted. */
export async function planOnSale(
  tx: Tx,
  tenantId: string,
  planId: string,
): Promise<GymMembershipPlan> {
  const plan = await tx.gymMembershipPlan.findFirst({
    where: { id: planId, tenantId, isActive: true, deletedAt: null },
  });
  if (!plan) {
    throw new NotFoundException('Membership plan not found or inactive');
  }
  return plan;
}

/**
 * Cancels everything the member has left, including days paid ahead. When the pass is already over,
 * the last period is marked cancelled. Returns the last period, or null when there was none.
 */
export async function cancelPasses(
  tx: Tx,
  tenantId: string,
  memberId: string,
  reason: string,
  notes?: string,
): Promise<GymMemberSubscription | null> {
  const last =
    (await currentPass(tx, tenantId, memberId)) ??
    (await tx.gymMemberSubscription.findFirst({
      where: { tenantId, memberId, AND: NOT_HIDDEN },
      orderBy: { endDate: 'desc' },
    }));
  if (!last) return null;
  const data = {
    status: 'CANCELLED' as const,
    cancelledAt: new Date(),
    cancellationReason: reason,
    cancellationNotes: notes,
    autoRenew: false,
  };
  await tx.gymMemberSubscription.updateMany({
    where: {
      tenantId,
      memberId,
      OR: [{ id: last.id }, { status: 'ACTIVE', endDate: { gte: passDate() } }],
    },
    data,
  });
  return last;
}

/**
 * Gives back a cancelled pass: a new, free period from today to the original end date. Days missed
 * while cancelled are not given back. Null when nothing is left (they need to renew instead).
 */
export async function reopenCancelledPass(
  tx: Tx,
  tenantId: string,
  memberId: string,
): Promise<GymMemberSubscription | null> {
  if (await currentPass(tx, tenantId, memberId)) return null;
  if (await frozenPass(tx, tenantId, memberId)) return null; // has its own way back
  // Periods cancelled together share the same time; the pass ran to the last of them.
  const last = await tx.gymMemberSubscription.findFirst({
    where: {
      tenantId,
      memberId,
      status: 'CANCELLED',
      cancelledAt: { not: null },
      AND: NOT_HIDDEN,
    },
    orderBy: [{ cancelledAt: 'desc' }, { endDate: 'desc' }],
  });
  if (!last || !isPassCurrent(last.endDate)) return null;
  const today = passDate();
  // Tablets skip a period of 0 days, so one that ends today starts yesterday.
  const startDate =
    last.endDate > today ? today : new Date(today.getTime() - DAY_MS);
  const pass = await tx.gymMemberSubscription.create({
    data: {
      tenantId,
      memberId,
      branchId: last.branchId,
      gymMembershipPlanId: last.gymMembershipPlanId,
      status: 'ACTIVE',
      startDate,
      endDate: last.endDate,
      price: 0, // already paid for
      currency: 'PHP',
      autoRenew: false,
    },
  });
  await linkGivenBack(tx, last, pass.id);
  return pass;
}

export const NOTHING_TO_REOPEN = () =>
  new BadRequestException(
    'Their pass is over, so there are no days left to give back. Renew them instead.',
  );
