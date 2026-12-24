import { Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { visibleBranches, type Caller } from '../access/hours.service';
import { resolvePlaceConfig } from '../place-types/place-types';
import { describeChanges, type Change } from './tablet-changes';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Tablets sync every 30 seconds. Shorter gaps are a weak line, not a problem. */
export const BEHIND_AFTER_MS = 5 * MINUTE;
/** Longer than this it is put away or replaced: no warning any more. */
export const UNUSED_AFTER_MS = 7 * DAY;
/** Tablets keep taps this long (sync-history), and get corrections for a day more. */
const TAP_DAYS = 31;

export interface TabletBehind {
  id: string;
  name: string;
  branchName: string;
  lastSyncAt: string;
  /** null = not used for a week: nothing to warn about. */
  missing: { total: number; text: string } | null;
}

@Injectable()
export class TabletsBehindService {
  constructor(private prisma: PrismaService) {}

  /** Everything up to `serverTime` was sent. A problem here must never stop a sync. */
  async synced(terminalId: string, serverTime: number): Promise<void> {
    await this.prisma.terminal
      .updateMany({ where: { id: terminalId }, data: { lastSyncAt: new Date(serverTime) } })
      .catch(() => undefined);
  }

  /** Tablets of the caller's branches that have not synced and miss something. Up to date ones are left out. */
  async list(caller: Caller & { tenantId: string }): Promise<TabletBehind[]> {
    const { tenantId } = caller;
    const now = Date.now();
    const branches = await visibleBranches(this.prisma, caller, tenantId);
    const tablets = await this.prisma.terminal.findMany({
      where: {
        gymId: { in: branches.map((b) => b.id) },
        gym: { tenantId },
        isActive: true,
        removedAt: null,
        lastSyncAt: { lte: new Date(now - BEHIND_AFTER_MS) },
      },
      select: { id: true, name: true, gymId: true, lastSyncAt: true },
      orderBy: { lastSyncAt: 'desc' },
    });

    const out: TabletBehind[] = [];
    for (const t of tablets) {
      const since = t.lastSyncAt!;
      const changes = now - since.getTime() >= UNUSED_AFTER_MS ? null : await this.changes(tenantId, t.gymId, t.id, since);
      if (changes?.length === 0) continue;
      out.push({
        id: t.id,
        name: t.name,
        branchName: branches.find((b) => b.id === t.gymId)!.name,
        lastSyncAt: since.toISOString(),
        missing: changes && { total: changes.length, text: describeChanges(changes) },
      });
    }
    return out;
  }

  /**
   * What a tablet of this branch would get now. One per person and kind, however often it changed. Only by
   * fields a tablet is sent (`tabletChangedAt`), and only of its own branch: a manager reads this.
   */
  private async changes(tenantId: string, branchId: string, terminalId: string, since: Date): Promise<Change[]> {
    const later = { gt: since };
    const [tenant, mainBranch] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { placeType: true, featureOverrides: true, crossBranchAccessEnabled: true, tabletChangedAt: true },
      }),
      // Someone without a branch belongs to the main one, as in sync-pull.
      this.prisma.branch.findFirst({ where: { tenantId, deletedAt: null }, orderBy: [{ isMainBranch: 'desc' }, { createdAt: 'asc' }], select: { id: true } }),
    ]);
    const { features } = resolvePlaceConfig(tenant.placeType, tenant.featureOverrides);
    const here: Prisma.GymMemberProfileWhereInput = {
      tenantId,
      role: 'GYM_MEMBER',
      user: { role: Role.CLIENT },
      OR: [
        { primaryBranchId: branchId },
        ...(mainBranch?.id === branchId ? [{ primaryBranchId: null }] : []),
        ...(tenant.crossBranchAccessEnabled
          ? [{ accessLevel: 'ALL_BRANCHES' as const }, { profileMetadata: { path: ['allowedBranchIds'], array_contains: branchId } }]
          : []),
      ],
    };
    const name = { select: { firstName: true } } as const;

    const [people, cards, stock, passes, payments, times, staff, activities, plans, branch] = await Promise.all([
      this.prisma.gymMemberProfile.findMany({
        where: {
          AND: [
            here,
            {
              OR: [
                { createdAt: later, deletedAt: null, user: { deletedAt: null } },
                { createdAt: { lte: since }, OR: [{ tabletChangedAt: later }, { user: { tabletChangedAt: later } }] },
              ],
            },
          ],
        },
        select: { createdAt: true, user: name },
      }),
      this.prisma.card.findMany({ where: { gymId: branchId, updatedAt: later }, select: { uid: true, member: name } }),
      this.prisma.inventoryCard.findMany({ where: { allocatedGymId: branchId, updatedAt: later }, select: { uid: true } }),
      this.prisma.gymMemberSubscription.findMany({
        where: { tenantId, OR: [{ createdAt: later }, { tabletChangedAt: later }], member: { gymMemberProfile: here } },
        distinct: ['memberId'],
        select: { memberId: true, member: name },
      }),
      this.prisma.memberPayment.findMany({
        where: { tenantId, branchId, createdAt: later, OR: [{ terminalId: null }, { terminalId: { not: terminalId } }] },
        distinct: ['memberId'],
        select: { memberId: true },
      }),
      this.prisma.eventCorrection.findMany({
        where: { tenantId, branchId, createdAt: later, date: { gte: new Date(Date.now() - TAP_DAYS * DAY).toISOString().slice(0, 10) } },
        distinct: ['memberId'],
        select: { member: name },
      }),
      this.prisma.user.findMany({
        where: {
          tenantId,
          role: { in: [Role.OWNER, Role.MANAGER, Role.STAFF, Role.ACCOUNTANT] },
          OR: [{ staffPinChangedAt: later }, { createdAt: later, kioskPinHash: { not: null } }],
        },
        select: { firstName: true },
      }),
      features.activities || features.staffHours
        ? this.prisma.activity.findMany({ where: { tenantId, updatedAt: later }, select: { createdById: true, createdAt: true, updatedAt: true } })
        : ([] as { createdById: string | null; createdAt: Date; updatedAt: Date }[]),
      features.plans ? this.prisma.gymMembershipPlan.count({ where: { tenantId, updatedAt: later } }) : 0,
      this.prisma.branch.count({ where: { id: branchId, tabletChangedAt: later } }),
    ]);

    const cardOf = new Map<string, string | null>(stock.map((c) => [c.uid, null]));
    for (const c of cards) cardOf.set(c.uid, c.member?.firstName ?? null);
    const passOf = new Map<string, string | null>(payments.map((p) => [p.memberId, null]));
    for (const p of passes) passOf.set(p.memberId, p.member.firstName);
    // The ones every place starts with are made by the first sync itself.
    const byHand = activities.some((a) => a.createdById || a.updatedAt.getTime() - a.createdAt.getTime() > 1_000);

    return [
      ...people.map((p): Change => ({ kind: 'person', name: p.user.firstName, isNew: p.createdAt > since })),
      ...[...cardOf.values()].map((n): Change => ({ kind: 'card', name: n })),
      ...[...passOf.values()].map((n): Change => ({ kind: 'pass', name: n })),
      ...times.map((t): Change => ({ kind: 'time', name: t.member.firstName })),
      ...staff.map((s): Change => ({ kind: 'staff', name: s.firstName })),
      ...(byHand ? [{ kind: 'setting', name: 'activities' } as const] : []),
      ...(plans ? [{ kind: 'setting', name: 'plans' } as const] : []),
      ...(branch ? [{ kind: 'setting', name: 'branch details' } as const] : []),
      ...(tenant.tabletChangedAt && tenant.tabletChangedAt > since ? [{ kind: 'setting', name: 'place settings' } as const] : []),
    ];
  }
}
