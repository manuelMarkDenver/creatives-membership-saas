import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  InternalServerErrorException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { S3UploadService } from '../../../core/supabase/s3-upload.service';
import { NotificationsService } from '../../../core/notifications/notifications.service';
import { EmailService } from '../../../core/email/email.service';
import { EventsService } from '../../access/events.service';
import { BillingService } from '../../billing/billing.service';
import {
  assertSameTenant,
  TenantCaller,
} from '../../../core/guard/tenant-scope';

@Injectable()
export class GymMembersService {
  private readonly logger = new Logger(GymMembersService.name);

  constructor(
    private prisma: PrismaService,
    private s3UploadService: S3UploadService,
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
      const phoneNumber = row?.phoneNumber?.trim() || null;

      try {
        const outcome = await this.prisma.$transaction(async (tx) => {
          const existingProfile = await tx.gymMemberProfile.findUnique({
            where: {
              tenantId_externalMemberId: {
                tenantId,
                externalMemberId,
              },
            },
            select: { userId: true, primaryBranchId: true },
          });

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

  async createGymMember(data: any, tenantId: string) {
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

      await this.billingService.assertCanAddPerson(tenantId);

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
            phoneNumber: data.phoneNumber?.trim() || null,
            role: 'CLIENT', // Platform-level role for gym members
            tenantId: tenantId,
          },
        });

        // 2. Create the gym member profile
        const gymProfile = await tx.gymMemberProfile.create({
          data: {
            userId: user.id,
            tenantId: tenantId,
            role: 'GYM_MEMBER',
            status: 'ACTIVE',
            primaryBranchId: branch.id, // Set the primary branch
            accessLevel: 'SINGLE_BRANCH', // Cross-branch is opt-in (tenant add-on + per-member setting)
            cardStatus: 'PENDING_CARD', // Set card status for access control
            emergencyContactName: data.emergencyContactName,
            emergencyContactPhone: data.emergencyContactPhone,
            emergencyContactRelation: data.emergencyContactRelation,
            dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
            joinedDate: new Date(),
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

        // Find or create a "Custom Membership" plan
        let customPlan = await tx.gymMembershipPlan.findFirst({
          where: {
            tenantId: tenantId,
            name: 'Custom Membership',
            isActive: true,
          },
        });

        if (!customPlan) {
          // Create the custom plan if it doesn't exist
          customPlan = await tx.gymMembershipPlan.create({
            data: {
              tenantId: tenantId,
              name: 'Custom Membership',
              description:
                'Flexible membership with custom duration and pricing',
              price: 0, // Custom pricing handled per subscription
              duration: 30, // Default duration, but overridden by days parameter
              type: 'MONTHLY',
              isActive: true,
            },
          });
        }

        // Create the subscription
        const subscription = await tx.gymMemberSubscription.create({
          data: {
            tenantId: tenantId,
            memberId: user.id,
            gymMembershipPlanId: customPlan.id,
            branchId: branch.id,
            status: 'ACTIVE',
            startDate: new Date(),
            endDate: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
            price: paymentAmount,
            currency: 'PHP',
            autoRenew: false,
          },
        });

        // 5. Create payment transaction for the subscription (ALWAYS create for v1 - CASH only)
        if (subscription) {
          await tx.customerTransaction.create({
            data: {
              tenantId: tenantId,
              customerId: user.id,
              gymMemberSubscriptionId: subscription.id, // Link to subscription for revenue tracking
              businessType: 'gym',
              transactionCategory: 'membership',
              amount: data.paymentAmount,
              currency: 'PHP',
              netAmount: data.paymentAmount,
              paymentMethod: 'cash', // v1: Only CASH payments
              transactionType: 'PAYMENT',
              status: 'COMPLETED',
              description: `Initial payment for ${days}-day custom membership`,
              processedBy: user.id, // Self-processed for new member signup
              createdAt: new Date(), // Use current date for transaction
            },
          });
        }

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
      return 'CANCELLED';
    }

    // Check if subscription is expired
    const now = new Date();
    const endDate = new Date(activeSubscription.endDate);
    if (endDate < now || activeSubscription.status === 'EXPIRED') {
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

    // Validate current state - can only activate cancelled, expired, or no subscription members
    if (
      currentState !== 'CANCELLED' &&
      currentState !== 'EXPIRED' &&
      currentState !== 'NO_SUBSCRIPTION'
    ) {
      throw new BadRequestException(
        `Cannot activate member in ${currentState} state. Member must be cancelled, expired, or have no subscription.`,
      );
    }

    // Update member timestamp
    const updatedMember = await this.prisma.user.update({
      where: { id: memberId },
      data: {
        updatedAt: new Date(),
      },
    });

    // If there's a cancelled subscription, reactivate it
    const cancelledSubscription = member.gymMemberSubscriptions?.[0];
    if (cancelledSubscription && cancelledSubscription.status === 'CANCELLED') {
      await this.prisma.gymMemberSubscription.update({
        where: { id: cancelledSubscription.id },
        data: {
          status: 'ACTIVE',
          cancelledAt: null,
          cancellationReason: null,
          cancellationNotes: null,
        },
      });
    }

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
        subscriptionId: cancelledSubscription?.id,
        subscriptionStatus: cancelledSubscription?.status,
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

      const latestSubscription = await tx.gymMemberSubscription.findFirst({
        where: { memberId },
        orderBy: { endDate: 'desc' },
      });

      if (latestSubscription) {
        await tx.gymMemberSubscription.update({
          where: { id: latestSubscription.id },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancellationReason: request.reason ?? 'Admin cancellation',
          },
        });
      }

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
    if (pending.purpose === 'RECLAIM') {
      const expectedCardUid = pending.expectedCardUid;

      if (expectedCardUid) {
        await this.prisma.card.updateMany({
          where: { uid: expectedCardUid, gymId, memberId: pending.memberId },
          data: { active: false },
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
      throw new BadRequestException('No card UID found to reclaim');
    }

    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      await tx.pendingMemberAssignment.deleteMany({ where: { gymId } });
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

    // Get the membership plan
    const membershipPlan = await this.prisma.gymMembershipPlan.findUnique({
      where: { id: planId },
    });

    // The plan must belong to the member's own gym
    if (!membershipPlan || membershipPlan.tenantId !== member.tenantId) {
      throw new NotFoundException('Membership plan not found');
    }

    // Get the member's primary branch
    const primaryBranchId = member.gymMemberProfile?.primaryBranchId;
    if (!primaryBranchId) {
      throw new BadRequestException(
        'Member does not have a primary branch assigned',
      );
    }

    // Create subscription in a transaction
    const result = await this.prisma.$transaction(async (tx) => {
      // Use provided start date or default to current date
      const startDate = new Date();
      const endDate = new Date(startDate);
      endDate.setDate(endDate.getDate() + membershipPlan.duration);

      // Create the subscription
      const subscription = await tx.gymMemberSubscription.create({
        data: {
          tenantId: member.tenantId!,
          memberId: memberId,
          gymMembershipPlanId: planId,
          branchId: primaryBranchId,
          status: 'ACTIVE',
          startDate: startDate,
          endDate: endDate,
          price: membershipPlan.price,
          currency: 'PHP',
          autoRenew: false,
        },
      });

      // Create payment transaction
      await tx.customerTransaction.create({
        data: {
          tenantId: member.tenantId!,
          customerId: memberId,
          gymMemberSubscriptionId: subscription.id,
          businessType: 'gym',
          transactionCategory: 'membership',
          amount: membershipPlan.price,
          currency: 'PHP',
          netAmount: membershipPlan.price,
          paymentMethod: 'cash', // Default for manual assignment
          transactionType: 'PAYMENT',
          status: 'COMPLETED',
          description: `Plan assignment: ${membershipPlan.name}`,
          processedBy: performedBy,
          createdAt: new Date(),
        },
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

    // Check for duplicate active subscriptions to prevent conflicts
    // Allow renewals for expired subscriptions or short-term memberships
    const existingActiveSubscription =
      await this.prisma.gymMemberSubscription.findFirst({
        where: {
          memberId: memberId,
          tenantId: member.tenantId!,
          status: 'ACTIVE',
          endDate: {
            gt: new Date(), // Still valid in the future
          },
        },
        include: {
          gymMembershipPlan: true,
        },
      });

    // Only prevent renewal if there's an active subscription with significant time remaining
    // Allow renewal for day passes or subscriptions ending within 24 hours
    if (existingActiveSubscription) {
      const now = new Date();
      const timeRemaining =
        existingActiveSubscription.endDate.getTime() - now.getTime();
      const hoursRemaining = timeRemaining / (1000 * 60 * 60);

      // Allow renewal if:
      // 1. Less than 24 hours remaining on current subscription
      // 2. Current plan is a day pass (duration <= 1 day)
      // 3. It's the same plan (renewal/extension)
      const isDayPass =
        existingActiveSubscription.gymMembershipPlan.duration <= 1;
      const isSamePlan =
        existingActiveSubscription.gymMembershipPlanId === planId;
      const isExpiringSoon = hoursRemaining <= 24;

      if (!isDayPass && !isExpiringSoon && !isSamePlan) {
        const remainingDays = Math.ceil(hoursRemaining / 24);
        throw new BadRequestException(
          `Member still has an active subscription with ${remainingDays} day(s) remaining. Cannot create overlapping subscriptions.`,
        );
      }
    }

    // Get the membership plan
    const membershipPlan = await this.prisma.gymMembershipPlan.findUnique({
      where: { id: planId },
    });

    // The plan must belong to the member's own gym
    if (!membershipPlan || membershipPlan.tenantId !== member.tenantId) {
      throw new NotFoundException('Membership plan not found');
    }

    // Check for existing active subscription and expire it first
    const existingSubscription =
      await this.prisma.gymMemberSubscription.findFirst({
        where: {
          memberId: memberId,
          tenantId: member.tenantId!,
          status: 'ACTIVE',
        },
        orderBy: {
          createdAt: 'desc',
        },
      });

    // If there's an active subscription, expire it first
    if (existingSubscription) {
      await this.prisma.gymMemberSubscription.update({
        where: { id: existingSubscription.id },
        data: {
          status: 'EXPIRED',
          cancelledAt: new Date(),
          cancellationReason: 'renewed',
          cancellationNotes: 'Expired due to membership renewal',
        },
      });
    }

    // Calculate new dates
    const startDate = new Date();
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + membershipPlan.duration);

    // Create new subscription
    const newSubscription = await this.prisma.gymMemberSubscription.create({
      data: {
        tenantId: member.tenantId!,
        memberId: memberId,
        gymMembershipPlanId: planId,
        status: 'ACTIVE',
        startDate,
        endDate,
        price: membershipPlan.price,
        autoRenew: true,
      },
    });

    // Create payment transaction for renewal (ALWAYS create for v1)
    await this.prisma.customerTransaction.create({
      data: {
        tenantId: member.tenantId!,
        customerId: memberId,
        gymMemberSubscriptionId: newSubscription.id,
        businessType: 'gym',
        transactionCategory: 'membership',
        amount: membershipPlan.price,
        currency: 'PHP',
        netAmount: membershipPlan.price,
        paymentMethod: 'cash', // v1: Only CASH payments
        transactionType: 'PAYMENT',
        status: 'COMPLETED',
        description: `Renewal payment for ${membershipPlan.name} membership`,
        processedBy: performedBy,
        createdAt: new Date(),
      },
    });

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
   * Renew for `days` days, starting where the current membership ends (or today if it has lapsed),
   * and record the money as a payment. Creates a new subscription period rather than editing the old
   * one, so history, revenue and the tablets (via sync) all see the renewal.
   */
  async renewMembership(memberId: string, days: number, amount: number | undefined, performedBy: string) {
    const member = await this.getMemberById(memberId);
    const tenantId = member.tenantId!;
    const DAY_MS = 24 * 60 * 60 * 1000;

    const latest = await this.prisma.gymMemberSubscription.findFirst({
      where: { memberId, tenantId },
      orderBy: { endDate: 'desc' },
      include: { gymMembershipPlan: true },
    });
    const currentActive = await this.prisma.gymMemberSubscription.findFirst({
      where: { memberId, tenantId, status: 'ACTIVE' },
      orderBy: { endDate: 'desc' },
    });

    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const startDate = currentActive && currentActive.endDate > today ? currentActive.endDate : today;
    const endDate = new Date(startDate.getTime() + days * DAY_MS);

    // Keep the member's plan when there is one; otherwise a bookkeeping plan for this length.
    const plan =
      latest?.gymMembershipPlan ??
      (await this.prisma.gymMembershipPlan.findFirst({
        where: { tenantId, duration: days, deletedAt: null },
        orderBy: { isActive: 'desc' },
      })) ??
      (await this.prisma.gymMembershipPlan.create({
        data: {
          tenantId,
          name: `Front desk renewal (${days} days)`,
          price: amount ?? 0,
          duration: days,
          type: 'CUSTOM',
          isActive: false,
        },
      }));
    const price = amount ?? Number(plan.price);

    const subscription = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.gymMemberSubscription.create({
        data: {
          tenantId,
          branchId: latest?.branchId ?? member.gymMemberProfile?.primaryBranchId ?? null,
          memberId,
          gymMembershipPlanId: plan.id,
          status: 'ACTIVE',
          startDate,
          endDate,
          price,
          currency: 'PHP',
          autoRenew: false,
        },
      });
      await tx.customerTransaction.create({
        data: {
          tenantId,
          customerId: memberId,
          gymMemberSubscriptionId: sub.id,
          businessType: 'gym',
          transactionCategory: 'membership',
          amount: price,
          netAmount: price,
          currency: 'PHP',
          paymentMethod: 'cash',
          transactionType: 'PAYMENT',
          status: 'COMPLETED',
          description: `Renewal: ${days} days`,
          processedBy: performedBy,
        },
      });
      await tx.gymMemberProfile.updateMany({
        where: { userId: memberId, tenantId, status: { in: ['EXPIRED', 'INACTIVE', 'NO_SUBSCRIPTION'] } },
        data: { status: 'ACTIVE' },
      });
      return sub;
    });

    await this.createAuditLog({
      memberId,
      action: 'SUBSCRIPTION_RENEWED',
      reason: `Renewed for ${days} days`,
      performedBy,
      metadata: {
        subscriptionId: subscription.id,
        previousEndDate: currentActive?.endDate?.toISOString() ?? null,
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

      await this.billingService.assertCanAddPerson(
        existingMember.gymMemberProfile.tenantId,
      );

      // Restore the member at gym level
      const restoredGymProfile = await this.prisma.gymMemberProfile.update({
        where: { userId: memberId },
        data: {
          deletedAt: null,
          deletedBy: null,
          deletionReason: null,
          deletionNotes: null,
          updatedAt: new Date(),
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

  async getExpiringGymMembers(tenantId: string, daysBefore: number = 30) {
    try {
      // Validate inputs
      if (!this.isValidUUID(tenantId)) {
        throw new BadRequestException('Invalid tenant ID format');
      }

      if (daysBefore < 0 || daysBefore > 365) {
        throw new BadRequestException('Days before must be between 0 and 365');
      }

      // Verify tenant exists and is a GYM
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
      });

      if (!tenant) {
        throw new NotFoundException(`Tenant with ID '${tenantId}' not found`);
      }

      if (tenant.category !== 'GYM') {
        throw new BadRequestException(
          'Expiring memberships are only available for GYM tenants',
        );
      }

      // Calculate target date
      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() + daysBefore);

      // Query users with expiring memberships
      // Note: This queries the JSON businessData field for endDate
      const users = await this.prisma.user.findMany({
        where: {
          tenantId,
          // Query JSON field: businessData.endDate <= targetDate
          AND: [
            {
              businessData: {
                path: ['type'],
                equals: 'gym_member',
              },
            },
            {
              businessData: {
                path: ['endDate'],
                lte: targetDate.toISOString(),
              },
            },
          ],
        },
        include: {
          tenant: {
            select: {
              id: true,
              name: true,
              category: true,
              slug: true,
            },
          },
        },
        // Note: Ordering by JSON fields is limited in Prisma
        // We'll sort in application code instead
        orderBy: {
          createdAt: 'desc',
        },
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
        const daysUntilExpiry = Math.ceil(
          (new Date(businessData.endDate).getTime() - new Date().getTime()) /
            (1000 * 60 * 60 * 24),
        );

        return {
          userId: member.id,
          memberName: `${member.firstName} ${member.lastName}`,
          email: member.email,
          phoneNumber: member.phoneNumber,
          membershipType: businessData.membershipType,
          expirationDate: businessData.endDate,
          daysUntilExpiry,
          notificationType: daysUntilExpiry <= 0 ? 'expired' : 'expiring_soon',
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
      const currentDate = new Date();
      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() + daysBefore);

      // Count expiring members with proper role-based branch filtering

      // Build base where clause - count both expiring AND recently expired members
      const whereClause: any = {
        tenantId,
        status: 'ACTIVE', // Only active subscriptions
        cancelledAt: null, // Exclude cancelled subscriptions (matches frontend logic)
        endDate: {
          lte: targetDate, // Show subscriptions expiring within the window (including those that just expired)
        },
        // Exclude subscriptions for gym-deleted members
        member: {
          gymMemberProfile: {
            deletedAt: null,
          },
        },
      };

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

      // Use the same logic as overview method - count unique customers with latest subscriptions
      // Get all customer IDs that match our criteria
      const matchingSubscriptions =
        await this.prisma.gymMemberSubscription.findMany({
          where: whereClause,
          select: {
            memberId: true,
            endDate: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        });

      // Group by customer and get only the most recent subscription per customer
      const customerLatestSubscriptions = new Map();
      matchingSubscriptions.forEach((sub) => {
        const existing = customerLatestSubscriptions.get(sub.memberId);
        if (!existing || sub.createdAt > existing.createdAt) {
          customerLatestSubscriptions.set(sub.memberId, sub);
        }
      });

      const count = customerLatestSubscriptions.size;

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

      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() + daysBefore);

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

      // Build where clause based on user role - include both expiring AND recently expired
      const whereClause: any = {
        status: 'ACTIVE',
        cancelledAt: null, // Exclude cancelled subscriptions
        endDate: {
          lte: targetDate, // Show subscriptions expiring within the window (including those that just expired)
        },
        // Exclude subscriptions for gym-deleted members
        member: {
          gymMemberProfile: {
            deletedAt: null,
          },
        },
      };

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
        } else {
          // Get all tenants for grouping
          const allTenants = await this.prisma.tenant.findMany({
            select: { id: true, name: true, category: true },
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

      // Add filter to exclude gym-deleted members from the where clause
      whereClause.member = {
        gymMemberProfile: {
          deletedAt: null,
        },
      };

      this.logger.debug(
        `[OVERVIEW DEBUG] WhereClause:`,
        JSON.stringify(whereClause, null, 2),
      );
      this.logger.debug(
        `[OVERVIEW DEBUG] TargetDate: ${targetDate.toISOString()}, DaysBefore: ${daysBefore}`,
      );
      this.logger.debug(
        `[OVERVIEW DEBUG] User Role: ${filters.userRole}, Tenant: ${filters.userTenantId}`,
      );

      // Get only the most recent subscription per customer to avoid duplicates
      // First, get all customer IDs that match our criteria
      const matchingSubscriptions =
        await this.prisma.gymMemberSubscription.findMany({
          where: whereClause,
          select: {
            memberId: true,
            endDate: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        });

      // Group by customer and get only the most recent subscription per customer
      const customerLatestSubscriptions = new Map();
      matchingSubscriptions.forEach((sub) => {
        const existing = customerLatestSubscriptions.get(sub.memberId);
        if (!existing || sub.createdAt > existing.createdAt) {
          customerLatestSubscriptions.set(sub.memberId, sub);
        }
      });

      // Get the full subscription data for the latest subscriptions only
      const latestSubscriptionIds = Array.from(
        customerLatestSubscriptions.values(),
      ).map((sub) => ({
        memberId: sub.memberId,
        endDate: sub.endDate,
      }));

      // Apply pagination to the unique customers
      const paginatedLatestSubs = latestSubscriptionIds.slice(
        Math.max(0, (filters.page - 1) * filters.limit),
        Math.max(0, (filters.page - 1) * filters.limit) +
          Math.min(100, filters.limit),
      );

      const [subscriptions, totalCount] = await Promise.all([
        this.prisma.gymMemberSubscription.findMany({
          where: {
            ...whereClause,
            OR: paginatedLatestSubs.map((sub) => ({
              memberId: sub.memberId,
              endDate: sub.endDate,
            })),
          },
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
          orderBy: { endDate: 'asc' },
        }),
        Promise.resolve(latestSubscriptionIds.length), // Use unique customer count
      ]);

      // Calculate days until expiry for each subscription
      const enrichedSubscriptions = subscriptions.map((subscription) => {
        const daysUntilExpiry = Math.ceil(
          (new Date(subscription.endDate).getTime() - new Date().getTime()) /
            (1000 * 60 * 60 * 24),
        );

        return {
          ...subscription,
          daysUntilExpiry,
          memberName:
            `${subscription.member.firstName} ${subscription.member.lastName}`.trim(),
          isExpired: daysUntilExpiry <= 0,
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
          limit: filters.limit,
          total: totalCount,
          pages: Math.ceil(totalCount / filters.limit),
          hasNext: filters.page * filters.limit < totalCount,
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
