import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ensureDefaultActivities, ensureStaffBreaks, hasStaffBreaks } from '../activities/activity-defaults';
import {
  AccessScope,
  CardStatus,
  CardType,
  DEFAULT_POLICY,
  PullResult,
  SyncActivity,
  SyncCard,
  SyncMember,
  SyncPayment,
  SyncPlan,
  SyncStaff,
  SyncStaffActivity,
} from './sync.types';
import { endOfPassDate } from '../gym/passes/pass-dates';
import { memberStandings } from '../gym/passes/member-standing';
import { placeBilling } from '../billing/place-stop';
import { localPhone } from '../../common/utils/ph-phone';
import { resolvePlaceConfig, type PlaceConfig } from '../place-types/place-types';

const DAY_MS = 24 * 60 * 60 * 1000;
// Re-send rows changed slightly before the cursor: guards against clock skew between
// app instances and the database. Duplicates are harmless (the device upserts).
const CURSOR_OVERLAP_MS = 5_000;
const STAFF_ROLES = ['OWNER', 'MANAGER', 'STAFF'] as const;

export function encodeCursor(serverTimeMs: number): string {
  return Buffer.from(JSON.stringify({ v: 1, t: serverTimeMs })).toString('base64url');
}

export function decodeCursor(cursor: string | null | undefined): number | null {
  if (!cursor) return null;
  try {
    const d = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    return d?.v === 1 && typeof d.t === 'number' ? d.t : null;
  } catch {
    return null;
  }
}

const ms = (d: Date | null | undefined) => (d ? d.getTime() : 0);

@Injectable()
export class SyncPullService {
  private readonly logger = new Logger(SyncPullService.name);

  constructor(private prisma: PrismaService) {}

  /**
   * Everything in the terminal's tenant changed since `cursor` (null = full snapshot).
   * v1 returns one page: a small gym's whole dataset fits comfortably.
   */
  async pull(tenantId: string, cursor: string | null): Promise<PullResult> {
    const serverTime = Date.now();
    const sinceMs = decodeCursor(cursor);
    const full = sinceMs === null;
    const since = full ? undefined : new Date(sinceMs - CURSOR_OVERLAP_MS);

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { crossBranchAccessEnabled: true, placeType: true, featureOverrides: true, tabletPhotosEnabled: true },
    });
    const crossBranchEnabled = !!tenant?.crossBranchAccessEnabled;
    const placeType = resolvePlaceConfig(tenant?.placeType, tenant?.featureOverrides);

    const allBranches = await this.prisma.branch.findMany({
      where: { tenantId },
      select: { id: true, name: true, dailyWalkInAmount: true, isMainBranch: true, deletedAt: true, updatedAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const branchIds = allBranches.map((b) => b.id);
    const fallbackBranchId =
      allBranches.find((b) => b.isMainBranch && !b.deletedAt)?.id ??
      allBranches.find((b) => !b.deletedAt)?.id ??
      '';

    const branches = allBranches
      .filter((b) => !b.deletedAt && (full || b.updatedAt > since!))
      .map((b) => ({
        id: b.id,
        tenantId,
        name: b.name,
        // Stored in whole pesos; the app works in centavos.
        dailyWalkInAmountCents: b.dailyWalkInAmount * 100,
      }));

    const [members, ownCards, testCards, payments, staff, activities, plans, frozenMemberIds, billing] = await Promise.all([
      this.members(tenantId, since, fallbackBranchId, crossBranchEnabled),
      this.cards(tenantId, branchIds, since),
      this.testCards(tenantId, fallbackBranchId),
      this.payments(tenantId, since, fallbackBranchId),
      this.staff(tenantId, since),
      this.activities(tenantId, placeType),
      this.plans(tenantId),
      this.frozen(tenantId),
      this.billing(tenantId, serverTime),
    ]);

    return {
      serverTime,
      nextCursor: encodeCursor(serverTime),
      hasMore: false,
      changes: {
        branches,
        staff,
        members,
        cards: [...ownCards.filter((c) => !testCards.some((t) => t.uid === c.uid)), ...testCards],
        payments,
        // Switched off: no buttons, on tablets of any version. They come back when it is switched on.
        activities: placeType.features.activities ? activities.custom : [],
        staffActivities: activities.staff,
        activityDefaults: activities.defaults,
        plans,
        frozenMemberIds,
      },
      // Sent on every pull so turning the add-on on or off reaches devices on their next sync.
      policy: { ...DEFAULT_POLICY, crossBranchEnabled, ignoreExpiry: !placeType.features.expiry },
      // Words, features and billing of the kind of place, on every pull (tablets before 0.1.27 ignore it).
      placeType,
      showPhotos: tenant?.tabletPhotosEnabled ?? true,
      // Also after the plan ended, so a tablet learns about a payment. Older tablets ignore it.
      placeBilling: billing,
    };
  }

  /** undefined leaves the field out: a billing problem must never stop a sync. */
  private async billing(tenantId: string, now: number) {
    try {
      return await placeBilling(this.prisma, tenantId, new Date(now));
    } catch (err) {
      this.logger.error(`Sync pull without billing for tenant ${tenantId}: ${(err as Error).message}`);
      return undefined;
    }
  }

  private async members(
    tenantId: string,
    since: Date | undefined,
    fallbackBranchId: string,
    crossBranchEnabled: boolean,
  ): Promise<SyncMember[]> {
    const profiles = await this.prisma.gymMemberProfile.findMany({
      where: {
        tenantId,
        role: 'GYM_MEMBER',
        // Owners and staff can have a member profile too; only real members (CLIENT users) go to devices.
        user: { role: 'CLIENT' },
        // A full snapshot skips deleted members; an incremental one sends them as disabled.
        ...(since
          ? { OR: [{ updatedAt: { gt: since } }, { user: { updatedAt: { gt: since } } }] }
          : { deletedAt: null }),
      },
      include: { user: { select: { firstName: true, lastName: true, phoneNumber: true, updatedAt: true, deletedAt: true } } },
    });

    return profiles.map((p) => {
      const meta = (p.profileMetadata ?? {}) as Record<string, unknown>;
      const allowed = Array.isArray(meta.allowedBranchIds)
        ? (meta.allowedBranchIds as unknown[]).filter((x): x is string => typeof x === 'string')
        : [];
      // Without the cross-branch add-on every member is home-branch only, whatever is stored.
      const scope: AccessScope = !crossBranchEnabled
        ? 'HOME'
        : p.accessLevel === 'ALL_BRANCHES'
          ? 'ALL'
          : p.accessLevel === 'MULTI_BRANCH'
            ? 'SELECTED'
            : 'HOME';
      return {
        id: p.userId,
        tenantId,
        homeBranchId: p.primaryBranchId ?? fallbackBranchId,
        name: `${p.user.firstName} ${p.user.lastName}`.trim(),
        // Tablets look for the text as typed, and people type 0917..., not +63917...
        phone: localPhone(p.user.phoneNumber),
        accessScope: scope,
        allowedBranchIds: scope === 'SELECTED' ? allowed : [],
        disabled: !!p.deletedAt || !!p.user.deletedAt || p.status === 'SUSPENDED',
        createdAt: ms(p.createdAt),
        updatedAt: Math.max(ms(p.updatedAt), ms(p.user.updatedAt)),
        avatar: p.avatar,
        photoVersion: p.photoVersion,
        isStaff: p.isStaff,
        ...(p.flexibleHours && { flexibleHours: true as const }),
      };
    });
  }

  /** Operational cards (Card) win over inventory rows (InventoryCard) for the same uid. */
  private async cards(tenantId: string, branchIds: string[], since: Date | undefined): Promise<SyncCard[]> {
    if (branchIds.length === 0) return [];
    const changedWhere = since ? { updatedAt: { gt: since } } : {};
    const [changedCards, changedInventory] = await Promise.all([
      this.prisma.card.findMany({ where: { gymId: { in: branchIds }, ...changedWhere }, select: { uid: true } }),
      this.prisma.inventoryCard.findMany({ where: { allocatedGymId: { in: branchIds }, ...changedWhere }, select: { uid: true } }),
    ]);
    const uids = [...new Set([...changedCards, ...changedInventory].map((c) => c.uid))];
    if (uids.length === 0) return [];

    const [cardRows, inventoryRows] = await Promise.all([
      this.prisma.card.findMany({ where: { uid: { in: uids } } }),
      this.prisma.inventoryCard.findMany({ where: { uid: { in: uids } } }),
    ]);
    const byUid = new Map<string, SyncCard>();
    for (const inv of inventoryRows) {
      if (!branchIds.includes(inv.allocatedGymId)) continue;
      byUid.set(inv.uid, {
        uid: inv.uid,
        tenantId,
        branchId: inv.allocatedGymId,
        memberId: null,
        status: inv.status as CardStatus,
        type: 'MONTHLY',
        updatedAt: ms(inv.updatedAt),
      });
    }
    for (const c of cardRows) {
      if (!branchIds.includes(c.gymId)) continue;
      const inv = byUid.get(c.uid);
      const status: CardStatus = !c.active ? 'DISABLED' : 'ASSIGNED';
      byUid.set(c.uid, {
        uid: c.uid,
        tenantId,
        branchId: c.gymId,
        memberId: c.memberId ?? null,
        status,
        type: c.type as CardType,
        updatedAt: Math.max(ms(c.updatedAt), inv?.updatedAt ?? 0),
      });
    }
    return [...byUid.values()];
  }

  /** Our own test cards at this place (see TestCard): the whole list on every pull. Customers have none. */
  private async testCards(tenantId: string, branchId: string): Promise<SyncCard[]> {
    const rows = await this.prisma.testCard.findMany({ where: { tenantId } });
    return rows.map((c) => ({
      uid: c.uid,
      tenantId,
      branchId,
      memberId: c.memberId,
      status: c.type === 'MONTHLY' && !c.memberId ? 'AVAILABLE' : 'ASSIGNED',
      type: c.type as CardType,
      updatedAt: ms(c.updatedAt),
    }));
  }

  /**
   * Device-made payments come from the MemberPayment ledger. Subscriptions made in the web admin
   * (no ledger row) are sent as synthetic RENEWALs (plus a VOID when cancelled) so the device's
   * expiry replay matches the server.
   */
  private async payments(tenantId: string, since: Date | undefined, fallbackBranchId: string): Promise<SyncPayment[]> {
    const [ledger, subs] = await Promise.all([
      this.prisma.memberPayment.findMany({ where: { tenantId, ...(since ? { createdAt: { gt: since } } : {}) } }),
      this.prisma.gymMemberSubscription.findMany({ where: { tenantId, ...(since ? { updatedAt: { gt: since } } : {}) } }),
    ]);

    const out: SyncPayment[] = ledger.map((p) => ({
      id: p.id,
      tenantId,
      memberId: p.memberId,
      branchId: p.branchId,
      deviceId: p.terminalId,
      kind: p.kind as 'RENEWAL' | 'VOID',
      durationDays: p.durationDays,
      amountCents: p.amountCents,
      paidAt: ms(p.paidAt),
      voidsPaymentId: p.voidsPaymentId,
      createdBy: p.createdByStaffId,
    }));

    if (subs.length) {
      const linked = await this.prisma.memberPayment.findMany({
        where: { subscriptionId: { in: subs.map((s) => s.id) } },
        select: { id: true, subscriptionId: true },
      });
      const deviceMade = new Map(linked.map((l) => [l.subscriptionId, l.id]));
      const voided = new Set(
        (
          await this.prisma.memberPayment.findMany({
            where: { tenantId, kind: 'VOID', voidsPaymentId: { in: linked.map((l) => l.id) } },
            select: { voidsPaymentId: true },
          })
        ).map((v) => v.voidsPaymentId),
      );
      for (const s of subs) {
        const paymentId = deviceMade.get(s.id);
        // Sold on a tablet: its payment is in the ledger. Only a cancel made on the web is missing there.
        if (paymentId && (s.status !== 'CANCELLED' || voided.has(paymentId))) continue;
        const base = {
          tenantId,
          memberId: s.memberId,
          branchId: s.branchId ?? fallbackBranchId,
          deviceId: null,
          createdBy: null,
        };
        if (!paymentId) out.push({
          ...base,
          id: s.id,
          kind: 'RENEWAL',
          durationDays: Math.max(0, Math.round((ms(s.endDate) - ms(s.startDate)) / DAY_MS)),
          amountCents: Math.round(Number(s.price) * 100),
          // Tablets add the days to this moment, so the pass runs to the end of its end date in Manila.
          paidAt: ms(endOfPassDate(s.startDate)),
          voidsPaymentId: null,
        });
        if (s.status === 'CANCELLED') {
          out.push({
            ...base,
            id: `${s.id}:void`,
            kind: 'VOID',
            durationDays: 0,
            amountCents: 0,
            paidAt: ms(s.cancelledAt ?? s.updatedAt),
            voidsPaymentId: paymentId ?? s.id,
          });
        }
      }
    }
    return out;
  }

  /**
   * The whole lists: IN / OUT, the custom ones and the staff breaks, removed (archived) ones included so
   * the device hides them. Tiny, so no cursor.
   */
  private async activities(
    tenantId: string,
    place: PlaceConfig,
  ): Promise<{ defaults: SyncActivity[]; custom: SyncActivity[]; staff: SyncStaffActivity[] }> {
    await ensureDefaultActivities(this.prisma, tenantId);
    const staffBreaks = hasStaffBreaks(place);
    if (staffBreaks) await ensureStaffBreaks(this.prisma, tenantId, place);
    const rows = await this.prisma.activity.findMany({
      where: { tenantId },
      orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const view = (a: (typeof rows)[number]): SyncActivity => ({
      id: a.id,
      tenantId,
      code: a.code,
      kind: a.kind,
      name: a.name,
      sortOrder: a.sortOrder,
      archived: !!a.archivedAt,
      updatedAt: ms(a.updatedAt),
      pictureVersion: a.pictureVersion,
      icon: a.icon,
      color: a.color,
    });
    const normal = rows.filter((a) => !a.forStaff);
    return {
      defaults: normal.filter((a) => a.kind === 'DEFAULT').map(view),
      custom: normal.filter((a) => a.kind === 'CUSTOM').map(view),
      staff: rows
        .filter((a) => a.forStaff && staffBreaks)
        .map((a) => ({ ...view(a), paid: a.paid, minMinutes: a.minMinutes, maxMinutes: a.maxMinutes })),
    };
  }

  /** Plans on sale, the whole list on every pull (tablets before 0.1.29 ignore it). */
  private async plans(tenantId: string): Promise<SyncPlan[]> {
    const rows = await this.prisma.gymMembershipPlan.findMany({
      where: { tenantId, isActive: true, deletedAt: null },
      orderBy: [{ duration: 'asc' }, { price: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, price: true, duration: true },
    });
    return rows.map((p) => ({
      id: p.id,
      name: p.name,
      priceCents: Math.round(Number(p.price) * 100),
      durationDays: p.duration,
    }));
  }

  /** Their pass reads as voided to a tablet; this says why. The whole list on every pull. */
  private async frozen(tenantId: string): Promise<string[]> {
    return (await memberStandings(this.prisma, tenantId))
      .filter((m) => m.standing === 'FROZEN')
      .map((m) => m.memberId);
  }

  /** Staff who can unlock admin mode on the device: tenant users with a front-desk PIN. */
  private async staff(tenantId: string, since: Date | undefined): Promise<SyncStaff[]> {
    const users = await this.prisma.user.findMany({
      where: {
        tenantId,
        // An accountant has no PIN. Sent as disabled, for a tablet that knew them in another role.
        role: { in: since ? [...STAFF_ROLES, 'ACCOUNTANT'] : [...STAFF_ROLES] },
        // Incremental pulls also send users whose PIN was removed or who were deleted, as disabled.
        ...(since ? { updatedAt: { gt: since } } : { kioskPinHash: { not: null }, deletedAt: null }),
      },
      select: { id: true, firstName: true, lastName: true, role: true, kioskPinHash: true, deletedAt: true },
    });
    return users.map((u) => ({
      id: u.id,
      tenantId,
      name: `${u.firstName} ${u.lastName}`.trim(),
      role: u.role === 'ACCOUNTANT' ? 'STAFF' : (u.role as SyncStaff['role']),
      pinHash: u.role === 'ACCOUNTANT' ? '' : (u.kioskPinHash ?? ''),
      disabled: !!u.deletedAt || !u.kioskPinHash || u.role === 'ACCOUNTANT',
    }));
  }
}
