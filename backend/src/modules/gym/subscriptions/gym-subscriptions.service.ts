import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  GymMemberSubscriptionStatus,
  TransactionType,
  TransactionStatus,
} from '@prisma/client';

import {
  cancelPasses,
  currentPass,
  lockMember,
  planOnSale,
  sellPass,
} from '../passes/pass-sales';
import { daysLeft } from '../passes/pass-dates';
import {
  endingSoon,
  memberStandings,
  type MemberStanding,
} from '../passes/member-standing';

const dateText = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class GymSubscriptionsService {
  constructor(private prisma: PrismaService) {}

  /**
   * Get gym member's current subscription (most recent)
   */
  async getCurrentSubscription(memberId: string, tenantId: string) {
    return this.prisma.gymMemberSubscription.findFirst({
      where: {
        memberId: memberId,
        tenantId,
      },
      include: {
        gymMembershipPlan: true,
        member: {
          select: {
            id: true,
            firstName: true,
            lastName: true,

            email: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  /**
   * Get gym member's subscription history
   */
  async getSubscriptionHistory(memberId: string, tenantId: string) {
    return this.prisma.gymMemberSubscription.findMany({
      where: {
        memberId: memberId,
        tenantId,
      },
      include: {
        gymMembershipPlan: {
          select: {
            id: true,

            price: true,
            duration: true,
            type: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  /**
   * Renew a member with a plan. The days are added to what they have left.
   */
  async renewMembership(
    memberId: string,
    gymMembershipPlanId: string,
    tenantId: string,
    processedBy: string,
    paymentMethod: string = 'cash',
  ) {
    const subscription = await this.sellPlan(memberId, tenantId, {
      planId: gymMembershipPlanId,
      processedBy,
      paymentMethod,
      describe: (plan) => `Gym membership renewal: ${plan}`,
    });
    return {
      success: true,
      subscription,
      message: `Gym membership renewed successfully. Valid until ${dateText(subscription.endDate)}`,
    };
  }

  /**
   * Move a member to another plan. They keep the days they have left: the new plan is added after them,
   * as a new period, so the first sale stays as it was and tablets see the change.
   */
  async changePlan(
    memberId: string,
    gymMembershipPlanId: string,
    paymentAmount: number,
    paymentMethod: string,
    tenantId: string,
    processedBy: string,
  ) {
    const current = await currentPass(this.prisma, tenantId, memberId);
    if (!current) {
      throw new NotFoundException(
        'No active subscription found for this gym member',
      );
    }
    if (current.gymMembershipPlanId === gymMembershipPlanId) {
      throw new BadRequestException('Member is already on this plan');
    }
    const subscription = await this.sellPlan(memberId, tenantId, {
      planId: gymMembershipPlanId,
      processedBy,
      paymentMethod,
      amount: paymentAmount,
      describe: (plan) => `Plan changed to ${plan}`,
    });
    return {
      success: true,
      subscription,
      message: `Membership plan changed successfully. New plan: ${subscription.gymMembershipPlan.name}, valid until ${dateText(subscription.endDate)}`,
    };
  }

  private async sellPlan(
    memberId: string,
    tenantId: string,
    sale: {
      planId: string;
      processedBy: string;
      paymentMethod: string;
      amount?: number;
      describe: (planName: string) => string;
    },
  ) {
    const member = await this.prisma.user.findFirst({
      where: { id: memberId, tenantId, role: 'CLIENT' },
      include: { gymMemberProfile: { select: { primaryBranchId: true } } },
    });
    if (!member) {
      throw new NotFoundException('Gym member not found');
    }
    return this.prisma.$transaction(async (tx) => {
      await lockMember(tx, memberId);
      const plan = await planOnSale(tx, tenantId, sale.planId);
      const { id } = await sellPass(tx, {
        tenantId,
        memberId,
        branchId: member.gymMemberProfile?.primaryBranchId ?? null,
        planId: plan.id,
        days: plan.duration,
        amount: sale.amount ?? plan.price,
        description: sale.describe(plan.name),
        processedBy: sale.processedBy,
        paymentMethod: sale.paymentMethod,
      });
      return tx.gymMemberSubscription.findUniqueOrThrow({
        where: { id },
        include: {
          gymMembershipPlan: true,
          member: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      });
    });
  }

  /**
   * Cancel gym membership for a member
   */
  async cancelMembership(
    memberId: string,
    tenantId: string,
    processedBy: string,
    cancellationReason?: string,
    cancellationNotes?: string,
  ) {
    const subscription = await this.prisma.$transaction(async (tx) => {
      await lockMember(tx, memberId);
      if (!(await currentPass(tx, tenantId, memberId))) {
        throw new BadRequestException(
          'Subscription is already cancelled or expired',
        );
      }
      const last = await cancelPasses(
        tx,
        tenantId,
        memberId,
        cancellationReason || 'manual_cancellation',
        cancellationNotes,
      );
      return tx.gymMemberSubscription.findUniqueOrThrow({
        where: { id: last!.id },
        include: { gymMembershipPlan: true },
      });
    });
    return {
      success: true,
      subscription,
      message: 'Gym membership cancelled successfully',
    };
  }

  /**
   * Get gym member transactions
   */
  async getMemberTransactions(memberId: string, tenantId: string) {
    return this.prisma.customerTransaction.findMany({
      where: {
        customerId: memberId,
        tenantId,
        businessType: 'gym', // Filter for gym-specific transactions
      },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        processor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });
  }

  /**
   * Get gym subscription statistics for tenant
   * Counts people, not periods bought
   */
  async getSubscriptionStats(tenantId: string) {
    const members = await memberStandings(this.prisma, tenantId);
    const count = (standing: MemberStanding['standing']) =>
      members.filter((m) => m.standing === standing).length;
    return {
      total: members.length,
      active: count('ACTIVE'),
      expired: count('EXPIRED'),
      cancelled: count('CANCELLED'),
      expiring: endingSoon(members, 7).length,
    };
  }

  /**
   * Get count of expiring subscriptions
   */
  async getExpiringCount(tenantId: string, daysBefore: number = 7) {
    const count = endingSoon(
      await memberStandings(this.prisma, tenantId),
      daysBefore,
    ).length;

    return { count };
  }

  /**
   * Get detailed list of expiring subscriptions
   */
  async getExpiringSubscriptions(
    tenantId: string,
    daysBefore: number = 7,
    page: number = 1,
    limit: number = 50,
  ) {
    const ending = endingSoon(
      await memberStandings(this.prisma, tenantId),
      daysBefore,
    );
    const totalCount = ending.length;
    const skip = (page - 1) * limit;

    const subscriptions = await this.prisma.gymMemberSubscription.findMany({
        where: {
          id: { in: ending.slice(skip, skip + limit).map((m) => m.period.id) },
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
        },
        orderBy: [{ endDate: 'asc' }, { memberId: 'asc' }], // Most urgent first
      });

    // Calculate urgency and days until expiry for each subscription
    const enrichedSubscriptions = subscriptions.map((subscription) => {
      const daysUntilExpiry = daysLeft(subscription.endDate);

      let urgency: 'critical' | 'high' | 'medium';
      if (daysUntilExpiry <= 1) {
        urgency = 'critical';
      } else if (daysUntilExpiry <= 3) {
        urgency = 'high';
      } else {
        urgency = 'medium';
      }

      return {
        id: subscription.id,
        customerId: subscription.memberId,
        gymMembershipPlanId: subscription.gymMembershipPlanId,
        tenantId: subscription.tenantId,
        status: subscription.status,
        startDate: subscription.startDate.toISOString(),
        endDate: subscription.endDate.toISOString(),
        price: subscription.price,
        daysUntilExpiry,
        memberName:
          `${subscription.member.firstName} ${subscription.member.lastName}`.trim(),
        isExpired: daysUntilExpiry < 0,
        urgency,
        customer: {
          id: subscription.member.id,
          firstName: subscription.member.firstName,
          lastName: subscription.member.lastName,
          email: subscription.member.email,
          phoneNumber: subscription.member.phoneNumber,
          photoUrl: subscription.member.photoUrl,
        },
        gymMembershipPlan: subscription.gymMembershipPlan,
        tenant: subscription.tenant,
      };
    });

    // Calculate summary statistics
    const critical = enrichedSubscriptions.filter(
      (s) => s.urgency === 'critical',
    ).length;
    const high = enrichedSubscriptions.filter(
      (s) => s.urgency === 'high',
    ).length;
    const medium = enrichedSubscriptions.filter(
      (s) => s.urgency === 'medium',
    ).length;

    const pages = Math.ceil(totalCount / limit);
    const hasNext = page < pages;
    const hasPrev = page > 1;

    return {
      subscriptions: enrichedSubscriptions,
      pagination: {
        page,
        limit,
        total: totalCount,
        pages,
        hasNext,
        hasPrev,
      },
      summary: {
        totalExpiring: totalCount,
        daysBefore,
        critical,
        high,
        medium,
      },
    };
  }
}
