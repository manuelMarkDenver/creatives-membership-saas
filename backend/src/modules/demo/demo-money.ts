/**
 * Made-up passes, payments and walk-ins of a sample gym, over about the last seven months. The plan is pure and
 * depends only on the people and the day, so two resets on one day give the same money. Nothing is after `now`.
 */
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { localDateOf, localDayStart } from '../access/hours-report';
import { FROZEN, REPLACED } from '../gym/passes/pass-changes';
import { addDays, dayNumber } from '../pay/pay-periods';
import { seededRandom } from './demo-random';
import { dayAt, type SampleMember, type SamplePlace } from './demo-people';

type Tx = Prisma.TransactionClient;
const MIN = 60 * 1000;

export const SAMPLE_PLANS = [
  { key: 'monthly', name: 'Monthly', price: 1200, duration: 30, type: 'MONTHLY', description: 'Use of the whole gym for 30 days' },
  { key: 'quarterly', name: 'Quarterly', price: 3300, duration: 90, type: 'QUARTERLY', description: 'Three months, for less than three times one month' },
  { key: 'student', name: 'Student Monthly', price: 900, duration: 30, type: 'STUDENT', description: 'With a school ID' },
] as const;
type PlanKey = (typeof SAMPLE_PLANS)[number]['key'];

export interface PlannedPass {
  memberId: string;
  branchId: string;
  plan: PlanKey;
  /** YYYY-MM-DD, as passes count them: the end is still a good day. */
  start: string;
  end: string;
  paidAt: Date;
  method: 'cash' | 'gcash';
  isFirst: boolean;
  status: 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
  stopped?: { at: Date; reason: string; notes: string };
}

/** A moment on a day, but never after now: on the day itself it is somewhere between midnight and now. */
export function momentOn(date: string, minutes: number, now: Date): Date {
  const start = localDayStart(date).getTime();
  const wanted = start + minutes * MIN;
  if (wanted <= now.getTime()) return new Date(wanted);
  return new Date(start + Math.max(0, now.getTime() - start) * (minutes / (24 * 60)));
}

/** When someone active paid: 1 to 21 days ago, most of them lately. */
const daysAgo = (i: number) => 1 + Math.floor(20 * (((i * 7) % 20) / 20) ** 2);

export function planPasses(members: SampleMember[], now: Date): PlannedPass[] {
  const today = localDateOf(now);
  return members.flatMap((m, i): PlannedPass[] => {
    if (m.kind === 'no-plan') return [];
    const isLong = m.kind === 'active' && i % 7 === 0;
    const plan = SAMPLE_PLANS[isLong ? 1 : i % 5 === 0 ? 2 : 0];
    // Days from today to the last good day. 3 paid today, so "Today" always has a payment.
    const left = {
      active: i === 3 ? plan.duration : isLong ? 12 + ((i * 11) % 70) : plan.duration - daysAgo(i),
      ending: 1 + (i % 6),
      expired: -(3 + ((i * 5) % 38)),
      frozen: 14 + (i % 5),
      cancelled: 9,
    }[m.kind];
    // New ones among them, so there is more money each month than the one before
    const count = isLong ? 1 + (i % 2) : [2, 1, 3, 1, 5, 1][i % 6];
    const passes: PlannedPass[] = [];
    let end = addDays(today, left);
    for (let k = 0; k < count; k++) {
      const start = addDays(end, -plan.duration);
      const isLast = k === 0;
      const stopped =
        !isLast || (m.kind !== 'frozen' && m.kind !== 'cancelled')
          ? undefined
          : m.kind === 'frozen'
            ? { at: momentOn(addDays(today, -5), 15 * 60 + 10, now), reason: FROZEN, notes: i % 2 ? 'Travel' : 'Sick or injured' }
            : { at: momentOn(addDays(today, -6), 11 * 60 + 25, now), reason: 'Moved to another city', notes: 'Card given back' };
      passes.unshift({
        memberId: m.id, branchId: m.branchId, plan: plan.key, start, end,
        paidAt: momentOn(start, 7 * 60 + ((i * 97 + k * 211) % (13 * 60)), now),
        method: (i + k) % 3 === 0 ? 'gcash' : 'cash',
        isFirst: k === count - 1,
        status: stopped ? 'CANCELLED' : isLast && m.kind !== 'expired' ? 'ACTIVE' : 'EXPIRED',
        ...(stopped && { stopped }),
      });
      // Most renew on the day, some a few days late.
      end = addDays(start, (i + k) % 4 === 0 ? -2 : 0);
    }
    return passes;
  });
}

/** Sunday first: Monday and Saturday are busy, Sunday is quiet. */
const WALK_INS = [1, 5, 3, 2, 3, 4, 6];
const WALK_IN_DAYS = 95;

export interface PlannedWalkIn {
  branch: number;
  at: Date;
  isVoid: boolean;
}

export function planWalkIns(branches: number, now: Date): PlannedWalkIn[] {
  const today = localDateOf(now);
  const found: PlannedWalkIn[] = [];
  for (let back = WALK_IN_DAYS; back >= 0; back--) {
    const date = addDays(today, -back);
    const rnd = seededRandom(dayNumber(date));
    for (let branch = 0; branch < branches; branch++) {
      const usual = WALK_INS[new Date(`${date}T00:00:00Z`).getUTCDay()];
      const count = Math.max(1, Math.round((branch ? usual / 2 : usual) + rnd() * 2 - 1));
      for (let k = 0; k < count; k++) {
        // Before work, or after it. The first one is always early, so today has one from the morning on.
        const minutes = k === 0 || rnd() < 0.3 ? 6 * 60 + rnd() * 150 : 16 * 60 + 30 + rnd() * 210;
        const at = new Date(localDayStart(date).getTime() + Math.round(minutes) * MIN);
        if (at <= now) found.push({ branch, at, isVoid: k === 1 && back % 13 === 2 });
      }
    }
  }
  return found.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export interface DemoMoney {
  passes: PlannedPass[];
  walkIns: number;
}

/** Replaces the passes and payments of the sample members, and every walk-in. Members added by hand keep theirs. */
export async function resetDemoMoney(tx: Tx, place: SamplePlace, now: Date): Promise<DemoMoney> {
  const { tenantId, members, branches } = place;
  const ids = members.map((m) => m.id);
  await clearPasses(tx, tenantId, members, now);

  const plans = new Map<PlanKey, { id: string; price: number }>();
  for (const { key, ...data } of SAMPLE_PLANS) {
    const plan = await tx.gymMembershipPlan.upsert({
      where: { tenantId_name: { tenantId, name: data.name } },
      create: { tenantId, ...data, accessLevel: 'SINGLE_BRANCH' },
      update: { ...data, isActive: true, deletedAt: null, deletedBy: null, deleteReason: null, deleteNotes: null },
      select: { id: true },
    });
    plans.set(key, { id: plan.id, price: data.price });
  }

  const passes = planPasses(members, now);
  const rows = passes.map((p) => ({ ...p, id: randomUUID(), planId: plans.get(p.plan)!.id, price: plans.get(p.plan)!.price }));
  await tx.gymMemberSubscription.createMany({
    data: rows.map((p) => ({
      id: p.id, tenantId, branchId: p.branchId, memberId: p.memberId, gymMembershipPlanId: p.planId, status: p.status,
      startDate: dayAt(p.start), endDate: dayAt(p.end), price: p.price, currency: 'PHP', autoRenew: false, createdAt: p.paidAt,
      cancelledAt: p.stopped?.at, cancellationReason: p.stopped?.reason, cancellationNotes: p.stopped?.notes,
    })),
  });
  const money = (p: (typeof rows)[number]) => ({
    tenantId, customerId: p.memberId, amount: p.price, netAmount: p.price, currency: 'PHP', paymentMethod: p.method,
    transactionType: 'PAYMENT' as const, processedBy: place.desk, createdAt: p.paidAt,
    description: `${SAMPLE_PLANS.find((s) => s.key === p.plan)!.name} membership`,
  });
  const twice = rows.find((p) => p.status === 'ACTIVE' && !p.isFirst);
  await tx.customerTransaction.createMany({
    data: [
      ...rows.map((p) => ({ ...money(p), gymMemberSubscriptionId: p.id, status: 'COMPLETED' as const })),
      // Saved twice by mistake, and voided
      ...(twice ? [{ ...money(twice), createdAt: new Date(twice.paidAt.getTime() - 1000), status: 'CANCELLED' as const, notes: 'Saved twice' }] : []),
    ],
  });

  await profilesAfter(tx, members, passes, now);
  await history(tx, place, rows);
  const walkIns = await resetWalkIns(tx, branches, now);
  // Renewals sold while showing the app leave a card tap waiting
  await tx.pendingMemberAssignment.deleteMany({ where: { memberId: { in: ids } } });
  return { passes, walkIns };
}

const KEPT_FOR_DEVICES = 30;

/**
 * A device adds up every pass it was ever sent, so deleting one here would leave its days there. Old passes are
 * taken back instead (sent as voided, and hidden everywhere as "replaced") and deleted a month later. Ones sold on
 * a device stay, because their payment does too.
 */
async function clearPasses(tx: Tx, tenantId: string, members: SampleMember[], now: Date) {
  const memberId = { in: members.map((m) => m.id) };
  await tx.customerTransaction.deleteMany({ where: { tenantId, customerId: memberId } });
  const sold = await tx.memberPayment.findMany({
    where: { tenantId, memberId, subscriptionId: { not: null } },
    select: { subscriptionId: true },
  });
  const notSold = { id: { notIn: sold.flatMap((s) => s.subscriptionId ?? []) } };
  const old = new Date(now.getTime() - KEPT_FOR_DEVICES * 24 * 60 * MIN);
  await tx.gymMemberSubscription.deleteMany({
    where: { tenantId, memberId, ...notSold, cancellationReason: REPLACED, cancelledAt: { lt: old } },
  });
  // Someone without a plan may not have a hidden one either: their page would say Cancelled
  const none = { in: members.filter((m) => m.kind === 'no-plan').map((m) => m.id) };
  await tx.gymMemberSubscription.deleteMany({ where: { tenantId, memberId: none } });
  await tx.gymMemberSubscription.updateMany({
    // Most have no reason, and "not replaced" alone would skip those
    where: { tenantId, memberId, OR: [{ cancellationReason: null }, { cancellationReason: { not: REPLACED } }] },
    // The newest pass is the one that counts, so these go far back
    data: { status: 'CANCELLED', cancelledAt: now, cancellationReason: REPLACED, autoRenew: false, createdAt: new Date('2000-01-01T00:00:00Z') },
  });
}

const STATUS = { active: 'ACTIVE', ending: 'ACTIVE', frozen: 'ACTIVE', expired: 'EXPIRED', cancelled: 'CANCELLED', 'no-plan': 'ACTIVE' } as const;

/** Joined on the first pass, and got the card then. */
async function profilesAfter(tx: Tx, members: SampleMember[], passes: PlannedPass[], now: Date) {
  const cards = new Map(
    (await tx.gymMemberProfile.findMany({ where: { userId: { in: members.map((m) => m.id) } }, select: { userId: true, cardStatus: true, gender: true } })).map(
      (p) => [p.userId, p],
    ),
  );
  for (const [i, m] of members.entries()) {
    const first = passes.find((p) => p.memberId === m.id);
    const joined = dayAt(first?.start ?? localDateOf(now));
    const born = `${1980 + ((i * 7) % 26)}-${String(1 + ((i * 5) % 12)).padStart(2, '0')}-${String(1 + ((i * 11) % 28)).padStart(2, '0')}`;
    await tx.gymMemberProfile.update({
      where: { userId: m.id },
      data: {
        status: STATUS[m.kind], joinedDate: joined, dateOfBirth: dayAt(born),
        ...(cards.get(m.id)?.cardStatus === 'ACTIVE' && { cardAssignedAt: first?.paidAt ?? now }),
        fitnessLevel: ['Beginner', 'Intermediate', 'Advanced'][i % 3],
        fitnessGoals: ['Lose weight', 'Get stronger', 'Stay healthy', 'Train for a 10K run'][i % 4],
        preferredWorkoutTime: ['Before work', 'After work', 'Weekends'][i % 3],
      },
    });
  }
}

/** The History of each member says what their passes and payments say. */
async function history(tx: Tx, place: SamplePlace, passes: (PlannedPass & { price: number })[]) {
  await tx.memberAuditLog.deleteMany({ where: { memberId: { in: place.members.map((m) => m.id) } } });
  const by = { performedBy: place.desk };
  await tx.memberAuditLog.createMany({
    data: passes.flatMap((p) => {
      const at = (seconds: number) => new Date(p.paidAt.getTime() + seconds * 1000);
      const row = { ...by, memberId: p.memberId };
      return [
        ...(p.isFirst ? [{ ...row, action: 'ACCOUNT_CREATED' as const, performedAt: at(-120) }, { ...row, action: 'CARD_ASSIGNED' as const, performedAt: at(-60) }] : []),
        { ...row, action: p.isFirst ? ('SUBSCRIPTION_STARTED' as const) : ('SUBSCRIPTION_RENEWED' as const), performedAt: at(0) },
        { ...row, action: 'PAYMENT_RECEIVED' as const, performedAt: at(1), reason: `₱${p.price.toLocaleString('en-PH')}, ${p.method === 'cash' ? 'cash' : 'GCash'}` },
        ...(p.stopped
          ? [{
              ...row, action: p.stopped.reason === FROZEN ? ('SUBSCRIPTION_SUSPENDED' as const) : ('SUBSCRIPTION_CANCELLED' as const),
              performedAt: p.stopped.at, reason: p.stopped.reason === FROZEN ? p.stopped.notes : p.stopped.reason,
            }]
          : []),
      ];
    }),
  });
}

async function resetWalkIns(tx: Tx, branches: SamplePlace['branches'], now: Date): Promise<number> {
  const gymId = { in: branches.map((b) => b.id) };
  await tx.dailyEntry.deleteMany({ where: { gymId } });
  const [cards, terminals] = await Promise.all([
    tx.card.findMany({ where: { gymId, type: 'DAILY', active: true }, orderBy: { createdAt: 'asc' }, select: { uid: true, gymId: true } }),
    tx.terminal.findMany({ where: { gymId, isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true, gymId: true } }),
  ]);
  const data = planWalkIns(branches.length, now).flatMap((w) => {
    const branch = branches[w.branch];
    const card = cards.find((c) => c.gymId === branch.id);
    if (!card) return [];
    return [{
      gymId: branch.id, terminalId: terminals.find((t) => t.gymId === branch.id)?.id, cardUid: card.uid,
      occurredAt: w.at, amount: branch.dailyWalkInAmount, createdAt: w.at,
      ...(w.isVoid && { status: 'VOIDED' as const, voidedAt: new Date(Math.min(w.at.getTime() + 4 * MIN, now.getTime())), voidReason: 'Tapped twice' }),
    }];
  });
  await tx.dailyEntry.createMany({ data });
  return data.length;
}
