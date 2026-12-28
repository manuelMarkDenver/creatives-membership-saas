import { localDateOf } from '../../access/hours-report';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  InternalServerErrorException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { NotificationsService } from '../../../core/notifications/notifications.service';
import { EmailService } from '../../../core/email/email.service';
import { EventsService } from '../../access/events.service';
import { BillingService } from '../../billing/billing.service';
import { holdCodes, nextCode, startDateOf, typedCode } from '../../access/employee-codes';
import { worksShifts } from '../../access/shift-days';
import { resolvePlaceConfig } from '../../place-types/place-types';
import {
  NOTHING_TO_REOPEN,
  bookkeepingPlan,
  cancelPasses,
  lockMember,
  planForDays,
  planOnSale,
  reopenCancelledPass,
  sellPass,
} from '../passes/pass-sales';
import { FROZEN, NOT_HIDDEN } from '../passes/pass-changes';
import { addDays, daysLeft, isPassCurrent, passDate } from '../passes/pass-dates';
import {
  memberStandings,
  soonestFirst,
  type MemberStanding,
} from '../passes/member-standing';
import {
  assertSameTenant,
  TenantCaller,
} from '../../../core/guard/tenant-scope';
import { countryOf, phoneToSave } from '../../../common/utils/ph-phone';

@Injectable()
export class GymMembersService {
  private readonly logger = new Logger(GymMembersService.name);

  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private emailService: EmailService,
    private eventsService: EventsService,
    private billingService: BillingService,
  ) {}

  async importGymMembersForSuperAdmin(params: {
    tenantId: string;
    branchId: string;
    members: Array<{
      externalMemberId: string;
      firstName: string;
      lastName: string;
      email?: string;
      phoneNumber?: string;
    }>;
    performedBy: string;
  }) {
    const tenantId = params.tenantId;
    const branchId = params.branchId;

    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId, isActive: true },
      select: { id: true, tenantId: true, name: true },
    });

    if (!branch) {
      throw new BadRequestException(
        'Invalid branchId for tenantId (not found, inactive, or mismatched tenant)',
      );
    }

    const country = await countryOf(this.prisma, tenantId);
    const results: Array<{
      externalMemberId: string;
      status: 'CREATED' | 'UPDATED' | 'FAILED';
      memberId?: string;
      error?: string;
    }> = [];

    for (const row of params.members) {
      const externalMemberId = row?.externalMemberId?.trim();
      const firstName = row?.firstName?.trim();
      const lastName = row?.lastName?.trim();

      if (!externalMemberId) {
        results.push({
          externalMemberId: row?.externalMemberId || '',
          status: 'FAILED',
          error: 'externalMemberId is required',
        });
        continue;
      }

      if (!firstName || !lastName) {
        results.push({
          externalMemberId,
          status: 'FAILED',
          error: 'firstName and lastName are required',
        });
        continue;
      }

      const email = row?.email?.trim().toLowerCase() || null;
      try {
        const outcome = await this.prisma.$transaction(async (tx) => {
          await holdCodes(tx, tenantId);
          const existingProfile = await tx.gymMemberProfile.findUnique({
            where: {
              tenantId_externalMemberId: {
                tenantId,
                externalMemberId,
              },
            },
            select: {
              userId: true,
              primaryBranchId: true,
              user: { select: { phoneNumber: true } },
            },
          });
          // A wrong one stops only its own row
          const phoneNumber =
            phoneToSave(
              row?.phoneNumber,
              existingProfile?.user.phoneNumber,
              country,
            ) ?? null;

          if (!existingProfile) {
            await this.billingService.assertCanAddPerson(tenantId);
            const user = await tx.user.create({
              data: {
                tenantId,
                role: 'CLIENT',
                firstName,
                lastName,
                email,
                phoneNumber,
              },
              select: { id: true },
            });

            await tx.gymMemberProfile.create({
              data: {
                userId: user.id,
                tenantId,
                externalMemberId,
                role: 'GYM_MEMBER',
                status: 'ACTIVE',
                primaryBranchId: branchId,
                accessLevel: 'SINGLE_BRANCH',
                cardStatus: 'NO_CARD',
                joinedDate: new Date(),
              },
            });

            await tx.gymUserBranch.upsert({
              where: { userId_branchId: { userId: user.id, branchId } },
              update: { tenantId, accessLevel: 'READ_ONLY', isPrimary: true },
              create: {
                userId: user.id,
                branchId,
                tenantId,
                accessLevel: 'READ_ONLY',
                isPrimary: true,
              },
            });

            await tx.event.create({
              data: {
                gymId: branchId,
                type: 'MEMBER_IMPORTED',
                memberId: user.id,
                actorUserId: params.performedBy,
                meta: { externalMemberId },
              },
            });

            return { status: 'CREATED' as const, memberId: user.id };
          }

          await tx.user.update({
            where: { id: existingProfile.userId },
            data: {
              firstName,
              lastName,
              ...(email ? { email } : {}),
              ...(phoneNumber ? { phoneNumber } : {}),
            },
          });

          await tx.gymMemberProfile.update({
            where: { userId: existingProfile.userId },
            data: {
              primaryBranchId: branchId,
            },
          });

          await tx.gymUserBranch.upsert({
            where: {
              userId_branchId: { userId: existingProfile.userId, branchId },
            },
            update: { tenantId, accessLevel: 'READ_ONLY', isPrimary: true },
            create: {
              userId: existingProfile.userId,
              branchId,
              tenantId,
              accessLevel: 'READ_ONLY',
              isPrimary: true,
            },
          });

          await tx.event.create({
            data: {
              gymId: branchId,
              type: 'MEMBER_IMPORTED',
              memberId: existingProfile.userId,
              actorUserId: params.performedBy,
              meta: { externalMemberId },
            },
          });

          return { status: 'UPDATED' as const, memberId: existingProfile.userId };
        });

        results.push({
          externalMemberId,
          status: outcome.status,
          memberId: outcome.memberId,
        });
      } catch (error) {
        const message = (error as Error)?.message || 'Unknown error';
        results.push({ externalMemberId, status: 'FAILED', error: message });
      }
    }

    const summary = results.reduce(
      (acc, r) => {
        acc.total += 1;
        if (r.status === 'CREATED') acc.created += 1;
        if (r.status === 'UPDATED') acc.updated += 1;
        if (r.status === 'FAILED') acc.failed += 1;
        return acc;
      },
      { total: 0, created: 0, updated: 0, failed: 0 },
    );

    return {
      tenantId,
      branchId,
      summary,
      results,
    };
  }

  // ========================================
  // Gym Member Creation - Creates User + GymMemberProfile automatically
  // ========================================

  async createGymMember(
    data: any,
    tenantId: string,
    performedBy: string | null = null,
  ) {
    try {
      // Validate required fields - support both name field (v1) and firstName/lastName (legacy)
      const name = data.name?.trim();
      const firstName = data.firstName?.trim();
      const lastName = data.lastName?.trim();

      if (!name && (!firstName || !lastName)) {
        throw new BadRequestException(
          'Name is required (use either "name" field or "firstName" and "lastName" fields)',
        );
      }

      // Determine target branch: use provided branchId or find first active branch
      let branch;
      if (data.branchId) {
        // Validate provided branch exists, belongs to tenant, and is active
        branch = await this.prisma.branch.findFirst({
          where: {
            id: data.branchId,
            tenantId: tenantId,
            isActive: true,
          },
        });

        if (!branch) {
          throw new BadRequestException(
            'Invalid branch selected. Branch not found, inactive, or does not belong to this tenant.',
          );
        }
      } else {
        // Fallback: Get the first active branch for this tenant
        branch = await this.prisma.branch.findFirst({
          where: {
            tenantId: tenantId,
            isActive: true,
          },
        });

        if (!branch) {
          throw new BadRequestException(
            'No active branch found for this tenant. Please create a branch first.',
          );
        }
      }

      // Staff are free, so a full place can still add them.
      if (data.isStaff !== true) {
        await this.billingService.assertCanAddPerson(tenantId);
      }

      // Places where nobody pays (home, office) have no passes, so no days or payment either.
      const place = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { placeType: true, featureOverrides: true, country: true },
      });
      const phoneNumber = phoneToSave(data.phoneNumber, null, place?.country);
      const emergencyContactPhone = phoneToSave(
        data.emergencyContactPhone,
        null,
        place?.country,
      );
      const config = resolvePlaceConfig(
        place?.placeType,
        place?.featureOverrides,
      );
      const isStaff = data.isStaff === true;
      if (isStaff && !config.features.staffHours) {
        throw new BadRequestException('Staff hours are off for this place');
      }
      const sellsPasses = config.memberBilling === 'PASSES' && !isStaff;
      const worksHere = worksShifts(place?.placeType, isStaff);
      const startDate = worksHere
        ? startDateOf(data.joinedDate || undefined)
        : new Date();

      // Create user, gym member profile, branch assignment, and subscription in a transaction
      const result = await this.prisma.$transaction(async (tx) => {
        // 1. Create the user - handle both name field (v1) and firstName/lastName (legacy)
        let userFirstName = '';
        let userLastName = '';

        if (name) {
          // Split name into first and last names
          const nameParts = name.split(' ');
          userFirstName = nameParts[0] || '';
          userLastName = nameParts.slice(1).join(' ') || '';
        } else {
          userFirstName = firstName || '';
          userLastName = lastName || '';
        }

        const user = await tx.user.create({
          data: {
            firstName: userFirstName,
            lastName: userLastName,
            email: data.email?.trim().toLowerCase() || null,
            phoneNumber,
            role: 'CLIENT', // Platform-level role for gym members
            tenantId: tenantId,
          },
        });

        // 2. Create the gym member profile
        const employeeCode = !worksHere
          ? null
          : data.externalMemberId?.trim?.()
            ? await typedCode(tx, tenantId, data.externalMemberId)
            : await nextCode(tx, tenantId);
        const gymProfile = await tx.gymMemberProfile.create({
          data: {
            userId: user.id,
            tenantId: tenantId,
            role: 'GYM_MEMBER',
            isStaff,
            externalMemberId: employeeCode,
            status: 'ACTIVE',
            primaryBranchId: branch.id, // Set the primary branch
            accessLevel: 'SINGLE_BRANCH', // Cross-branch is opt-in (tenant add-on + per-member setting)
            cardStatus: 'PENDING_CARD', // Set card status for access control
            emergencyContactName: data.emergencyContactName,
            emergencyContactPhone,
            emergencyContactRelation: data.emergencyContactRelation,
            dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
            joinedDate: startDate,
          },
        });

        // 3. Create branch assignment for the gym member
        await tx.gymUserBranch.create({
          data: {
            userId: user.id,
            branchId: branch.id,
            tenantId: tenantId,
            accessLevel: 'READ_ONLY', // Standard gym member access
          },
        });

        if (!sellsPasses) {
          return {
            userId: user.id,
            subscription: null,
            branch: { id: branch.id, name: branch.name },
          };
        }

        // 4. Create subscription - days-based instead of plan-based (required for v1)
        const days = data.days;
        const paymentAmount = data.paymentAmount;

        // Validate required fields for subscription
        if (days === undefined || paymentAmount === undefined) {
          throw new BadRequestException(
            'days and paymentAmount are required for member creation',
          );
        }

        // Validate days parameter
        if (days <= 0 || days > 365) {
          throw new BadRequestException('days must be between 1 and 365');
        }

        // Validate payment amount is provided
        if (paymentAmount <= 0) {
          throw new BadRequestException('paymentAmount must be greater than 0');
        }

        const customPlan = await bookkeepingPlan(
          tx,
          tenantId,
          'Custom Membership',
          {
            description: 'Flexible membership with custom duration and pricing',
            price: 0, // Custom pricing handled per subscription
            duration: 30, // Default duration, but overridden by days parameter
            type: 'MONTHLY',
            isActive: true,
          },
        );

        const subscription = await sellPass(tx, {
          tenantId,
          memberId: user.id,
          branchId: branch.id,
          planId: customPlan.id,
          days,
          amount: paymentAmount,
          description: `Initial payment for ${days}-day custom membership`,
          processedBy: performedBy,
        });

        return {
          userId: user.id,
          subscription: subscription,
          branch: {
            id: branch.id,
            name: branch.name,
          },
        };
      });

      this.logger.log(
        `Created gym member: ${result.userId} with subscription: ${!!result.subscription}`,
      );

      return result;
    } catch (error) {
      this.logger.error(
        `Failed to create gym member: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw error;
    }
  }

  // ========================================
  // NOTE: For basic user CRUD (read, update, delete, photo upload)
  // use the Users controller at /users - it handles ALL user types (GYM_MEMBER, etc.)
  //
  // This service focuses ONLY on gym-specific business logic:
  // - Subscription management
  // - Gym analytics and stats
  // - Workout tracking
  // - Equipment usage
  // - Gym-specific reporting
  // ========================================

  async getGymSpecificStats(tenantId: string) {
    // TODO: Implement gym-specific member statistics (attendance, equipment usage, etc.)
    return { message: 'Gym-specific stats will be implemented here' };
  }

  async getWorkoutStats(tenantId: string, memberId?: string) {
    // TODO: Implement workout tracking and statistics
    return { message: 'Workout stats will be implemented here' };
  }

  async getEquipmentUsage(tenantId: string) {
    // TODO: Implement equipment usage analytics
    return { message: 'Equipment usage analytics will be implemented here' };
  }

  // ========================================
  // Member Management Methods - Gym Specific
  // ========================================

  async getMemberState(member: any): Promise<string> {
    // Check if deleted at gym level (has gymMemberProfile.deletedAt timestamp)
    if (member.gymMemberProfile?.deletedAt) {
      return 'DELETED';
    }

    // Check subscription status
    const activeSubscription = member.gymMemberSubscriptions?.[0];
    if (!activeSubscription) {
      // No subscription - member has no active membership
      return 'NO_SUBSCRIPTION';
    }

    // Check if subscription is cancelled
    if (activeSubscription.status === 'CANCELLED') {
      return activeSubscription.cancellationReason === FROZEN
        ? 'FROZEN'
        : 'CANCELLED';
    }

    if (
      activeSubscription.status === 'EXPIRED' ||
      !isPassCurrent(new Date(activeSubscription.endDate))
    ) {
      return 'EXPIRED';
    }

    // Member has active subscription
    return 'ACTIVE';
  }

  /** 404 unless the member belongs to the caller's tenant. Returns their home branch. */
  async assertMemberInTenant(
    memberId: string,
    caller: TenantCaller | undefined,
  ): Promise<{ primaryBranchId: string | null }> {
    const member = await this.prisma.user.findUnique({
      where: { id: memberId },
      select: {
        tenantId: true,
        gymMemberProfile: { select: { tenantId: true, primaryBranchId: true } },
      },
    });
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    assertSameTenant(
      caller,
      member.tenantId ?? member.gymMemberProfile?.tenantId,
      'Member not found',
    );
    return {
      primaryBranchId: member.gymMemberProfile?.primaryBranchId ?? null,
    };
  }

  /** 404 unless the branch belongs to the caller's tenant. */
  async assertBranchInTenant(
    branchId: string,
    caller: TenantCaller | undefined,
  ): Promise<void> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { tenantId: true },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found');
    }
    assertSameTenant(caller, branch.tenantId, 'Branch not found');
  }

  async getMemberById(memberId: string) {
    const member = await this.prisma.user.findUnique({
      where: { id: memberId },
      include: {
        gymMemberProfile: true,
        gymMemberSubscriptions: {
          where: NOT_HIDDEN,
          include: {
            gymMembershipPlan: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    return member;
  }

  async activateMember(
    memberId: string,
    request: { reason: string; notes?: string },
    performedBy: string,
  ) {
    const member = await this.getMemberById(memberId);
    const currentState = await this.getMemberState(member);

    if (currentState !== 'CANCELLED') {
      throw new BadRequestException(
        currentState === 'ACTIVE'
          ? 'This member is already active.'
          : 'Only a cancelled member can be reactivated. Renew them instead.',
      );
    }

    const tenantId = member.tenantId!;
    const reopened = await this.prisma.$transaction(async (tx) => {
      await lockMember(tx, memberId);
      const pass = await reopenCancelledPass(tx, tenantId, memberId);
      if (!pass) throw NOTHING_TO_REOPEN();
      await tx.gymMemberProfile.updateMany({
        where: { userId: memberId, tenantId, status: 'CANCELLED' },
        data: { status: 'ACTIVE' },
      });
      return pass;
    });
    const updatedMember = await this.prisma.user.update({
      where: { id: memberId },
      data: { updatedAt: new Date() },
    });

    // Re-enable disabled card if member had one
    if (
      member.gymMemberProfile?.cardUid &&
      member.gymMemberProfile.cardStatus === 'DISABLED'
    ) {
      await this.prisma.gymMemberProfile.update({
        where: { id: member.gymMemberProfile.id },
        data: {
          cardStatus: 'ACTIVE',
        },
      });
    }

    // Create audit log
    await this.createAuditLog({
      memberId,
      action: 'ACCOUNT_ACTIVATED',
      reason: request.reason,
      notes: request.notes,
      previousState: currentState,
      newState: 'ACTIVE',
      performedBy,
      metadata: {
        subscriptionId: reopened.id,
        endDate: reopened.endDate.toISOString(),
      },
    });

    return {
      success: true,
      message: 'Member activated successfully',
      member: updatedMember,
    };
  }

  async cancelMember(
    memberId: string,
    request: { reason?: string; cardReturned?: boolean },
    performedBy: string,
  ) {
    const member = await this.prisma.user.findUnique({
      where: { id: memberId },
      include: {
        gymMemberProfile: true,
        gymMemberSubscriptions: {
          include: { gymMembershipPlan: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    if (!member.gymMemberProfile) {
      throw new BadRequestException('Member profile not found');
    }

    const currentStatus = member.gymMemberProfile.status;
    const gymId = member.gymMemberProfile.primaryBranchId;
    if (!gymId) {
      throw new BadRequestException('Member has no primary gym');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const activeCards = await tx.card.findMany({
        where: {
          gymId,
          memberId,
          type: 'MONTHLY',
          active: true,
        },
        orderBy: { createdAt: 'desc' },
      });

      // If there is an in-flight card assignment for this member, cancellation should
      // clear it to prevent a stale kiosk tap from doing anything later.
      await tx.pendingMemberAssignment.deleteMany({ where: { memberId } });

      await lockMember(tx, memberId);
      await cancelPasses(
        tx,
        member.tenantId!,
        memberId,
        request.reason ?? 'Admin cancellation',
      );

      const lastAssignedCard = await tx.card.findFirst({
        where: {
          memberId,
          type: 'MONTHLY',
        },
        orderBy: { createdAt: 'desc' },
      });

      const expectedCardUid = lastAssignedCard?.uid ?? null;

      const shouldCreateReclaimPending =
        !!request.cardReturned && !!expectedCardUid;

      const cardUidsToDisable = Array.from(
        new Set(
          [
            ...activeCards.map((card) => card.uid),
            ...(expectedCardUid ? [expectedCardUid] : []),
          ].filter(Boolean),
        ),
      );

      await tx.gymMemberProfile.update({
        where: { id: member.gymMemberProfile!.id },
        data: {
          status: 'CANCELLED',
          ...(shouldCreateReclaimPending
            ? {
                // Keep card details unchanged until reclaim succeeds (or reclaim is stopped).
              }
            : {
                cardStatus: 'NO_CARD',
                cardUid: null,
                cardAssignedAt: null,
              }),
        },
      });

      // For both cancel flows we always disable the member's operational cards.
      // - If card is returned: card row stays until reclaim succeeds.
      // - If card is NOT returned: card row stays (lost/stolen) and inventory is DISABLED.
      if (cardUidsToDisable.length > 0) {
        const cardUpdateData = shouldCreateReclaimPending
          ? { active: false, isReclaimPending: true }
          : { active: false, isReclaimPending: false };

        await tx.card.updateMany({
          where: { gymId, memberId, uid: { in: cardUidsToDisable } },
          data: cardUpdateData,
        });
      }

      if (!shouldCreateReclaimPending && cardUidsToDisable.length > 0) {
        await tx.inventoryCard.updateMany({
          where: { uid: { in: cardUidsToDisable } },
          data: { status: 'DISABLED' },
        });
      }

      await tx.event.create({
        data: {
          gymId,
          type: 'MEMBER_CANCELLED',
          memberId,
          actorUserId: performedBy,
          meta: {
            reason: request.reason ?? null,
            oldStatus: currentStatus,
            newStatus: 'CANCELLED',
            memberCardUids: activeCards.map((card) => card.uid),
            cardReturned: !!request.cardReturned,
          },
        },
      });

      let reclaimPending = false;
      let expiresAt: Date | null = null;

      if (shouldCreateReclaimPending) {
        const pendingExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

        // Ensure only one pending assignment exists per gym.
        await tx.pendingMemberAssignment.deleteMany({ where: { gymId } });
        await tx.pendingMemberAssignment.create({
          data: {
            gymId,
            memberId,
            purpose: 'RECLAIM',
            expectedCardUid,
            expiresAt: pendingExpiresAt,
            createdByUserId: performedBy,
          },
        });

        await tx.event.create({
          data: {
            gymId,
            type: 'RECLAIM_PENDING_CREATED',
            memberId,
            actorUserId: performedBy,
            meta: { expectedCardUidMasked: true },
          },
        });

        reclaimPending = true;
        expiresAt = pendingExpiresAt;
      }

      return {
        deactivatedCardUids: activeCards.map((card) => card.uid),
        reclaimPending,
        expiresAt,
        expectedCardUid,
      };
    });

    this.logger.log(
      `Member cancelled: ${member.firstName} ${member.lastName} (${memberId}), card returned: ${!!request.cardReturned}, reclaim pending: ${result.reclaimPending}`,
    );

    return {
      cancelled: true,
      reclaimPending: result.reclaimPending,
      expiresAt: result.expiresAt?.toISOString() ?? null,
      expectedUidMasked: result.expectedCardUid
        ? `••••${result.expectedCardUid.slice(-4)}`
        : null,
    };
  }

  async getPendingAssignment(gymId: string) {
    return this.prisma.pendingMemberAssignment.findUnique({
      where: { gymId },
      include: { member: true },
    });
  }

  async cancelPendingAssignment(gymId: string, performedBy: string) {
    const pending = await this.prisma.pendingMemberAssignment.findUnique({
      where: { gymId },
      include: { member: true },
    });

    if (!pending) {
      throw new BadRequestException('No pending assignment found for this gym');
    }

    await this.prisma.pendingMemberAssignment.delete({
      where: { gymId },
    });

    // If we were waiting for a reclaim tap but staff stopped it (card not returned),
    // clear the member's card details now.
    // A take-back started on its own changed nothing yet, so stopping it leaves the card as it was.
    const waitingCard =
      pending.purpose === 'RECLAIM' && pending.expectedCardUid
        ? await this.prisma.card.findUnique({
            where: { uid: pending.expectedCardUid },
            select: { active: true, isReclaimPending: true },
          })
        : null;
    const untouched =
      !!waitingCard && (waitingCard.active || !waitingCard.isReclaimPending);
    if (pending.purpose === 'RECLAIM' && !untouched) {
      const expectedCardUid = pending.expectedCardUid;

      if (expectedCardUid) {
        await this.prisma.card.updateMany({
          where: { uid: expectedCardUid, gymId, memberId: pending.memberId },
          data: { active: false, isReclaimPending: false },
        });

        await this.prisma.inventoryCard.updateMany({
          where: { uid: expectedCardUid },
          data: { status: 'DISABLED' },
        });
      }

      await this.prisma.gymMemberProfile.update({
        where: { userId: pending.memberId },
        data: { cardStatus: 'NO_CARD', cardUid: null, cardAssignedAt: null },
      });
    }

    await this.eventsService.logEvent({
      gymId,
      type: 'PENDING_ASSIGNMENT_CANCELLED',
      memberId: pending.memberId,
      actorUserId: performedBy,
      meta: {
        purpose: pending.purpose,
        cancelledByUserId: performedBy,
      },
    });

    this.logger.log(
      `Pending card assignment cancelled for member: ${pending.member.firstName} ${pending.member.lastName}`,
    );
  }

  async getPendingAssignmentForAdmin(gymId: string) {
    const pending = await this.getPendingAssignment(gymId);
    if (!pending) {
      return null;
    }

    const isExpired = new Date() > pending.expiresAt;

    const mismatchEvent = await this.prisma.event.findFirst({
      where: {
        gymId,
        type: 'ACCESS_DENY_RECLAIM_MISMATCH',
        createdAt: {
          gte: pending.createdAt,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const maskUid = (uid?: string) => {
      if (!uid) return null;
      if (uid.length <= 4) return uid;
      return `••••${uid.slice(-4)}`;
    };

    const mismatchMeta = mismatchEvent?.meta as
      | { expectedUid?: string; tappedUid?: string }
      | undefined;

    return {
      gymId: pending.gymId,
      memberId: pending.memberId,
      memberName: `${pending.member.firstName} ${pending.member.lastName}`,
      purpose: pending.purpose,
      expiresAt: pending.expiresAt,
      isExpired,
      expectedUidMasked: maskUid(pending.expectedCardUid || undefined),
      mismatch: mismatchEvent
        ? {
            expectedUidMasked: maskUid(mismatchMeta?.expectedUid),
            tappedUidMasked: maskUid(mismatchMeta?.tappedUid),
          }
        : undefined,
    };
  }

  /** Starts, or starts again, the wait for a returned card. The card keeps working until it is tapped. */
  async restartReclaimPending(
    gymId: string,
    memberId: string,
    performedBy: string,
  ) {
    const member = await this.getMemberById(memberId);
    if (!member.gymMemberProfile?.primaryBranchId) {
      throw new BadRequestException('Member has no primary gym');
    }
    if (member.gymMemberProfile.primaryBranchId !== gymId) {
      throw new BadRequestException('Member does not belong to this gym');
    }

    const busy = await this.prisma.pendingMemberAssignment.findUnique({
      where: { gymId },
      select: { memberId: true, expiresAt: true },
    });
    if (busy && busy.memberId !== memberId && busy.expiresAt > new Date()) {
      throw new BadRequestException(
        'This branch is already waiting for someone else to tap a card. Finish or stop that first.',
      );
    }

    // Prefer the profile cardUid (we keep it during cancel+reclaim), fallback to last card.
    const expectedCardUid =
      member.gymMemberProfile.cardUid ||
      (
        await this.prisma.card.findFirst({
          where: { memberId, gymId, type: 'MONTHLY' },
          orderBy: { createdAt: 'desc' },
          select: { uid: true },
        })
      )?.uid;

    if (!expectedCardUid) {
      throw new BadRequestException('They have no card to take back.');
    }

    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      await tx.pendingMemberAssignment.deleteMany({
        where: { OR: [{ gymId }, { memberId }] },
      });
      await tx.pendingMemberAssignment.create({
        data: {
          gymId,
          memberId,
          purpose: 'RECLAIM',
          expectedCardUid,
          expiresAt,
          createdByUserId: performedBy,
        },
      });

      await tx.event.create({
        data: {
          gymId,
          type: 'RECLAIM_PENDING_RESTARTED',
          memberId,
          actorUserId: performedBy,
          meta: { expectedCardUidMasked: true },
        },
      });
    });

    return { restarted: true, expiresAt: expiresAt.toISOString() };
  }

  async assignCardToMember(
    memberId: string,
    purpose: 'ONBOARD' | 'REPLACE',
    performedBy: string,
  ) {
    // Get member with profile
    const member = await this.prisma.user.findUnique({
      where: { id: memberId },
      include: {
        gymMemberProfile: true,
        tenant: true,
      },
    });

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    if (!member.gymMemberProfile) {
      throw new BadRequestException('Member profile not found');
    }

    // Get member's gym (tenant)
    const gymId = member.gymMemberProfile.primaryBranchId;
    if (!gymId) {
      throw new BadRequestException('Member has no primary branch assigned');
    }

    // Check member status based on purpose
    if (purpose === 'ONBOARD') {
      if (
        !['PENDING_CARD', 'NO_CARD'].includes(
          member.gymMemberProfile.cardStatus || '',
        )
      ) {
        throw new BadRequestException(
          `Cannot assign card to member with status ${member.gymMemberProfile.cardStatus}. Member must be in NO_CARD or PENDING_CARD status.`,
        );
      }
    } else if (purpose === 'REPLACE') {
      if (member.gymMemberProfile.cardStatus !== 'ACTIVE') {
        throw new BadRequestException(
          `Cannot replace card for member with status ${member.gymMemberProfile.cardStatus}. Member must be ACTIVE.`,
        );
      }

      // For REPLACE, check if member has an active MONTHLY card
      const activeCard = await this.prisma.card.findFirst({
        where: {
          gymId,
          memberId,
          type: 'MONTHLY',
          active: true,
        },
      });

      if (!activeCard) {
        throw new BadRequestException(
          'Member has no active MONTHLY card to replace.',
        );
      }
    }

    // Check if there's available inventory for this gym
    const availableInventory = await this.prisma.inventoryCard.count({
      where: {
        allocatedGymId: gymId,
        status: 'AVAILABLE',
      },
    });

    // Debug logging
    this.logger.log(`Assigning card for member ${memberId} in gym ${gymId}`);
    this.logger.log(`Available inventory count: ${availableInventory}`);

    // Also check total inventory for debugging
    const totalInventory = await this.prisma.inventoryCard.count({
      where: { status: 'AVAILABLE' },
    });
    this.logger.log(`Total available inventory: ${totalInventory}`);

    if (availableInventory === 0) {
      // Get all inventory cards for this gym to debug
      const gymCards = await this.prisma.inventoryCard.findMany({
        where: { allocatedGymId: gymId },
        select: { uid: true, status: true, allocatedGymId: true },
      });
      this.logger.log(`Gym ${gymId} inventory cards:`, gymCards);

      // Log event for card assignment failure
      if (this.eventsService) {
        await this.eventsService.logEvent({
          gymId,
          type: 'CARD_ASSIGNMENT_FAILED',
          memberId,
          actorUserId: performedBy,
          meta: {
            purpose,
            reason: 'No available card inventory',
            availableInventory: 0,
            totalInventory,
            gymCardsCount: gymCards.length,
          },
        });
      }

      throw new BadRequestException(
        'No available cards allocated to this gym. Please allocate cards to this branch first.',
      );
    }

    // For REPLACE, get the old card UID
    let oldCardUid: string | null = null;
    if (purpose === 'REPLACE') {
      const activeCard = await this.prisma.card.findFirst({
        where: {
          gymId,
          memberId,
          type: 'MONTHLY',
          active: true,
        },
      });
      oldCardUid = activeCard?.uid || null;
      if (!oldCardUid) {
        throw new BadRequestException('Could not find active card to replace.');
      }
    }

    // Create or update pending assignment (expires in 10 minutes, upsert replaces existing)
    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + 10);

    const pendingAssignment = await this.prisma.pendingMemberAssignment.upsert({
      where: { gymId },
      update: {
        memberId,
        purpose,
        oldCardUid,
        expiresAt,
        createdByUserId: performedBy,
      },
      create: {
        gymId,
        memberId,
        purpose,
        oldCardUid,
        expiresAt,
        createdByUserId: performedBy,
      },
    });

    const previousCardStatus = member.gymMemberProfile.cardStatus ?? 'NO_CARD';
    await this.prisma.gymMemberProfile.update({
      where: { id: member.gymMemberProfile.id },
      data: { cardStatus: 'PENDING_CARD', cardUid: null, cardAssignedAt: null },
    });

    // Create audit log
    await this.createAuditLog({
      memberId,
      action: 'CARD_ASSIGNMENT_INITIATED',
      reason: `Card assignment initiated for ${purpose}`,
      previousState: previousCardStatus,
      newState: 'PENDING_CARD', // Status stays pending until card is tapped
      performedBy,
      metadata: {
        pendingAssignmentId: pendingAssignment?.gymId || 'unknown',
        expiresAt: pendingAssignment?.expiresAt?.toISOString(),
        purpose,
      },
    });

    this.logger.log(
      `Card assignment initiated for member: ${member.firstName} ${member.lastName} (${memberId}) in gym ${gymId}`,
    );

    return {
      success: true,
      message:
        'Card assignment initiated successfully. Member has 10 minutes to tap their card on the kiosk.',
      pendingAssignment: {
        gymId: pendingAssignment.gymId,
        expiresAt: pendingAssignment.expiresAt,
        purpose: pendingAssignment.purpose,
      },
      availableInventory,
    };
  }

  async assignMembershipPlan(
    memberId: string,
    planId: string,
    performedBy: string,
  ) {
    const member = await this.getMemberById(memberId);
    const currentState = await this.getMemberState(member);

    // Only allow assignment if member has no subscription
    if (currentState !== 'NO_SUBSCRIPTION') {
      throw new BadRequestException(
        `Cannot assign plan to member in ${currentState} state. Member must have no active subscription.`,
      );
    }

    // Get the member's primary branch
    const primaryBranchId = member.gymMemberProfile?.primaryBranchId;
    if (!primaryBranchId) {
      throw new BadRequestException(
        'Member does not have a primary branch assigned',
      );
    }

    const membershipPlan = await planOnSale(
      this.prisma,
      member.tenantId!,
      planId,
    );
    const result = await this.prisma.$transaction(async (tx) => {
      await lockMember(tx, memberId);
      const subscription = await sellPass(tx, {
        tenantId: member.tenantId!,
        memberId,
        branchId: primaryBranchId,
        planId,
        days: membershipPlan.duration,
        amount: membershipPlan.price,
        description: `Plan assignment: ${membershipPlan.name}`,
        processedBy: performedBy,
      });

      // Create audit log
      await this.createAuditLog({
        memberId,
        action: 'SUBSCRIPTION_STARTED',
        reason: 'Manual plan assignment',
        notes: `Assigned ${membershipPlan.name} plan`,
        previousState: 'NO_SUBSCRIPTION',
        newState: 'ACTIVE',
        performedBy,
      });

      return subscription;
    });

    this.logger.log(
      `Assigned membership plan "${membershipPlan.name}" to member: ${member.firstName} ${member.lastName} (${memberId})`,
    );

    return {
      success: true,
      message: `Successfully assigned ${membershipPlan.name} plan to member`,
      subscription: result,
    };
  }

  async renewMemberSubscription(
    memberId: string,
    planId: string,
    performedBy: string,
  ) {
    const member = await this.getMemberById(memberId);
    const currentState = await this.getMemberState(member);

    const tenantId = member.tenantId!;
    const { newSubscription, membershipPlan } =
      await this.prisma.$transaction(async (tx) => {
        await lockMember(tx, memberId);
        const membershipPlan = await planOnSale(tx, tenantId, planId);
        const newSubscription = await sellPass(tx, {
          tenantId,
          memberId,
          branchId: member.gymMemberProfile?.primaryBranchId ?? null,
          planId,
          days: membershipPlan.duration,
          amount: membershipPlan.price,
          description: `Renewal payment for ${membershipPlan.name} membership`,
          processedBy: performedBy,
        });
        return { newSubscription, membershipPlan };
      });
    const { startDate, endDate } = newSubscription;

    // Update member timestamp
    await this.prisma.user.update({
      where: { id: memberId },
      data: {
        updatedAt: new Date(),
      },
    });

    // Create audit log
    await this.createAuditLog({
      memberId,
      action: 'SUBSCRIPTION_RENEWED',
      reason: 'SUBSCRIPTION_RENEWED',
      previousState: currentState,
      newState: 'ACTIVE',
      performedBy,
      metadata: {
        planId,
        subscriptionId: newSubscription.id,
        planName: membershipPlan.name,
        duration: membershipPlan.duration,
        price: membershipPlan.price.toString(),
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
      },
    });

    // Send renewal notification emails
    try {
      await this.emailService.sendMembershipRenewalEmail(
        member.email || '',
        `${member.firstName} ${member.lastName}`.trim(),
        member.tenantId!,
        membershipPlan.name,
        startDate.toLocaleDateString(),
        endDate.toLocaleDateString(),
        new Date().toLocaleDateString(),
      );
    } catch (emailError) {
      this.logger.error(
        `Failed to send renewal email for member ${memberId}: ${emailError.message}`,
        emailError.stack,
      );
      // Don't fail renewal if email fails
    }

    return {
      success: true,
      message: 'Membership renewed successfully',
      subscription: newSubscription,
    };
  }

  /**
   * Sell a plan, or `days` days, starting where the current membership ends (or today if it has lapsed),
   * and record the money as a payment. Creates a new subscription period rather than editing the old
   * one, so history, revenue and the tablets (via sync) all see the renewal.
   */
  async renewMembership(
    memberId: string,
    sale: { days?: number; planId?: string; amount?: number },
    performedBy: string,
  ) {
    const { amount } = sale;
    const member = await this.getMemberById(memberId);
    const tenantId = member.tenantId!;
    const { subscription, price, sold, first, previousEndDate } =
      await this.prisma.$transaction(async (tx) => {
        await lockMember(tx, memberId);
        const latest = await tx.gymMemberSubscription.findFirst({
          where: { memberId, tenantId, AND: NOT_HIDDEN },
          orderBy: { createdAt: 'desc' },
          include: { gymMembershipPlan: true },
        });
        // The plan picked. By days: their own plan when it is this length, otherwise one that is.
        const plan = sale.planId
          ? await planOnSale(tx, tenantId, sale.planId)
          : latest?.gymMembershipPlan.duration === sale.days
            ? latest!.gymMembershipPlan
            : await planForDays(tx, tenantId, sale.days!, amount ?? 0);
        const days = sale.planId ? plan.duration : sale.days!;
        const price = amount ?? Number(plan.price);
        if (amount === undefined && price <= 0 && !sale.planId) {
          throw new BadRequestException('Enter the amount paid.');
        }
        const subscription = await sellPass(tx, {
          tenantId,
          memberId,
          branchId:
            member.gymMemberProfile?.primaryBranchId ?? latest?.branchId ?? null,
          planId: plan.id,
          days,
          amount: price,
          description: sale.planId ? `Plan: ${plan.name}` : `Renewal: ${days} days`,
          processedBy: performedBy,
        });
        return {
          subscription,
          price,
          sold: sale.planId ? plan.name : `${days} days`,
          first: !latest,
          previousEndDate: latest?.endDate ?? null,
        };
      });
    const { startDate, endDate } = subscription;

    await this.createAuditLog({
      memberId,
      action: first ? 'SUBSCRIPTION_STARTED' : 'SUBSCRIPTION_RENEWED',
      reason: first ? `Started with ${sold}` : `Renewed: ${sold}`,
      performedBy,
      metadata: {
        subscriptionId: subscription.id,
        previousEndDate: previousEndDate?.toISOString() ?? null,
        newStartDate: startDate.toISOString(),
        newEndDate: endDate.toISOString(),
        amount: price,
      },
    });

    return {
      success: true,
      message: 'Membership renewed',
      startDate,
      newEndDate: endDate,
      amount: price,
      subscriptionId: subscription.id,
    };
  }

  async softDeleteMember(
    memberId: string,
    performedBy: string,
    actionData?: { reason: string; notes?: string },
  ) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(memberId)) {
        throw new BadRequestException('Invalid member ID format');
      }

      // Check if member exists and is not already deleted at gym level
      const existingMember = await this.prisma.user.findUnique({
        where: { id: memberId },
        include: {
          gymMemberProfile: true,
          tenant: {
            select: {
              id: true,
              name: true,
              category: true,
            },
          },
        },
      });

      if (!existingMember) {
        throw new NotFoundException(`Member with ID '${memberId}' not found`);
      }

      if (!existingMember.gymMemberProfile) {
        throw new NotFoundException('Gym member profile not found');
      }

      if (existingMember.gymMemberProfile.deletedAt) {
        throw new BadRequestException('Member is already deleted from gym');
      }

      const place = await this.prisma.tenant.findUnique({
        where: { id: existingMember.gymMemberProfile.tenantId },
        select: { placeType: true },
      });
      const worksHere = worksShifts(
        place?.placeType,
        existingMember.gymMemberProfile.isStaff,
      );

      // Soft delete at gym level (GymMemberProfile)
      const updatedGymProfile = await this.prisma.gymMemberProfile.update({
        where: { userId: memberId },
        data: {
          deletedAt: new Date(),
          deletedBy: performedBy,
          deletionReason: actionData?.reason || 'Administrative action',
          deletionNotes:
            actionData?.notes || 'Member account soft deleted from gym',
          updatedAt: new Date(),
          // Their last day of work, unless one was filled in. It can be changed after they are back.
          ...(worksHere && !existingMember.gymMemberProfile.endedOn
            ? { endedOn: localDateOf(new Date()) }
            : {}),
        },
      });

      // Update user timestamp (keep user record active)
      await this.prisma.user.update({
        where: { id: memberId },
        data: {
          updatedAt: new Date(),
        },
      });

      this.logger.log(
        `Gym-level soft deleted member: ${existingMember.firstName} ${existingMember.lastName} (${memberId})`,
      );

      // Create audit log for the deletion
      await this.createAuditLog({
        memberId,
        action: 'ACCOUNT_DELETED',
        reason: actionData?.reason || 'Administrative action',
        notes: actionData?.notes || 'Member account soft deleted from gym',
        previousState: 'ACTIVE',
        newState: 'DELETED',
        performedBy,
        metadata: {
          deletedAt: updatedGymProfile.deletedAt?.toISOString(),
          deletedBy: performedBy,
          deletionLevel: 'gym',
          gymProfileId: updatedGymProfile.id,
        },
      });

      return {
        success: true,
        message: 'Member deleted successfully from gym',
        member: existingMember,
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      this.logger.error(
        `Failed to soft delete member ${memberId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to delete member. Please try again.',
      );
    }
  }

  async restoreMember(
    memberId: string,
    performedBy: string,
    actionData?: { reason: string; notes?: string },
  ) {
    try {
      // Validate user ID format
      if (!this.isValidUUID(memberId)) {
        throw new BadRequestException('Invalid member ID format');
      }

      // Check if member exists and is deleted at gym level
      const existingMember = await this.prisma.user.findUnique({
        where: { id: memberId },
        include: {
          gymMemberProfile: true,
          tenant: {
            select: {
              id: true,
              name: true,
              category: true,
            },
          },
        },
      });

      if (!existingMember) {
        throw new NotFoundException(`Member with ID '${memberId}' not found`);
      }

      if (!existingMember.gymMemberProfile) {
        throw new NotFoundException('Gym member profile not found');
      }

      if (!existingMember.gymMemberProfile.deletedAt) {
        throw new BadRequestException('Member is not deleted from gym');
      }

      if (!existingMember.gymMemberProfile.isStaff) {
        await this.billingService.assertCanAddPerson(
          existingMember.gymMemberProfile.tenantId,
        );
      }

      // Restore the member at gym level
      const restoredGymProfile = await this.prisma.gymMemberProfile.update({
        where: { userId: memberId },
        data: {
          deletedAt: null,
          deletedBy: null,
          deletionReason: null,
          deletionNotes: null,
          updatedAt: new Date(),
          // Filled in by the deletion: they work here again.
          ...(existingMember.gymMemberProfile.endedOn ===
          localDateOf(existingMember.gymMemberProfile.deletedAt)
            ? { endedOn: null }
            : {}),
        },
      });

      // Update user timestamp
      await this.prisma.user.update({
        where: { id: memberId },
        data: {
          updatedAt: new Date(),
        },
      });

      this.logger.log(
        `Gym-level restored member: ${existingMember.firstName} ${existingMember.lastName} (${memberId})`,
      );

      // Create audit log for the restoration
      await this.createAuditLog({
        memberId,
        action: 'ACCOUNT_RESTORED',
        reason: actionData?.reason || 'Administrative action',
        notes: actionData?.notes || 'Member account restored',
        previousState: 'DELETED',
        newState: 'ACTIVE',
        performedBy,
        metadata: {
          restoredAt: new Date().toISOString(),
          restoredBy: performedBy,
        },
      });

      return {
        success: true,
        message: 'Member restored successfully from gym',
        member: existingMember,
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      this.logger.error(
        `Failed to restore member ${memberId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to restore member. Please try again.',
      );
    }
  }

  async getMemberWithStatus(memberId: string) {
    const member = await this.prisma.user.findUnique({
      where: { id: memberId },
      include: {
        gymMemberProfile: true,
        gymMemberSubscriptions: {
          where: NOT_HIDDEN,
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            gymMembershipPlan: true, // Include plan details for UI display
          },
        },
        cards: true, // Include cards for enable/disable functionality
      },
    });

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    const state = await this.getMemberState(member);

    // Get the active subscription if it exists
    const subscription = member.gymMemberSubscriptions?.[0] || null;

    return {
      id: member.id,
      firstName: member.firstName,
      lastName: member.lastName,
      email: member.email,
      phoneNumber: member.phoneNumber,
      currentState: state,
      subscription: subscription,
      cards: member.cards, // Include cards in response
    };
  }

  async getMemberHistory(
    memberId: string,
    query: {
      page?: number;
      limit?: number;
      category?: 'ACCOUNT' | 'SUBSCRIPTION' | 'PAYMENT' | 'ACCESS';
      startDate?: string;
      endDate?: string;
    },
  ) {
    const { page = 1, limit = 50, category, startDate, endDate } = query;
    const offset = (page - 1) * limit;

    // Build where clause
    const where: any = { memberId };

    if (category) {
      // Filter by action category
      const categoryActions = {
        ACCOUNT: [
          'ACCOUNT_CREATED',
          'ACCOUNT_ACTIVATED',
          'ACCOUNT_DEACTIVATED',
          'ACCOUNT_DELETED',
          'ACCOUNT_RESTORED',
        ],
        SUBSCRIPTION: [
          'SUBSCRIPTION_STARTED',
          'SUBSCRIPTION_RENEWED',
          'SUBSCRIPTION_CANCELLED',
          'SUBSCRIPTION_EXPIRED',
          'SUBSCRIPTION_SUSPENDED',
          'SUBSCRIPTION_RESUMED',
        ],
        PAYMENT: ['PAYMENT_RECEIVED', 'PAYMENT_FAILED', 'PAYMENT_REFUNDED'],
        ACCESS: [
          'FACILITY_ACCESS_GRANTED',
          'FACILITY_ACCESS_REVOKED',
          'LOGIN_SUCCESSFUL',
          'LOGIN_FAILED',
        ],
      };

      where.action = { in: categoryActions[category] || [] };
    }

    if (startDate) {
      where.performedAt = { ...where.performedAt, gte: new Date(startDate) };
    }

    if (endDate) {
      where.performedAt = { ...where.performedAt, lte: new Date(endDate) };
    }

    // Get events and total count
    const [events, total] = await Promise.all([
      this.prisma.memberAuditLog.findMany({
        where,
        include: {
          performer: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
        orderBy: { performedAt: 'desc' },
        skip: offset,
        take: limit,
      }),

      this.prisma.memberAuditLog.count({ where }),
    ]);

    return {
      logs: events,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1,
      },
    };
  }

  getActionReasons() {
    return [
      {
        category: 'ACCOUNT',
        reasons: [
          'Member request',
          'Payment received',
          'System error resolved',
          'Administrative decision',
          'Policy compliance',
        ],
      },
      {
        category: 'CARD',
        reasons: [
          'Lost card',
          'Stolen card',
          'Card damaged',
          'Member violation',
          'Technical issue',
          'Administrative decision',
        ],
      },
      {
        category: 'SUBSCRIPTION',
        reasons: [
          'Member request',
          'Non-payment',
          'Policy violation',
          'System maintenance',
          'Membership transfer',
          'SUBSCRIPTION_RENEWED',
        ],
      },
    ];
  }

  /**
   * Members whose pass ends within `daysBefore` days or is already over, soonest first. Someone who
   * renewed ahead is not on the list: it goes by the pass that ends last. Cancelled ones are left out.
   */
  private async endingPasses(
    tenantId: string | undefined,
    daysBefore: number,
    where: { branchId?: string | { in: string[] } } = {},
  ): Promise<MemberStanding[]> {
    const until = addDays(passDate(), daysBefore);
    const { branchId } = where;
    return (await memberStandings(this.prisma, tenantId))
      .filter(
        ({ standing, period }) =>
          (standing === 'ACTIVE' || standing === 'EXPIRED') &&
          period.endDate <= until &&
          (branchId === undefined ||
            (typeof branchId === 'string'
              ? period.branchId === branchId
              : branchId.in.includes(period.branchId ?? ''))),
      )
      .sort(soonestFirst);
  }

  async getExpiringGymMembers(tenantId: string, daysBefore: number = 30) {
    try {
      // Validate inputs
      if (!this.isValidUUID(tenantId)) {
        throw new BadRequestException('Invalid tenant ID format');
      }

      if (daysBefore < 0 || daysBefore > 365) {
        throw new BadRequestException('Days before must be between 0 and 365');
      }

      const tenant = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
      });

      if (!tenant) {
        throw new NotFoundException(`Tenant with ID '${tenantId}' not found`);
      }

      const ending = await this.endingPasses(tenantId, daysBefore);
      const people = await this.prisma.user.findMany({
        where: { id: { in: ending.map((e) => e.memberId) } },
        include: {
          tenant: {
            select: { id: true, name: true, category: true, slug: true },
          },
        },
      });
      const byId = new Map(people.map((u) => [u.id, u]));
      const users = ending.flatMap(({ memberId, period }) => {
        const user = byId.get(memberId);
        return user
          ? [
              {
                ...user,
                endDate: period.endDate,
                daysUntilExpiry: daysLeft(period.endDate),
              },
            ]
          : [];
      });

      this.logger.log(
        `Found ${users.length} expiring gym members for tenant ${tenant.name}`,
      );

      return users;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      this.logger.error(
        `Failed to get expiring gym members: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to retrieve expiring gym members. Please try again.',
      );
    }
  }

  async getExpiringGymMembersWithNotifications(
    tenantId: string,
    daysBefore: number = 30,
  ) {
    try {
      const expiringMembers = await this.getExpiringGymMembers(
        tenantId,
        daysBefore,
      );

      // Prepare notification data
      const notificationData = expiringMembers.map((member) => {
        const businessData = member.businessData as any;
        const { daysUntilExpiry } = member;

        return {
          userId: member.id,
          memberName: `${member.firstName} ${member.lastName}`,
          email: member.email,
          phoneNumber: member.phoneNumber,
          membershipType: businessData?.membershipType,
          expirationDate: member.endDate,
          daysUntilExpiry,
          notificationType: daysUntilExpiry < 0 ? 'expired' : 'expiring_soon',
        };
      });

      // TODO: Later integrate with NotificationsService
      // const notificationsSent = await this.notificationsService.sendExpirationNotifications(notificationData);

      // For now, just log what would be sent
      notificationData.forEach((notification) => {
        this.logger.log(
          `Would notify ${notification.memberName} (${notification.email}) - ${notification.notificationType} in ${notification.daysUntilExpiry} days`,
        );
      });

      return {
        expiringMembers,
        notificationData,
        notificationsSent: notificationData.length, // Placeholder
      };
    } catch (error) {
      this.logger.error(
        `Failed to prepare expiring member notifications: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(
        'Failed to prepare expiring member notifications. Please try again.',
      );
    }
  }

  async getExpiringMembersCount(
    tenantId: string,
    daysBefore: number = 7,
    userContext?: any,
  ) {
    try {
      const whereClause: { branchId?: { in: string[] } } = {};

      // Apply role-based branch filtering if user context is provided
      if (userContext && userContext.role !== 'SUPER_ADMIN') {
        // Get user's branch access for non-super-admin users
        const userWithBranches = await this.prisma.user.findUnique({
          where: { id: userContext.userId },
          include: {
            gymUserBranches: {
              include: {
                branch: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            },
          },
        });

        const gymUserBranchAccess = userWithBranches?.gymUserBranches || [];
        const accessibleBranchIds = gymUserBranchAccess.map(
          (ub) => ub.branchId,
        );

        if (userContext.role === 'MANAGER' || userContext.role === 'STAFF') {
          // Managers and Staff can only see branches they have access to
          if (accessibleBranchIds.length > 0) {
            whereClause.branchId = { in: accessibleBranchIds };
          } else {
            // No branch access = no results
            whereClause.branchId = { in: [] };
          }
        }
        // OWNER role sees all branches in their tenant (no additional filtering needed)
      }

      const { length: count } = await this.endingPasses(
        tenantId,
        daysBefore,
        whereClause,
      );

      return { count, daysBefore };
    } catch (error) {
      this.logger.error(
        `Failed to get expiring members count: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException(
        'Failed to get expiring members count',
      );
    }
  }

  async disableCard(
    memberId: string,
    request: { reason?: string },
    performedBy: string,
  ) {
    const member = await this.prisma.user.findUnique({
      where: { id: memberId },
      include: {
        gymMemberProfile: true,
        cards: true,
      },
    });

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    if (!member.gymMemberProfile) {
      throw new BadRequestException('Member profile not found');
    }

    // Find active card
    const activeCard = member.cards.find((card) => card.active);
    if (!activeCard) {
      throw new BadRequestException('Member does not have an active card');
    }

    // In transaction: disable card, update profile, log event
    const result = await this.prisma.$transaction(async (tx) => {
      // Disable the card
      await tx.card.update({
        where: { uid: activeCard.uid },
        data: { active: false },
      });

      // Update member profile status
      await tx.gymMemberProfile.update({
        where: { id: member.gymMemberProfile!.id },
        data: { cardStatus: 'DISABLED' },
      });

      await tx.inventoryCard.updateMany({
        where: { uid: activeCard.uid },
        data: { status: 'DISABLED' },
      });

      // Log event
      const event = await tx.event.create({
        data: {
          gymId: member.gymMemberProfile!.primaryBranchId!,
          type: 'CARD_DISABLED',
          cardUid: activeCard.uid,
          memberId: memberId,
          actorUserId: performedBy,
          meta: { reason: request.reason || 'Administrative action' },
        },
      });

      return { eventId: event.id };
    });

    this.logger.log(
      `Card disabled for member: ${member.firstName} ${member.lastName} (${memberId})`,
    );

    return {
      success: true,
      message: `Member ${member.firstName || 'Unknown'} ${member.lastName || 'User'}'s card disabled successfully`,
      eventId: result.eventId,
    };
  }

  async enableCard(
    memberId: string,
    data: { cardUid: string; reason?: string },
    performedBy: string,
  ) {
    const member = await this.prisma.user.findUnique({
      where: { id: memberId },
      include: {
        gymMemberProfile: true,
        cards: true,
      },
    });

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    if (!member.gymMemberProfile) {
      throw new BadRequestException('Member profile not found');
    }

    // Find the disabled card
    const card = member.cards.find((c) => c.uid === data.cardUid && !c.active);
    if (!card) {
      throw new BadRequestException('Disabled card not found for this member');
    }

    // Check no other active card for this member
    const activeCards = member.cards.filter((c) => c.active);
    if (activeCards.length > 0) {
      throw new BadRequestException(
        'Member already has an active card - disable it first',
      );
    }

    const gymId = member.gymMemberProfile.primaryBranchId;
    if (!gymId) {
      throw new BadRequestException('Member has no primary branch');
    }

    // In transaction: enable card, update profile, log event
    const result = await this.prisma.$transaction(async (tx) => {
      // Enable the card
      await tx.card.update({
        where: { uid: data.cardUid },
        data: { active: true },
      });

      // Update member profile
      await tx.gymMemberProfile.update({
        where: { id: member.gymMemberProfile!.id },
        data: { cardStatus: 'ACTIVE' },
      });

      await tx.inventoryCard.updateMany({
        where: { uid: data.cardUid },
        data: { status: 'ASSIGNED' },
      });

      // Log event
      const event = await tx.event.create({
        data: {
          gymId,
          type: 'CARD_ENABLED',
          cardUid: data.cardUid,
          memberId: memberId,
          actorUserId: performedBy,
          meta: { reason: data.reason || 'Administrative action' },
        },
      });

      return { eventId: event.id };
    });

    this.logger.log(
      `Card enabled for member: ${member.firstName} ${member.lastName} (${memberId})`,
    );

    return {
      success: true,
      message: `Member ${member.firstName || 'Unknown'} ${member.lastName || 'User'}'s card enabled successfully`,
      eventId: result.eventId,
    };
  }

  async getExpiringMembersOverview(daysBefore: number = 7, filters: any) {
    try {
      // Validate filters
      if (!filters.page || isNaN(filters.page) || filters.page < 1) {
        filters.page = 1;
      }
      if (!filters.limit || isNaN(filters.limit) || filters.limit < 1) {
        filters.limit = 10;
      }

      // Get user's branch access information
      const userId = filters.userId;
      let accessibleBranchIds: string[] = [];
      let availableBranches: any[] = [];
      let gymUserBranchAccess: any[] = [];

      if (filters.userRole !== 'SUPER_ADMIN') {
        // Get user's branch access for non-super-admin users
        const userWithBranches = await this.prisma.user.findUnique({
          where: { id: userId },
          include: {
            gymUserBranches: {
              include: {
                branch: {
                  select: {
                    id: true,
                    name: true,
                    address: true,
                  },
                },
              },
            },
          },
        });

        gymUserBranchAccess = userWithBranches?.gymUserBranches || [];
        accessibleBranchIds = gymUserBranchAccess.map((ub) => ub.branchId);
      }

      const whereClause: {
        tenantId?: string;
        branchId?: string | { in: string[] };
      } = {};

      // Apply role-based filtering
      if (filters.userRole === 'SUPER_ADMIN') {
        // Super Admin can filter by specific tenant
        if (filters.tenantId) {
          whereClause.tenantId = filters.tenantId;

          // If tenant is specified, get available branches for filtering
          availableBranches = await this.prisma.branch.findMany({
            where: { tenantId: filters.tenantId },
            select: { id: true, name: true, address: true },
          });
        }

        // Super admin can also filter by specific branch
        if (filters.branchId) {
          whereClause.branchId = filters.branchId;
        }
      } else if (filters.userRole === 'OWNER') {
        // Owners can see all branches in their tenant
        whereClause.tenantId = filters.userTenantId;

        // Get all branches in the tenant for branch filtering dropdown
        availableBranches = await this.prisma.branch.findMany({
          where: { tenantId: filters.userTenantId },
          select: { id: true, name: true, address: true },
        });

        // Owner can filter by specific branch
        if (filters.branchId) {
          whereClause.branchId = filters.branchId;
        }
      } else if (filters.userRole === 'MANAGER') {
        // Managers can see branches they have access to
        whereClause.tenantId = filters.userTenantId;

        if (accessibleBranchIds.length > 0) {
          if (
            filters.branchId &&
            accessibleBranchIds.includes(filters.branchId)
          ) {
            // Filter by specific branch if they have access
            whereClause.branchId = filters.branchId;
          } else if (!filters.branchId) {
            // Show all accessible branches by default
            whereClause.branchId = { in: accessibleBranchIds };
          } else {
            // Trying to access branch they don't have permission to
            whereClause.branchId = { in: [] }; // Return no results
          }
        } else {
          whereClause.branchId = { in: [] }; // Return no results
        }

        // Available branches for dropdown (only branches they have access to)
        availableBranches = gymUserBranchAccess.map((ub) => ({
          id: ub.branch.id,
          name: ub.branch.name,
          address: ub.branch.address,
        }));
      } else if (filters.userRole === 'STAFF') {
        // Staff can only see branches they're explicitly assigned to
        whereClause.tenantId = filters.userTenantId;

        if (accessibleBranchIds.length > 0) {
          if (
            filters.branchId &&
            accessibleBranchIds.includes(filters.branchId)
          ) {
            whereClause.branchId = filters.branchId;
          } else {
            // Show only branches they have access to
            whereClause.branchId = { in: accessibleBranchIds };
          }
        } else {
          whereClause.branchId = { in: [] }; // Return no results
        }

        // Available branches for dropdown
        availableBranches = gymUserBranchAccess.map((ub) => ({
          id: ub.branch.id,
          name: ub.branch.name,
          address: ub.branch.address,
        }));
      }

      const ending = await this.endingPasses(
        whereClause.tenantId,
        daysBefore,
        whereClause,
      );
      const totalCount = ending.length;
      const limit = Math.min(100, filters.limit);
      const pageStart = (filters.page - 1) * limit;
      const shown = ending.slice(pageStart, pageStart + limit);

      const subscriptions = await this.prisma.gymMemberSubscription.findMany({
          where: { id: { in: shown.map((e) => e.period.id) } },
          include: {
            member: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phoneNumber: true,
                photoUrl: true,
              },
            },
            gymMembershipPlan: {
              select: {
                id: true,
                name: true,
                type: true,
                price: true,
              },
            },
            tenant: {
              select: {
                id: true,
                name: true,
                category: true,
              },
            },
            branch: {
              select: {
                id: true,
                name: true,
                address: true,
              },
            },
          },
          orderBy: [{ endDate: 'asc' }, { memberId: 'asc' }],
        });

      // Calculate days until expiry for each subscription
      const enrichedSubscriptions = subscriptions.map((subscription) => {
        const daysUntilExpiry = daysLeft(subscription.endDate);

        return {
          ...subscription,
          daysUntilExpiry,
          memberName:
            `${subscription.member.firstName} ${subscription.member.lastName}`.trim(),
          isExpired: daysUntilExpiry < 0,
          urgency:
            daysUntilExpiry <= 1
              ? 'critical'
              : daysUntilExpiry <= 3
                ? 'high'
                : 'medium',
        };
      });

      // Group by tenant for Super Admin view
      const groupedByTenant =
        filters.userRole === 'SUPER_ADMIN'
          ? enrichedSubscriptions.reduce((acc, subscription) => {
              const tenantName = subscription.tenant.name;
              if (!acc[tenantName]) {
                acc[tenantName] = {
                  tenant: subscription.tenant,
                  members: [],
                  count: 0,
                };
              }
              acc[tenantName].members.push(subscription);
              acc[tenantName].count++;
              return acc;
            }, {} as any)
          : null;

      // Group by branch for Owner/Manager/Staff with multiple branches
      const groupedByBranch =
        filters.userRole !== 'SUPER_ADMIN' && availableBranches.length > 1
          ? enrichedSubscriptions.reduce((acc, subscription) => {
              const branchName =
                subscription.branch?.name || 'No Branch Assigned';
              const branchId = subscription.branch?.id || 'unassigned';
              if (!acc[branchName]) {
                acc[branchName] = {
                  branch: subscription.branch || {
                    id: 'unassigned',
                    name: 'No Branch Assigned',
                    address: null,
                  },
                  members: [],
                  count: 0,
                };
              }
              acc[branchName].members.push(subscription);
              acc[branchName].count++;
              return acc;
            }, {} as any)
          : null;

      return {
        subscriptions: enrichedSubscriptions,
        groupedByTenant,
        groupedByBranch,
        availableBranches, // For dropdown filtering
        userRole: filters.userRole,
        accessSummary: {
          totalAccessibleBranches: availableBranches.length,
          canFilterByBranch: availableBranches.length > 1,
          canFilterByTenant: filters.userRole === 'SUPER_ADMIN',
        },
        pagination: {
          page: filters.page,
          limit,
          total: totalCount,
          pages: Math.ceil(totalCount / limit),
          hasNext: filters.page * limit < totalCount,
          hasPrev: filters.page > 1,
        },
        summary: {
          totalExpiring: totalCount,
          daysBefore,
          critical: enrichedSubscriptions.filter(
            (s) => s.urgency === 'critical',
          ).length,
          high: enrichedSubscriptions.filter((s) => s.urgency === 'high')
            .length,
          medium: enrichedSubscriptions.filter((s) => s.urgency === 'medium')
            .length,
        },
      };
    } catch (error) {
      this.logger.error(
        `Failed to get expiring members overview: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException(
        'Failed to get expiring members overview',
      );
    }
  }

  private async createAuditLog(data: {
    memberId: string;
    action: string;
    reason?: string;
    notes?: string;
    previousState?: string;
    newState?: string;
    performedBy?: string;
    metadata?: any;
  }) {
    try {
      const result = await this.prisma.memberAuditLog.create({
        data: {
          memberId: data.memberId,
          action: data.action as any,
          reason: data.reason,
          notes: data.notes,
          previousState: data.previousState,
          newState: data.newState,
          performedBy: data.performedBy,
          metadata: data.metadata,
        },
      });
      return result;
    } catch (error) {
      this.logger.error('Failed to create audit log:', error);
      throw error;
    }
  }

  private isValidUUID(uuid: string): boolean {
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    return uuidRegex.test(uuid);
  }
}
