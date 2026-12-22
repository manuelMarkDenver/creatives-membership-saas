import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { TerminalsService } from './terminals.service';
import { EventsService } from './events.service';
import { CardAssignmentService } from './card-assignment.service';
import { TapCooldownService } from './tap-cooldown.service';
import { DailyRepository } from '../daily/repositories/daily.repository';
import { currentPass } from '../gym/passes/pass-sales';
import { endOfPassDate, isPassCurrent } from '../gym/passes/pass-dates';
import { localDateOf, localDayStart } from './hours-report';
import { ignoresExpiry } from '../place-types/place-types';
import { isPlaceStopped } from '../billing/place-stop';

/** A walk-in card tapped again this soon after paying is a double tap, not the way out. */
const WALK_OUT_AFTER_MS = 60_000;
const manilaDayStart = () => localDayStart(localDateOf(new Date()));

@Injectable()
export class AccessService {
  constructor(
    private prisma: PrismaService,
    private terminalsService: TerminalsService,
    private eventsService: EventsService,
    private cardAssignmentService: CardAssignmentService,
    private tapCooldownService: TapCooldownService,
    private dailyRepository: DailyRepository,
  ) {}

  async checkAccess(terminalId: string, encodedCardUid: string) {
    // Try to decode if base64, otherwise use as is
    let cardUid: string;

    try {
      const decodedAttempt = Buffer.from(encodedCardUid, 'base64').toString(
        'utf-8',
      );

      // Check if it looks valid (not gibberish and reasonable length)
      if (
        decodedAttempt.length > 0 &&
        decodedAttempt.length < 50 &&
        !decodedAttempt.includes('\ufffd') &&
        /^\d+$/.test(decodedAttempt) // Should be numeric
      ) {
        cardUid = decodedAttempt;
      } else {
        // Not valid base64 result, use as plain
        cardUid = encodedCardUid;
      }
    } catch (error) {
      // Not base64, use as plain
      cardUid = encodedCardUid;
    }

    // Terminal already validated by guard
    const terminal = await this.prisma.terminal.findUnique({
      where: { id: terminalId },
      include: { gym: true },
    });
    if (!terminal) throw new Error('Terminal not found');
    const gymId = terminal.gymId;

    // 0) Cooldown -> IGNORED_DUPLICATE_TAP
    const cooldownCheck = await this.tapCooldownService.isDuplicateAndRecordTap(
      {
        terminalId,
        cardUid,
      },
    );

    if (cooldownCheck.isDuplicate) {
      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'IGNORED_DUPLICATE_TAP',
        cardUid,
        meta: {
          cooldownMs: cooldownCheck.cooldownMs,
          deltaMs: cooldownCheck.deltaMs,
        },
      });

      return { result: 'IGNORED_DUPLICATE_TAP' };
    }

    // The place's plan ended: nothing works here, waiting card jobs included, except admin cards.
    // Same result as the tablet app gives by itself, so both are stored as ACCESS_DENY_STOPPED.
    const tenantId = terminal.tenantId ?? terminal.gym.tenantId;
    if (await isPlaceStopped(this.prisma, tenantId)) {
      const card = await this.prisma.card.findUnique({
        where: { uid: cardUid },
        select: { type: true, memberId: true },
      });
      if (card?.type !== 'SUPER_ADMIN') {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_STOPPED',
          cardUid,
          memberId: card?.memberId || undefined,
        });
        return {
          result: 'DENY_STOPPED',
          message: "This place's plan has ended",
        };
      }
    }

    // If there's an active RECLAIM pending assignment, handle it first.
    // This must run before the operational-card checks so a disabled/expired operational card
    // does not block the reclaim flow.
    const reclaimPending = await this.prisma.pendingMemberAssignment.findUnique(
      {
        where: { gymId },
        include: { member: true },
      },
    );

    // Check if this card belongs to the member with pending reclaim
    // Only process reclaim logic if it's the same member
    if (reclaimPending?.purpose === 'RECLAIM') {
      // First, find which member this card belongs to (if any)
      const operationalCard = await this.prisma.card.findUnique({
        where: { uid: cardUid },
        include: { member: true },
      });

      // Check if this is a PENDING reclaim card for the reclaim member
      const isReclaimCard =
        operationalCard &&
        operationalCard.memberId === reclaimPending.memberId &&
        operationalCard.isReclaimPending === true;

      if (!isReclaimCard) {
        // This is NOT a reclaim card - skip reclaim logic
        // and proceed with normal access check
      } else {
        // Check if expired
        if (new Date() > reclaimPending.expiresAt) {
          await this.prisma.pendingMemberAssignment.delete({
            where: { gymId },
          });
          await this.eventsService.logEvent({
            gymId,
            terminalId,
            type: 'PENDING_ASSIGNMENT_EXPIRED',
            cardUid,
            memberId: reclaimPending.memberId,
            meta: { purpose: 'RECLAIM' },
          });
          return { result: 'DENY_UNKNOWN' };
        }

        // Check inventory first
        const inventoryCard = await this.prisma.inventoryCard.findUnique({
          where: { uid: cardUid },
          include: { gym: true },
        });

        // If card is not in inventory at all, it's unknown (not a reclaim mismatch)
        if (!inventoryCard) {
          await this.eventsService.logEvent({
            gymId,
            terminalId,
            type: 'ACCESS_DENY_UNKNOWN',
            cardUid,
          });
          return { result: 'DENY_UNKNOWN' };
        }

        // Check for disabled status
        if (inventoryCard.status === 'DISABLED') {
          await this.eventsService.logEvent({
            gymId,
            terminalId,
            type: 'ACCESS_DENY_DISABLED',
            cardUid,
            memberId: reclaimPending.memberId,
          });
          return { result: 'DENY_DISABLED', memberName: 'Unknown Member' };
        }

        // Only check for reclaim mismatch if card is in inventory
        // (not unknown and not disabled)
        if (cardUid !== reclaimPending.expectedCardUid) {
          await this.eventsService.logEvent({
            gymId,
            terminalId,
            type: 'ACCESS_DENY_RECLAIM_MISMATCH',
            cardUid,
            memberId: reclaimPending.memberId,
            meta: {
              expectedUid: reclaimPending.expectedCardUid,
              tappedUid: cardUid,
            },
          });

          return {
            result: 'DENY_RECLAIM_MISMATCH',
            memberName: reclaimPending.member
              ? `${reclaimPending.member.firstName} ${reclaimPending.member.lastName}`
              : 'Unknown Member',
            message:
              'Wrong card for reclaim. Tap the returned card assigned to this member.',
          };
        }

        // UID matches, now check inventory
        if (!inventoryCard) {
          await this.eventsService.logEvent({
            gymId,
            terminalId,
            type: 'ACCESS_DENY_UNKNOWN',
            cardUid,
            memberId: reclaimPending.memberId,
          });
          return { result: 'DENY_UNKNOWN' };
        }

        // Reclaim: set inventory to AVAILABLE, delete pending, delete operational card row
        await this.prisma.$transaction(async (tx) => {
          await tx.pendingMemberAssignment.delete({ where: { gymId } });
          await tx.inventoryCard.updateMany({
            where: { uid: cardUid },
            data: { status: 'AVAILABLE' },
          });
          await tx.card.deleteMany({ where: { uid: cardUid } });

          await tx.gymMemberProfile.update({
            where: { userId: reclaimPending.memberId },
            data: {
              cardStatus: 'NO_CARD',
              cardUid: null,
              cardAssignedAt: null,
            },
          });
        });

        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'CARD_RECLAIMED',
          cardUid,
          memberId: reclaimPending.memberId,
          meta: {
            reclaimedUid: cardUid,
            memberId: reclaimPending.memberId,
            inventoryStatus: 'AVAILABLE',
          },
        });

        return {
          result: 'RECLAIMED',
          memberName: reclaimPending.member
            ? `${reclaimPending.member.firstName} ${reclaimPending.member.lastName}`
            : 'Unknown Member',
        };
      } // End of reclaim logic for same member
    } // End of if (reclaimPending?.purpose === 'RECLAIM')

    // Check if card is operational
    const operationalCard = await this.prisma.card.findUnique({
      where: { uid: cardUid },
      include: { member: true, gym: true },
    });

    // Handle SUPER_ADMIN cards - allow access regardless of gym
    if (operationalCard && operationalCard.type === 'SUPER_ADMIN') {
      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'SUPER_ADMIN_ACCESS',
        cardUid,
        memberId: operationalCard.memberId || undefined,
        meta: {
          cardGymId: operationalCard.gymId,
          terminalGymId: gymId,
          cardType: 'SUPER_ADMIN',
        },
      });
      
      // Return special result for SUPER_ADMIN
      return {
        result: 'SUPER_ADMIN',
        message: 'Super Admin Access Granted',
        memberName: operationalCard.member 
          ? `${operationalCard.member.firstName} ${operationalCard.member.lastName}`
          : 'Super Admin',
      };
    }

    // Check for gym/branch mismatches and deny access
    if (operationalCard && operationalCard.gymId !== gymId) {
      // Get member's home branch from profile
      const memberProfile = operationalCard.memberId
        ? await this.prisma.gymMemberProfile.findUnique({
            where: { userId: operationalCard.memberId },
            select: { primaryBranchId: true },
          })
        : null;

      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'ACCESS_DENY_WRONG_GYM',
        cardUid,
        memberId: operationalCard.memberId || undefined,
        meta: {
          cardGymId: operationalCard.gymId,
          terminalGymId: gymId,
          memberHomeBranchId: memberProfile?.primaryBranchId,
          mismatchType: 'gym',
        },
      });
      const memberName = operationalCard.member
        ? `${operationalCard.member.firstName || 'Unknown'} ${operationalCard.member.lastName || 'User'}`
        : 'Unknown Member';
      return {
        result: 'DENY_UNKNOWN',
        memberName,
      };
    }

    // Log tenant mismatches for operational cards (same tenant, different gym)
    if (operationalCard) {
      const cardTenantId = operationalCard.gym?.tenantId;
      const terminalTenantId = terminal.gym?.tenantId;

      if (
        cardTenantId &&
        terminalTenantId &&
        cardTenantId !== terminalTenantId
      ) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'TENANT_MISMATCH',
          cardUid,
          memberId: operationalCard.memberId || undefined,
          meta: {
            cardTenantId,
            terminalTenantId,
            cardGymId: operationalCard.gymId,
            terminalGymId: gymId,
            mismatchType: 'tenant',
          },
        });
      } else if (operationalCard.gymId !== gymId) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'BRANCH_MISMATCH',
          cardUid,
          memberId: operationalCard.memberId || undefined,
          meta: {
            cardGymId: operationalCard.gymId,
            terminalGymId: gymId,
            cardTenantId,
            terminalTenantId,
            mismatchType: 'branch',
          },
        });
      }
    }

    // Handle DAILY cards
    if (
      operationalCard &&
      operationalCard.gymId === gymId &&
      operationalCard.type === 'DAILY'
    ) {
      // Check inventory card for gym scope and disabled status
      const inventoryCard = await this.prisma.inventoryCard.findUnique({
        where: { uid: cardUid },
        include: { gym: true },
      });

      // Check inventory gym scope
      if (inventoryCard && inventoryCard.allocatedGymId !== gymId) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_WRONG_GYM',
          cardUid,
          meta: {
            inventoryGymId: inventoryCard.allocatedGymId,
            terminalGymId: gymId,
            mismatchType: 'inventory_gym',
          },
        });
        return { result: 'DENY_UNKNOWN' };
      }

      // Check inventory disabled status (overrides operational state)
      if (inventoryCard && inventoryCard.status === 'DISABLED') {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_DISABLED',
          cardUid,
        });
        return { result: 'DENY_DISABLED' };
      }

      // Check operational card active status
      if (!operationalCard.active) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_DISABLED',
          cardUid,
        });
        return { result: 'DENY_DISABLED' };
      }

      // Paid in today and not out yet: this tap is the way out, free.
      const paidIn = await this.prisma.dailyEntry.findFirst({
        where: {
          gymId,
          cardUid,
          status: 'RECORDED',
          occurredAt: { gte: manilaDayStart() },
        },
        orderBy: { occurredAt: 'desc' },
        select: { occurredAt: true },
      });
      const wentOut =
        paidIn &&
        (await this.prisma.event.findFirst({
          where: {
            gymId,
            cardUid,
            type: 'DAILY_WALK_OUT',
            createdAt: { gte: paidIn.occurredAt },
          },
          select: { id: true },
        }));
      if (paidIn && !wentOut) {
        if (Date.now() - paidIn.occurredAt.getTime() < WALK_OUT_AFTER_MS) {
          return { result: 'IGNORED_DUPLICATE_TAP' };
        }
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'DAILY_WALK_OUT',
          cardUid,
        });
        return { result: 'DAILY_OK', walkOut: true };
      }

      // Get daily walk-in amount from branch
      const branch = await this.prisma.branch.findUnique({
        where: { id: gymId },
        select: { dailyWalkInAmount: true },
      });

      const amount = branch?.dailyWalkInAmount ?? 100;

      // Create DailyEntry
      await this.dailyRepository.create({
        gym: { connect: { id: gymId } },
        ...(terminalId && { terminal: { connect: { id: terminalId } } }),
        cardUid,
        amount,
        status: 'RECORDED',
        occurredAt: new Date(),
      });

      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'DAILY_ENTRY_RECORDED',
        cardUid,
        meta: { amount },
      });

      return { result: 'DAILY_OK' };
    }

    // Handle MONTHLY cards
    if (
      operationalCard &&
      operationalCard.gymId === gymId &&
      operationalCard.active &&
      operationalCard.member
    ) {
      // Deleted or suspended people stay out, as on the tablets.
      const profile = await this.prisma.gymMemberProfile.findUnique({
        where: { userId: operationalCard.memberId! },
        select: { deletedAt: true, status: true, isStaff: true },
      });
      if (
        operationalCard.member.deletedAt ||
        profile?.deletedAt ||
        profile?.status === 'SUSPENDED'
      ) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_DISABLED',
          cardUid,
          memberId: operationalCard.memberId!,
        });
        return {
          result: 'DENY_DISABLED',
          memberName: `${operationalCard.member.firstName} ${operationalCard.member.lastName}`,
        };
      }

      // The pass that is good now, else the last one they had (for its end date).
      const subscription =
        (operationalCard.gym?.tenantId
          ? await currentPass(
              this.prisma,
              operationalCard.gym.tenantId,
              operationalCard.memberId!,
            )
          : null) ??
        (await this.prisma.gymMemberSubscription.findFirst({
          where: { memberId: operationalCard.memberId! },
          orderBy: { endDate: 'desc' },
        }));

      // Places with no money (office, home...) and staff: they never expire, so no pass is needed.
      const tenantId = operationalCard.gym?.tenantId;
      const tenant = tenantId
        ? await this.prisma.tenant.findUnique({
            where: { id: tenantId },
            select: { placeType: true, featureOverrides: true },
          })
        : null;
      const noExpiry =
        !!profile?.isStaff ||
        (!!tenant && ignoresExpiry(tenant.placeType, tenant.featureOverrides));

      if (
        noExpiry ||
        (subscription &&
          subscription.status === 'ACTIVE' &&
          isPassCurrent(subscription.endDate))
      ) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_ALLOW',
          cardUid,
          memberId: operationalCard.memberId!,
        });
        return {
          result: 'ALLOW',
          memberName: `${operationalCard.member.firstName} ${operationalCard.member.lastName}`,
          expiresAt: noExpiry ? undefined : subscription
                ? endOfPassDate(subscription.endDate).toISOString()
                : undefined,
        };
      } else {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_EXPIRED',
          cardUid,
          memberId: operationalCard.memberId!,
        });
        return {
          result: 'DENY_EXPIRED',
          memberName: `${operationalCard.member.firstName} ${operationalCard.member.lastName}`,
          expiresAt: subscription
            ? endOfPassDate(subscription.endDate).toISOString()
            : undefined,
          message: 'Membership expired',
        };
      }
    } else if (
      operationalCard &&
      operationalCard.gymId === gymId &&
      !operationalCard.active
    ) {
      // Card exists but is disabled
      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'ACCESS_DENY_DISABLED',
        cardUid,
        memberId: operationalCard.memberId!,
      });
      const memberName = operationalCard.member
        ? `${operationalCard.member.firstName || 'Unknown'} ${operationalCard.member.lastName || 'User'}`
        : 'Unknown Member';
      return {
        result: 'DENY_DISABLED',
        memberName,
        message: 'Card disabled',
      };
    }

    // Not operational - check pending assignment
    const pending = reclaimPending
      ? reclaimPending
      : await this.prisma.pendingMemberAssignment.findUnique({
          where: { gymId },
          include: { member: true },
        });

    if (!pending) {
      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'ACCESS_DENY_UNKNOWN',
        cardUid,
      });
      return { result: 'DENY_UNKNOWN' };
    }

    // Handle RECLAIM purpose
    if (pending.purpose === 'RECLAIM') {
      // For reclaim, only process if this is the member's returned card
      // Check if this is a PENDING reclaim card for the reclaim member
      const operationalCard = await this.prisma.card.findUnique({
        where: { uid: cardUid },
        include: { member: true },
      });

      // Check if this is a PENDING reclaim card for the reclaim member
      const isReclaimCard =
        operationalCard &&
        operationalCard.memberId === pending.memberId &&
        operationalCard.isReclaimPending === true;

      // If this is NOT a reclaim card, skip reclaim logic
      if (!isReclaimCard) {
        return { result: 'DENY_UNKNOWN' }; // Let normal access check handle it
      }
      // Check if expired
      if (new Date() > pending.expiresAt) {
        await this.prisma.pendingMemberAssignment.delete({ where: { gymId } });
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'PENDING_ASSIGNMENT_EXPIRED',
          cardUid,
          memberId: pending.memberId,
          meta: { purpose: 'RECLAIM' },
        });
        return { result: 'DENY_UNKNOWN' };
      }

      // Check inventory first
      const inventoryCard = await this.prisma.inventoryCard.findUnique({
        where: { uid: cardUid },
        include: { gym: true },
      });

      // If card is not in inventory at all, it's unknown (not a reclaim mismatch)
      if (!inventoryCard) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_UNKNOWN',
          cardUid,
        });
        return { result: 'DENY_UNKNOWN' };
      }

      // Check for disabled status
      if (inventoryCard.status === 'DISABLED') {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_DISABLED',
          cardUid,
          memberId: pending.memberId,
        });
        return { result: 'DENY_DISABLED', memberName: 'Unknown Member' };
      }

      // Only check for reclaim mismatch if card is in inventory
      // (not unknown and not disabled)
      if (cardUid !== pending.expectedCardUid) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_RECLAIM_MISMATCH',
          cardUid,
          memberId: pending.memberId,
          meta: { expectedUid: pending.expectedCardUid, tappedUid: cardUid },
        });

        return {
          result: 'DENY_RECLAIM_MISMATCH',
          memberName: pending.member
            ? `${pending.member.firstName} ${pending.member.lastName}`
            : 'Unknown Member',
          message:
            'Wrong card for reclaim. Tap the returned card assigned to this member.',
        };
      }

      // UID matches, now check inventory
      if (!inventoryCard) {
        await this.eventsService.logEvent({
          gymId,
          terminalId,
          type: 'ACCESS_DENY_UNKNOWN',
          cardUid,
          memberId: pending.memberId,
        });
        return { result: 'DENY_UNKNOWN' };
      }

      // Reclaim: set inventory to AVAILABLE, delete pending, log
      await this.prisma.$transaction(async (tx) => {
        await tx.pendingMemberAssignment.delete({ where: { gymId } });
        await tx.inventoryCard.updateMany({
          where: { uid: cardUid },
          data: { status: 'AVAILABLE' },
        });
        await tx.card.deleteMany({ where: { uid: cardUid } });
      });

      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'CARD_RECLAIMED',
        cardUid,
        memberId: pending.memberId,
        meta: {
          reclaimedUid: cardUid,
          memberId: pending.memberId,
          inventoryStatus: 'AVAILABLE',
        },
      });

      return {
        result: 'RECLAIMED',
        memberName: `${pending.member.firstName} ${pending.member.lastName}`,
      };
    }

    // Check if expired (for ONBOARD/REPLACE)
    if (new Date() > pending.expiresAt) {
      await this.prisma.pendingMemberAssignment.delete({ where: { gymId } });
      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'PENDING_ASSIGNMENT_EXPIRED',
        cardUid,
        memberId: pending.memberId,
      });
      return { result: 'DENY_UNKNOWN' };
    }

    // Check inventory
    const available =
      await this.cardAssignmentService.checkInventoryAvailability(
        gymId,
        cardUid,
      );
    if (!available) {
      // Log inventory mismatch
      const inventoryCard = await this.prisma.inventoryCard.findUnique({
        where: { uid: cardUid },
        include: { gym: true },
      });

      await this.eventsService.logEvent({
        gymId,
        terminalId,
        type: 'INVENTORY_MISMATCH',
        cardUid,
        memberId: pending.memberId,
        meta: {
          inventoryStatus: inventoryCard?.status,
          allocatedGymId: inventoryCard?.allocatedGymId,
          terminalGymId: gymId,
          allocatedTenantId: inventoryCard?.gym?.tenantId,
          terminalTenantId: terminal.gym?.tenantId,
          mismatchType: 'inventory',
        },
      });

      return { result: 'DENY_UNKNOWN' };
    }

    // Assign card
    const assignmentResult = await this.cardAssignmentService.assignCard(
      gymId,
      pending.memberId,
      cardUid,
      pending.purpose,
      pending.oldCardUid,
    );

    // Get subscription for expiry
    const subscription = await this.prisma.gymMemberSubscription.findFirst({
      where: {
        memberId: pending.memberId,
        status: 'ACTIVE',
      },
      orderBy: { endDate: 'desc' },
    });

    // Log event based on purpose
    const eventType =
      pending.purpose === 'REPLACE' ? 'CARD_REPLACED' : 'CARD_ASSIGNED';
    await this.eventsService.logEvent({
      gymId,
      terminalId,
      type: eventType,
      cardUid,
      memberId: pending.memberId,
      meta:
        pending.purpose === 'REPLACE'
          ? { oldCardUid: assignmentResult.oldCardUid, newCardUid: cardUid }
          : undefined,
    });

    return {
      result: 'ASSIGNED',
      memberName: `${pending.member.firstName} ${pending.member.lastName}`,
      expiresAt: subscription
            ? endOfPassDate(subscription.endDate).toISOString()
            : undefined,
    };
  }
}
