import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { localDateOf } from '../../access/hours-report';
import { addDays, manilaDays, passDate } from '../passes/pass-dates';
import {
  memberStandings,
  type MemberStanding,
} from '../passes/member-standing';
import { AnalyticsQueryDto, TimePeriod } from './dto/analytics-query.dto';
import {
  RevenueMetricsDto,
  BranchPerformanceDto,
  MemberGrowthStatsDto,
  OwnerInsightsDto,
  RevenueByPlanDto,
  RevenueByBranchDto,
  RevenueTimelineDto,
  PaymentMethodBreakdownDto,
  MemberTimelineDto,
  TopPerformingPlanDto,
  PeakPeriodDto,
  RevenueForecastDto,
} from './dto/analytics-response.dto';

/** From `start` up to, not including, `end`. */
interface Range {
  start: Date;
  end: Date;
}

/** Money the place received: a payment for a pass, or a walk-in. */
interface Payment {
  amount: number;
  at: Date;
  method: string;
  branchId: string | null;
  branchName: string | null;
  walkIn: boolean;
  /** Not for walk-ins. */
  memberId?: string;
  plan?: { id: string; name: string };
}

const sum = (payments: Payment[]) =>
  payments.reduce((total, p) => total + p.amount, 0);

const percent = (part: number, whole: number) =>
  whole > 0 ? (part / whole) * 100 : 0;

function groupBy<T>(
  items: T[],
  key: (item: T) => string | undefined,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === undefined) continue;
    const list = groups.get(k);
    if (list) list.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/**
 * What the place earned. Every figure is built from the same list of real payments, on the day they
 * were paid, so the parts always add up to the total. Days, weeks and months are Manila ones.
 */
@Injectable()
export class GymAnalyticsService {
  constructor(private prisma: PrismaService) {}

  private rangeOf(query: AnalyticsQueryDto): Range {
    const now = new Date();
    const today = passDate(now); // midnight UTC of the Manila date, so read it with getUTC*
    const year = today.getUTCFullYear();
    const from = (date: Date): Range => ({
      start: manilaDays(date.toISOString().slice(0, 10)).gte!,
      end: now,
    });
    switch (query.period) {
      case TimePeriod.TODAY:
        return from(today);
      case TimePeriod.THIS_WEEK:
        return from(addDays(today, -today.getUTCDay()));
      case TimePeriod.THIS_YEAR:
        return from(new Date(Date.UTC(year, 0, 1)));
      case TimePeriod.CUSTOM: {
        const { gte, lt } = manilaDays(query.startDate, query.endDate);
        return {
          start: gte ?? from(new Date(Date.UTC(year, 0, 1))).start,
          end: lt ?? now,
        };
      }
      default:
        return from(new Date(Date.UTC(year, today.getUTCMonth(), 1)));
    }
  }

  /** The same length of time, just before. */
  private before({ start, end }: Range): Range {
    return {
      start: new Date(start.getTime() - (end.getTime() - start.getTime())),
      end: start,
    };
  }

  /** The range as first and last calendar date, for columns that hold a date without a time. */
  private dates({ start, end }: Range): { gte: Date; lte: Date } {
    return { gte: passDate(start), lte: passDate(end.getTime() - 1) };
  }

  private async payments(
    tenantId: string,
    { start, end }: Range,
    branchId?: string,
  ): Promise<Payment[]> {
    const [passes, walkIns] = await Promise.all([
      this.prisma.customerTransaction.findMany({
        where: {
          tenantId,
          status: 'COMPLETED',
          transactionType: 'PAYMENT',
          createdAt: { gte: start, lt: end },
          ...(branchId && { gymMemberSubscription: { branchId } }),
        },
        select: {
          amount: true,
          createdAt: true,
          paymentMethod: true,
          customerId: true,
          gymMemberSubscription: {
            select: {
              branch: { select: { id: true, name: true } },
              gymMembershipPlan: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.dailyEntry.findMany({
        where: {
          gym: { tenantId },
          status: 'RECORDED',
          occurredAt: { gte: start, lt: end },
          ...(branchId && { gymId: branchId }),
        },
        select: {
          amount: true,
          occurredAt: true,
          gym: { select: { id: true, name: true } },
        },
      }),
    ]);
    return [
      ...passes.map(
        (t): Payment => ({
          amount: t.amount.toNumber(),
          at: t.createdAt,
          method: t.paymentMethod || 'cash',
          branchId: t.gymMemberSubscription?.branch?.id ?? null,
          branchName: t.gymMemberSubscription?.branch?.name ?? null,
          walkIn: false,
          memberId: t.customerId,
          plan: t.gymMemberSubscription?.gymMembershipPlan,
        }),
      ),
      ...walkIns.map(
        (e): Payment => ({
          amount: e.amount,
          at: e.occurredAt,
          method: 'cash', // tablets only take cash
          branchId: e.gym.id,
          branchName: e.gym.name,
          walkIn: true,
        }),
      ),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  /** People, not periods bought. With a location: those whose pass is from there. */
  private async members(
    tenantId: string,
    branchId?: string,
  ): Promise<MemberStanding[]> {
    const all = await memberStandings(this.prisma, tenantId);
    return branchId ? all.filter((m) => m.period.branchId === branchId) : all;
  }

  private countStandings(members: MemberStanding[], range: Range) {
    const count = (s: MemberStanding['standing']) =>
      members.filter((m) => m.standing === s).length;
    const joined = ({ gte, lte }: { gte: Date; lte: Date }) =>
      members.filter((m) => m.since >= gte && m.since <= lte).length;
    return {
      total: members.length,
      active: count('ACTIVE'),
      expired: count('EXPIRED'),
      cancelled: count('CANCELLED'),
      joined: joined(this.dates(range)),
      joinedBefore: joined(this.dates(this.before(range))),
    };
  }

  async getRevenueMetrics(
    tenantId: string,
    query: AnalyticsQueryDto,
  ): Promise<RevenueMetricsDto> {
    const range = this.rangeOf(query);
    const [payments, previous, members] = await Promise.all([
      this.payments(tenantId, range, query.branchId),
      this.payments(tenantId, this.before(range), query.branchId),
      this.members(tenantId, query.branchId),
    ]);
    const active = members.filter((m) => m.standing === 'ACTIVE').length;
    const walkIns = payments.filter((p) => p.walkIn);

    const result = new RevenueMetricsDto();
    result.totalRevenue = sum(payments);
    result.previousPeriodRevenue = sum(previous);
    result.growthAmount = result.totalRevenue - result.previousPeriodRevenue;
    result.growthRate = percent(
      result.growthAmount,
      result.previousPeriodRevenue,
    );
    result.averageRevenuePerMember =
      active > 0 ? result.totalRevenue / active : 0;
    result.dailyRevenue = sum(walkIns);
    result.subscriptionRevenue = result.totalRevenue - result.dailyRevenue;
    result.dailyEntryCount = walkIns.length;
    result.revenueByPlan = this.byPlan(payments);
    result.revenueByBranch = this.byBranch(payments);
    result.revenueTimeline = this.timeline(payments);
    result.paymentMethodBreakdown = this.byMethod(payments);
    return result;
  }

  private byPlan(payments: Payment[]): RevenueByPlanDto[] {
    const sold = payments.filter((p) => p.plan);
    const total = sum(sold);
    return [...groupBy(sold, (p) => p.plan?.id)]
      .map(([planId, list]) => ({
        planId,
        planName: list[0].plan!.name,
        revenue: sum(list),
        memberCount: new Set(list.map((p) => p.memberId)).size,
        percentage: percent(sum(list), total),
      }))
      .sort((a, b) => b.revenue - a.revenue);
  }

  private byBranch(payments: Payment[]): RevenueByBranchDto[] {
    return [...groupBy(payments, (p) => p.branchId ?? 'unassigned')]
      .map(([branchId, list]) => {
        const passes = list.filter((p) => !p.walkIn);
        const memberCount = new Set(passes.map((p) => p.memberId)).size;
        return {
          branchId,
          branchName: list[0].branchName ?? 'No location',
          revenue: sum(list),
          memberCount,
          averageRevenuePerMember:
            memberCount > 0 ? sum(passes) / memberCount : 0,
        };
      })
      .sort((a, b) => b.revenue - a.revenue);
  }

  private timeline(payments: Payment[]): RevenueTimelineDto[] {
    return [...groupBy(payments, (p) => localDateOf(p.at))].map(
      ([date, list]) => ({
        date,
        revenue: sum(list),
        transactionCount: list.length,
      }),
    );
  }

  private byMethod(payments: Payment[]): PaymentMethodBreakdownDto[] {
    const total = sum(payments);
    return [...groupBy(payments, (p) => p.method)].map(([method, list]) => ({
      method,
      amount: sum(list),
      count: list.length,
      percentage: percent(sum(list), total),
    }));
  }

  async getBranchPerformance(
    tenantId: string,
    query: AnalyticsQueryDto,
  ): Promise<BranchPerformanceDto[]> {
    const range = this.rangeOf(query);
    const [branches, payments, members] = await Promise.all([
      this.prisma.branch.findMany({
        where: { tenantId, deletedAt: null },
        select: { id: true, name: true },
      }),
      this.payments(tenantId, range),
      this.members(tenantId),
    ]);
    return branches
      .map((branch) => {
        const c = this.countStandings(
          members.filter((m) => m.period.branchId === branch.id),
          range,
        );
        const totalRevenue = sum(
          payments.filter((p) => p.branchId === branch.id),
        );
        return {
          branchId: branch.id,
          branchName: branch.name,
          totalMembers: c.total,
          activeMembers: c.active,
          expiredMembers: c.expired,
          newMembersThisPeriod: c.joined,
          totalRevenue,
          averageRevenuePerMember: c.active > 0 ? totalRevenue / c.active : 0,
          activeSubscriptionRate: percent(c.active, c.total),
          memberGrowthRate: percent(c.joined - c.joinedBefore, c.joinedBefore),
          retentionRate: percent(c.active, c.total),
          rank: 0,
        };
      })
      .sort((a, b) => b.totalRevenue - a.totalRevenue)
      .map((p, index) => ({ ...p, rank: index + 1 }));
  }

  async getMemberGrowthStats(
    tenantId: string,
    query: AnalyticsQueryDto,
  ): Promise<MemberGrowthStatsDto> {
    const range = this.rangeOf(query);
    const [members, received] = await Promise.all([
      this.members(tenantId, query.branchId),
      this.prisma.customerTransaction.aggregate({
        where: {
          tenantId,
          status: 'COMPLETED',
          transactionType: 'PAYMENT',
          gymMemberSubscription: query.branchId
            ? { branchId: query.branchId }
            : { isNot: null },
        },
        _sum: { amount: true },
      }),
    ]);
    const c = this.countStandings(members, range);
    const churnedMembers = c.expired + c.cancelled;
    const { gte, lte } = this.dates(range);
    const earlier = members.filter((m) => m.since < gte).length;
    const joined = members.filter((m) => m.since >= gte && m.since <= lte);
    const timeline: MemberTimelineDto[] = [
      ...groupBy(joined, (m) => m.since.toISOString().slice(0, 10)),
    ]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, list]) => {
        const day = this.countStandings(list, range);
        return {
          date,
          newMembers: list.length,
          activeMembers: day.active,
          expiredMembers: day.expired,
          cancelledMembers: day.cancelled,
        };
      });
    return {
      totalMembers: c.total,
      activeMembers: c.active,
      expiredMembers: c.expired,
      cancelledMembers: c.cancelled,
      newMembers: c.joined,
      churnedMembers,
      churnRate: percent(churnedMembers, c.total),
      growthRate: percent(c.joined, earlier),
      retentionRate: percent(c.active, c.total),
      memberLifetimeValue:
        c.total > 0 ? (received._sum.amount?.toNumber() ?? 0) / c.total : 0,
      timeline,
    };
  }

  async getOwnerInsights(
    tenantId: string,
    query: AnalyticsQueryDto,
  ): Promise<OwnerInsightsDto> {
    const range = this.rangeOf(query);
    const today = passDate();
    const [payments, periods] = await Promise.all([
      this.payments(tenantId, range, query.branchId),
      this.prisma.gymMemberSubscription.findMany({
        where: {
          tenantId,
          status: { not: 'CANCELLED' },
          ...(query.branchId && { branchId: query.branchId }),
        },
        select: {
          memberId: true,
          startDate: true,
          endDate: true,
          price: true,
        },
      }),
    ]);
    const passes = payments.filter((p) => !p.walkIn);
    const { gte, lte } = this.dates(range);

    // Sold in the period: what was paid against what the passes cost.
    const expected = periods
      .filter((p) => p.startDate >= gte && p.startDate <= lte)
      .reduce((total, p) => total + p.price.toNumber(), 0);
    const current = periods.filter(
      (p) => p.endDate >= today && p.price.toNumber() > 0,
    );
    // Of the passes that ran out in the period, how many were followed by another one.
    const ended = periods.filter(
      (p) => p.endDate >= gte && p.endDate <= lte && p.endDate <= today,
    );
    const byMember = groupBy(periods, (p) => p.memberId);
    const renewed = ended.filter((p) =>
      byMember.get(p.memberId)?.some((other) => other.endDate > p.endDate),
    );

    return {
      collectionRate: Math.min(100, percent(sum(passes), expected)),
      averageSubscriptionValue:
        current.length > 0
          ? current.reduce((t, p) => t + p.price.toNumber(), 0) / current.length
          : 0,
      subscriptionRenewalRate: percent(renewed.length, ended.length),
      topPerformingPlans: this.topPlans(passes),
      peakSignupPeriods: this.peakPeriods(passes),
      revenueForecasts: this.forecasts(current),
    };
  }

  private topPlans(passes: Payment[]): TopPerformingPlanDto[] {
    return [...groupBy(passes, (p) => p.plan?.id)]
      .map(([planId, list]) => ({
        planId,
        planName: list[0].plan!.name,
        revenue: sum(list),
        memberCount: new Set(list.map((p) => p.memberId)).size,
        renewalRate: 0,
        averageValue: sum(list) / list.length,
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
  }

  private peakPeriods(passes: Payment[]): PeakPeriodDto[] {
    const top = (
      type: 'day_of_week' | 'day_of_month',
      name: (date: Date) => string,
    ): PeakPeriodDto[] =>
      [...groupBy(passes, (p) => name(passDate(p.at)))]
        .map(([period, list]) => ({
          period,
          signupCount: list.length,
          revenue: sum(list),
          type,
        }))
        .sort((a, b) => b.signupCount - a.signupCount)
        .slice(0, 3);
    return [
      ...top('day_of_week', (d) =>
        d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }),
      ),
      ...top('day_of_month', (d) => `Day ${d.getUTCDate()}`),
    ];
  }

  /** What comes in if everyone renews for the same price on the day their pass ends. */
  private forecasts(
    current: { endDate: Date; price: { toNumber(): number } }[],
  ): RevenueForecastDto[] {
    return [...groupBy(current, (p) => p.endDate.toISOString().slice(0, 10))]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, 30)
      .map(([date, list]) => ({
        date,
        forecastedRevenue: list.reduce((t, p) => t + p.price.toNumber(), 0),
        activeSubscriptions: list.length,
        confidenceLevel: 85,
      }));
  }
}
