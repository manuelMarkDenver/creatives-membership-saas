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

/** offline = not connected; unused = not for a week; new = never paired; off = turned off by a platform admin. */
export type DeviceState = 'connected' | 'offline' | 'unused' | 'new' | 'off';

export interface Device {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  state: DeviceState;
  /** When it was last here. While it is not connected, taps made since then can still be only on the device. */
  lastSyncAt: string | null;
  /** Changes made on the website that an offline one doesn't have. */
  missing: { total: number; text: string } | null;
}

/** For the platform admin, to contact the owner. */
export interface AwayDevice extends Pick<Device, 'id' | 'name' | 'branchName' | 'state'> {
  lastSyncAt: string;
  placeId: string;
  placeName: string;
  owner: { name: string; email: string | null; phone: string | null } | null;
}

const PICK = { id: true, name: true, gymId: true, isActive: true, lastSyncAt: true, lastSeenAt: true } as const;
type Row = { isActive: boolean; lastSyncAt: Date | null; lastSeenAt: Date | null };

/** Devices away since before lastSyncAt was kept only have lastSeenAt. */
const lastHere = (t: Row) => t.lastSyncAt ?? t.lastSeenAt;

function stateOf(t: Row, now: number): DeviceState {
  if (!t.isActive) return 'off';
  const last = lastHere(t);
  if (!last) return 'new';
  const away = now - last.getTime();
  return away < BEHIND_AFTER_MS ? 'connected' : away < UNUSED_AFTER_MS ? 'offline' : 'unused';
}

@Injectable()
export class DevicesService {
  constructor(private prisma: PrismaService) {}

  /** Everything up to `serverTime` was sent. A problem here must never stop a sync. */
  async synced(terminalId: string, serverTime: number): Promise<void> {
    await this.prisma.terminal
      .updateMany({ where: { id: terminalId }, data: { lastSyncAt: new Date(serverTime) } })
      .catch(() => undefined);
  }

  /** The devices of the caller's branches. An accountant needs to know that taps may be missing, not what changed. */
  async list(caller: Caller & { tenantId: string }): Promise<Device[]> {
    const { tenantId } = caller;
    const now = Date.now();
    const branches = await visibleBranches(this.prisma, caller, tenantId);
    const rows = await this.prisma.terminal.findMany({
      where: { gymId: { in: branches.map((b) => b.id) }, gym: { tenantId }, removedAt: null },
      select: PICK,
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
    });
    return Promise.all(
      rows.map(async (t) => {
        const state = stateOf(t, now);
        // Without lastSyncAt it isn't known what the device has.
        const changes =
          state === 'offline' && t.lastSyncAt && caller.role !== Role.ACCOUNTANT
            ? await this.changes(tenantId, t.gymId, t.id, t.lastSyncAt)
            : [];
        return {
          id: t.id,
          name: t.name,
          branchId: t.gymId,
          branchName: branches.find((b) => b.id === t.gymId)!.name,
          state,
          lastSyncAt: lastHere(t)?.toISOString() ?? null,
          missing: changes.length ? { total: changes.length, text: describeChanges(changes) } : null,
        };
      }),
    );
  }

  /** Not connected at any real place, the latest first. Platform admins only. */
  async away(): Promise<AwayDevice[]> {
    const now = Date.now();
    const rows = await this.prisma.terminal.findMany({
      where: { isActive: true, removedAt: null, gym: { deletedAt: null, tenant: { isDemo: false, status: { notIn: ['SUSPENDED', 'CANCELLED'] } } } },
      select: {
        ...PICK,
        gym: {
          select: {
            name: true,
            tenant: {
              select: {
                id: true,
                name: true,
                users: {
                  where: { role: Role.OWNER, deletedAt: null },
                  orderBy: { createdAt: 'asc' },
                  take: 1,
                  select: { firstName: true, lastName: true, email: true, phoneNumber: true },
                },
              },
            },
          },
        },
      },
    });
    return rows
      .map((t) => ({ t, state: stateOf(t, now) }))
      .filter(({ state }) => state === 'offline' || state === 'unused')
      .sort((a, b) => lastHere(b.t)!.getTime() - lastHere(a.t)!.getTime())
      .map(({ t, state }) => {
        const { tenant } = t.gym;
        const [o] = tenant.users;
        return {
          id: t.id,
          name: t.name,
          branchName: t.gym.name,
          state,
          lastSyncAt: lastHere(t)!.toISOString(),
          placeId: tenant.id,
          placeName: tenant.name,
          owner: o ? { name: `${o.firstName} ${o.lastName}`.trim(), email: o.email, phone: o.phoneNumber || null } : null,
        };
      });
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
