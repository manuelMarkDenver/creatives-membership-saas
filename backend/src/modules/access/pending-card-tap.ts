import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** How long the website waits for a tap after Give, Replace or Take back a card (gym-members.service). */
const WAIT_MS = 10 * 60 * 1000;

export type PendingCardResult = {
  type: 'CARD_ASSIGNED' | 'CARD_REPLACED' | 'CARD_RECLAIMED' | 'ACCESS_DENY_RECLAIM_MISMATCH';
  memberId: string;
  meta: Record<string, string>;
};

/**
 * The website can wait for a card tap at a branch (PendingMemberAssignment). Tablets send taps later,
 * through sync, so the time of the tap counts, not the time it arrives. Returns what the tap did, or
 * null when it is just a normal tap. Never throws for a card that doesn't fit: that would refuse the tap.
 */
export async function finishPendingCard(
  tx: Tx,
  tenantId: string,
  branchId: string,
  cardUid: string,
  tappedAt: Date,
): Promise<PendingCardResult | null> {
  const pending = await tx.pendingMemberAssignment.findUnique({ where: { gymId: branchId } });
  if (!pending) return null;
  // Starting again reuses the row, so createdAt can be old: count back from the end instead.
  const end = pending.expiresAt.getTime();
  if (tappedAt.getTime() < end - WAIT_MS || tappedAt.getTime() > end) return null;

  const { memberId } = pending;
  const profile = await tx.gymMemberProfile.findFirst({
    // People often hand in their card after they were deleted
    where: { userId: memberId, tenantId, ...(pending.purpose === 'RECLAIM' ? {} : { deletedAt: null }) },
    select: { id: true },
  });
  if (!profile) return null;

  const card = await tx.card.findUnique({ where: { uid: cardUid } });
  // Only one tap can finish a wait, even when two tablets send at the same moment.
  const claimWait = async () =>
    (await tx.pendingMemberAssignment.deleteMany({
      where: { gymId: branchId, memberId, expiresAt: pending.expiresAt },
    })).count === 1;

  if (pending.purpose === 'RECLAIM') {
    if (card?.memberId !== memberId || card.type !== 'MONTHLY') return null;
    if (cardUid !== pending.expectedCardUid) {
      return {
        type: 'ACCESS_DENY_RECLAIM_MISMATCH',
        memberId,
        meta: { expectedUid: pending.expectedCardUid ?? '', tappedUid: cardUid },
      };
    }
    const inventory = await tx.inventoryCard.findUnique({ where: { uid: cardUid } });
    // A card that was turned off is free again too: it is here, and someone asked for it back.
    if (!inventory || !(await claimWait())) return null;
    await tx.inventoryCard.update({ where: { uid: cardUid }, data: { status: 'AVAILABLE' } });
    await tx.card.delete({ where: { uid: cardUid } });
    await tx.gymMemberProfile.update({
      where: { id: profile.id },
      data: { cardStatus: 'NO_CARD', cardUid: null, cardAssignedAt: null },
    });
    return { type: 'CARD_RECLAIMED', memberId, meta: { reclaimedUid: cardUid } };
  }

  // Walk-in, super admin and working cards are never given away.
  if (card && (card.active || card.type !== 'MONTHLY')) return null;
  const oldCardUid = pending.purpose === 'REPLACE' ? pending.oldCardUid : null;
  // Someone gave them a card on the tablet meanwhile: don't hand out a second one.
  const other = await tx.card.findFirst({
    where: { memberId, type: 'MONTHLY', active: true, ...(oldCardUid ? { uid: { not: oldCardUid } } : {}) },
    select: { uid: true },
  });
  if (other) return null;

  const taken = await tx.inventoryCard.updateMany({
    where: { uid: cardUid, allocatedGymId: branchId, status: 'AVAILABLE' },
    data: { status: 'ASSIGNED' },
  });
  if (taken.count !== 1) return null;
  if (!(await claimWait())) {
    await tx.inventoryCard.update({ where: { uid: cardUid }, data: { status: 'AVAILABLE' } });
    return null;
  }

  if (oldCardUid) {
    const old = await tx.card.updateMany({ where: { uid: oldCardUid, memberId }, data: { active: false } });
    if (old.count) await tx.inventoryCard.updateMany({ where: { uid: oldCardUid }, data: { status: 'DISABLED' } });
  }
  const data = { gymId: branchId, memberId, type: 'MONTHLY' as const, active: true, isReclaimPending: false };
  await tx.card.upsert({ where: { uid: cardUid }, create: { uid: cardUid, ...data }, update: data });
  await tx.gymMemberProfile.update({
    where: { id: profile.id },
    data: { cardStatus: 'ACTIVE', cardUid, cardAssignedAt: tappedAt },
  });
  return oldCardUid
    ? { type: 'CARD_REPLACED', memberId, meta: { oldCardUid, newCardUid: cardUid } }
    : { type: 'CARD_ASSIGNED', memberId, meta: {} };
}
