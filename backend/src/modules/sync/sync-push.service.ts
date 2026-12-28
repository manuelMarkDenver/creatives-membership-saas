import { currentPass, lockMember, planForDays } from '../gym/passes/pass-sales';
import { unfreezePass, voidSale } from '../gym/passes/pass-changes';
import { addDays, nextPassStart } from '../gym/passes/pass-dates';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { leaveReasonOf, localDateOf, localDayStart } from '../access/hours-report';
import { nextCode } from '../access/employee-codes';
import { isAtWork, worksShifts } from '../access/shift-days';
import { createActivity, updateActivity } from '../activities/activities.service';
import { ACTIVITY_COLORS, ACTIVITY_ICONS } from '../activities/activity-looks';
import { finishPendingCard } from '../access/pending-card-tap';
import { toPhPhone } from '../../common/utils/ph-phone';
import { ActivityPayload, ActivitySavedPayload, MAX_PUSH_BATCH, OutboxEvent, PushResult, TapPayload } from './sync.types';

type Tx = Prisma.TransactionClient;
type Ctx = { tenantId: string; terminalId: string };

const DAY_MS = 24 * 60 * 60 * 1000;
const EVENT_TYPES = new Set([
  'TAP',
  'MEMBER_UPSERTED',
  'PAYMENT_RECORDED',
  'CARD_ASSIGNED',
  'CARD_DISABLED',
  'DAILY_ENTRY',
  'ACTIVITY',
  'ACTIVITY_SAVED',
]);

/** A business-rule refusal: recorded, returned in rejected[], never retried by the device. */
class Rejection extends Error {
  constructor(
    readonly code:
      | 'CARD_NOT_AVAILABLE'
      | 'CARD_NOT_IN_BRANCH'
      | 'MEMBER_NOT_FOUND'
      | 'PAYMENT_NOT_FOUND'
      | 'INVALID_EVENT',
    message: string,
  ) {
    super(message);
  }
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Errors caused by the event's own data, which a retry can't fix: a value Prisma can't accept, a value
 * too long, a missing or duplicate related record. P2002 lands here only when no concurrent copy of
 * the event was recorded (checked before this is called).
 */
const BAD_DATA_CODES = new Set(['P2000', 'P2002', 'P2003', 'P2005', 'P2006', 'P2007', 'P2011', 'P2012', 'P2014', 'P2019', 'P2020', 'P2023', 'P2025']);
export function isBadData(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientValidationError) return true;
  if (err instanceof Prisma.PrismaClientKnownRequestError) return BAD_DATA_CODES.has(err.code);
  return err instanceof RangeError || err instanceof TypeError;
}

function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}

function startOfUtcDay(ms: number): Date {
  const d = new Date(ms);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

@Injectable()
export class SyncPushService {
  private readonly logger = new Logger(SyncPushService.name);

  constructor(private prisma: PrismaService) {}

  /**
   * Applies events in order. Idempotent on event id: an event seen before returns its first result.
   * Business-rule failures are rejected (the device stops retrying them). An unexpected error stops
   * the batch; events not listed in accepted[] or rejected[] stay in the device's outbox for retry.
   */
  async push(ctx: Ctx, events: unknown): Promise<PushResult> {
    const result: PushResult = { serverTime: 0, accepted: [], rejected: [] };
    if (!Array.isArray(events)) {
      result.serverTime = Date.now();
      return result;
    }

    // Keep the device's queue order. Its clock can jump (reboot, no network), so sorting by createdAt
    // could put a payment ahead of the member it belongs to.
    const batch = events.slice(0, MAX_PUSH_BATCH).filter(isObj) as OutboxEvent[];

    for (const ev of batch) {
      if (!isStr(ev.id) || ev.id.length > 100) continue; // can't record or answer without a usable id

      const seen = await this.prisma.syncEvent.findUnique({ where: { id: ev.id } });
      if (seen) {
        if (seen.tenantId !== ctx.tenantId) {
          result.rejected.push({ id: ev.id, code: 'INVALID_EVENT', message: 'Event id already used' });
        } else if (seen.status === 'ACCEPTED') {
          result.accepted.push(ev.id);
        } else {
          result.rejected.push({ id: ev.id, code: seen.code ?? 'INVALID_EVENT', message: seen.message ?? '' });
        }
        continue;
      }

      try {
        await this.prisma.$transaction(async (tx) => {
          await this.apply(tx, ctx, ev);
          await tx.syncEvent.create({ data: this.record(ctx, ev, 'ACCEPTED') });
        });
        result.accepted.push(ev.id);
      } catch (err) {
        if (err instanceof Rejection) {
          // MEMBER_NOT_FOUND is not stored, so a later resend (after the member arrives) is judged again.
          if (err.code !== 'MEMBER_NOT_FOUND') await this.recordRejection(ctx, ev, err.code, err.message);
          result.rejected.push({ id: ev.id, code: err.code, message: err.message });
          continue;
        }
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          // A duplicate key can mean a concurrent request recorded this event first. Only trust that if the
          // record is really there; a duplicate key from the change itself must not pass as accepted.
          const winner = await this.prisma.syncEvent.findUnique({ where: { id: ev.id } });
          if (winner && winner.tenantId === ctx.tenantId) {
            if (winner.status === 'ACCEPTED') result.accepted.push(ev.id);
            else result.rejected.push({ id: ev.id, code: winner.code ?? 'INVALID_EVENT', message: winner.message ?? '' });
            continue;
          }
        }
        if (isBadData(err)) {
          // The same data would fail the same way on every retry and hold up the whole queue. Refuse it.
          this.logger.warn(`Sync push refused event ${ev.id} (${ev.type}) as bad data: ${(err as Error).message}`);
          const message = 'The server could not save this change';
          await this.recordRejection(ctx, ev, 'INVALID_EVENT', message);
          result.rejected.push({ id: ev.id, code: 'INVALID_EVENT', message });
          continue;
        }
        // Anything else (database down, timeout) may pass on retry: stop here, the device resends the rest.
        this.logger.error(`Sync push stopped at event ${ev.id} (${ev.type}): ${(err as Error).message}`);
        break;
      }
    }

    result.serverTime = Date.now();
    return result;
  }

  private async recordRejection(ctx: Ctx, ev: OutboxEvent, code: string, message: string) {
    await this.prisma.syncEvent
      .create({ data: { ...this.record(ctx, ev, 'REJECTED'), code, message } })
      .catch(() => undefined);
  }

  private record(ctx: Ctx, ev: OutboxEvent, status: 'ACCEPTED' | 'REJECTED') {
    return {
      id: ev.id,
      tenantId: ctx.tenantId,
      terminalId: ctx.terminalId,
      type: String(ev.type ?? 'UNKNOWN').slice(0, 40),
      entityId: String(ev.entityId ?? '').slice(0, 200),
      status,
      occurredAt: new Date(isNum(ev.createdAt) ? ev.createdAt : Date.now()),
    };
  }

  private async apply(tx: Tx, ctx: Ctx, ev: OutboxEvent) {
    if (!EVENT_TYPES.has(ev.type) || !isObj(ev.payload) || !isNum(ev.createdAt)) {
      throw new Rejection('INVALID_EVENT', `Unsupported or malformed event (${String(ev.type)})`);
    }
    switch (ev.type) {
      case 'TAP':
        return this.tap(tx, ctx, ev.payload as TapPayload);
      case 'DAILY_ENTRY':
        return this.dailyEntry(tx, ctx, ev);
      case 'ACTIVITY':
        return this.activity(tx, ctx, ev.payload as ActivityPayload);
      case 'ACTIVITY_SAVED':
        return this.activitySaved(tx, ctx, ev.payload as ActivitySavedPayload);
      case 'MEMBER_UPSERTED':
        return this.memberUpserted(tx, ctx, ev.payload);
      case 'PAYMENT_RECORDED':
        return this.paymentRecorded(tx, ctx, ev.payload);
      case 'CARD_ASSIGNED':
        return this.cardAssigned(tx, ctx, ev.payload);
      case 'CARD_DISABLED':
        return this.cardDisabled(tx, ctx, ev.payload);
    }
  }

  // ── shared checks ──────────────────────────────────────────────────────────

  private async assertBranch(tx: Tx, ctx: Ctx, branchId: unknown): Promise<string> {
    if (!isStr(branchId)) throw new Rejection('INVALID_EVENT', 'Missing branchId');
    const branch = await tx.branch.findFirst({ where: { id: branchId, tenantId: ctx.tenantId }, select: { id: true } });
    if (!branch) throw new Rejection('INVALID_EVENT', 'Branch is not in this gym');
    return branch.id;
  }

  private async memberProfile(tx: Tx, ctx: Ctx, memberId: unknown) {
    if (!isStr(memberId)) throw new Rejection('MEMBER_NOT_FOUND', 'Missing memberId');
    const profile = await tx.gymMemberProfile.findFirst({ where: { userId: memberId, tenantId: ctx.tenantId } });
    if (!profile) throw new Rejection('MEMBER_NOT_FOUND', 'Member not found in this gym');
    return profile;
  }

  // ── handlers ───────────────────────────────────────────────────────────────

  private async tap(tx: Tx, ctx: Ctx, p: TapPayload) {
    if (!isStr(p.cardUid) || !isStr(p.result) || !isNum(p.tappedAt)) {
      throw new Rejection('INVALID_EVENT', 'Malformed tap');
    }
    const branchId = await this.assertBranch(tx, ctx, p.branchId);
    const member = isStr(p.memberId)
      ? await tx.gymMemberProfile.findFirst({ where: { userId: p.memberId, tenantId: ctx.tenantId } })
      : null;
    const tappedAt = new Date(p.tappedAt);
    const leaveReason = p.result === 'ALLOW' ? leaveReasonOf(p.leaveReason) : null;
    // The website may be waiting for this tap (give, replace or take back a card). Then it isn't a visit.
    const cardJob = await finishPendingCard(tx, ctx.tenantId, branchId, p.cardUid, tappedAt);

    await tx.event.create({
      data: {
        gymId: branchId,
        terminalId: ctx.terminalId,
        type: cardJob ? cardJob.type : p.result === 'ALLOW' ? 'ACCESS_ALLOW' : `ACCESS_${p.result}`.slice(0, 60),
        cardUid: p.cardUid,
        memberId: cardJob?.memberId ?? (member ? member.userId : null),
        createdAt: tappedAt,
        meta: {
          ...cardJob?.meta,
          source: 'device-sync',
          syncEventId: p.id ?? null,
          reason: p.reason ?? null,
          deviceWallClockAt: isNum(p.deviceWallClockAt) ? p.deviceWallClockAt : null,
          ...(leaveReason && { leaveReason }),
        },
      },
    });

    // Handing in their card while still in is also their time out, or that day would miss one.
    if (cardJob?.type === 'CARD_RECLAIMED' && member && p.result === 'ALLOW') {
      if (await this.isIn(tx, ctx, member, tappedAt)) {
        await tx.event.create({
          data: {
            gymId: branchId,
            terminalId: ctx.terminalId,
            type: 'ACCESS_ALLOW',
            cardUid: p.cardUid,
            memberId: member.userId,
            createdAt: tappedAt,
            meta: { source: 'device-sync', syncEventId: p.id ?? null, reason: p.reason ?? null, cardTakenBack: true, ...(leaveReason && { leaveReason }) },
          },
        });
      }
    }

    if (!cardJob && member && p.result === 'ALLOW') {
      await tx.gymMemberProfile.update({
        where: { id: member.id },
        data: {
          totalVisits: { increment: 1 },
          ...(!member.lastVisit || member.lastVisit < tappedAt ? { lastVisit: tappedAt } : {}),
        },
      });
    }
  }

  private async isIn(tx: Tx, ctx: Ctx, member: { userId: string; isStaff: boolean }, at: Date): Promise<boolean> {
    const place = await tx.tenant.findUnique({ where: { id: ctx.tenantId }, select: { placeType: true } });
    if (worksShifts(place?.placeType, member.isStaff)) return isAtWork(tx, ctx.tenantId, member.userId, at);
    const tapsToday = await tx.event.count({
      where: {
        type: 'ACCESS_ALLOW',
        memberId: member.userId,
        gym: { tenantId: ctx.tenantId },
        createdAt: { gte: localDayStart(localDateOf(at)), lt: at },
      },
    });
    return tapsToday % 2 === 1;
  }

  /**
   * Stored as an Event (ACTIVITY_START / ACTIVITY_END) next to the taps, never as ACCESS_ALLOW, so the
   * IN/OUT alternation the Hours page uses is untouched. Idempotent through SyncEvent like every event.
   * A removed (archived) activity is still accepted: the tablet may have started it offline before.
   * Looked up by id, then by code (stable across renames). IN / OUT can't be started or ended: those
   * are plain TAP events.
   */
  private async activity(tx: Tx, ctx: Ctx, p: ActivityPayload) {
    if (
      !isStr(p.cardUid) ||
      !isStr(p.activityId) ||
      (p.action !== 'START' && p.action !== 'END') ||
      !isNum(p.at)
    ) {
      throw new Rejection('INVALID_EVENT', 'Malformed activity tap');
    }
    const branchId = await this.assertBranch(tx, ctx, p.branchId);
    const profile = await this.memberProfile(tx, ctx, p.memberId);
    const select = { id: true, name: true, code: true, kind: true } as const;
    const activity =
      (await tx.activity.findFirst({ where: { id: p.activityId, tenantId: ctx.tenantId }, select })) ??
      (isStr(p.activityCode)
        ? await tx.activity.findFirst({ where: { code: p.activityCode, tenantId: ctx.tenantId }, select })
        : null) ??
      // Added on this tablet while offline, but the place already had one with that name: the time counts there.
      (isStr(p.activityName)
        ? await tx.activity.findFirst({
            where: { name: { equals: p.activityName, mode: 'insensitive' }, kind: 'CUSTOM', forStaff: false, archivedAt: null, tenantId: ctx.tenantId },
            select,
          })
        : null);
    if (!activity) throw new Rejection('INVALID_EVENT', 'Activity is not in this place');
    if (activity.kind === 'DEFAULT') throw new Rejection('INVALID_EVENT', 'IN and OUT are taps, not activities');

    await tx.event.create({
      data: {
        gymId: branchId,
        terminalId: ctx.terminalId,
        type: p.action === 'START' ? 'ACTIVITY_START' : 'ACTIVITY_END',
        cardUid: p.cardUid,
        memberId: profile.userId,
        createdAt: new Date(p.at),
        meta: {
          source: 'device-sync',
          syncEventId: isStr(p.id) ? p.id : null,
          activityId: activity.id,
          activityCode: activity.code,
          activityName: isStr(p.activityName) ? p.activityName.slice(0, 80) : activity.name,
          deviceWallClockAt: isNum(p.deviceWallClockAt) ? p.deviceWallClockAt : null,
        },
      },
    });
  }

  /** The rules are the website's (activities.service.ts). Someone who lost the role since the change is refused. */
  private async activitySaved(tx: Tx, ctx: Ctx, p: ActivitySavedPayload) {
    const name = typeof p.name === 'string' ? p.name.trim() : undefined;
    const badName = p.name !== undefined && (!name || name.length > 40);
    const badArchived = p.archived !== undefined && typeof p.archived !== 'boolean';
    const oneOf = (list: readonly string[], v: unknown) => v === undefined || v === null || (list as readonly unknown[]).includes(v);
    const badLook = !oneOf(ACTIVITY_ICONS, p.icon) || !oneOf(ACTIVITY_COLORS, p.color) || (p.picture !== undefined && p.picture !== null);
    const nothing = p.isNew ? !name : [name, p.archived, p.icon, p.color, p.picture].every((v) => v === undefined);
    if (!isStr(p.id) || p.id.length > 100 || badName || badArchived || badLook || nothing) {
      throw new Rejection('INVALID_EVENT', 'Malformed activity change');
    }
    const staff = isStr(p.staffId)
      ? await tx.user.findFirst({
          where: { id: p.staffId, tenantId: ctx.tenantId, role: { in: ['OWNER', 'MANAGER'] }, deletedAt: null },
          select: { id: true },
        })
      : null;
    if (!staff) throw new Rejection('INVALID_EVENT', 'Only an owner or manager can change activities');
    try {
      if (p.isNew) {
        await createActivity(tx, ctx.tenantId, name!, staff.id, p.id);
        return;
      }
      const current = await tx.activity.findFirst({ where: { id: p.id, tenantId: ctx.tenantId }, select: { kind: true, forStaff: true } });
      if (current?.kind === 'DEFAULT') throw new Rejection('INVALID_EVENT', 'IN and OUT are changed on the website');
      if (current?.forStaff) throw new Rejection('INVALID_EVENT', 'Staff breaks are changed on the website');
      await updateActivity(tx, ctx.tenantId, p.id, { name, archived: p.archived, icon: p.icon, color: p.color, picture: p.picture });
    } catch (e) {
      if (e instanceof HttpException) throw new Rejection('INVALID_EVENT', e.message);
      throw e;
    }
  }

  private async dailyEntry(tx: Tx, ctx: Ctx, ev: OutboxEvent) {
    const p = ev.payload;
    if (!isStr(p.cardUid) || !isNum(p.amountCents) || p.amountCents < 0) {
      throw new Rejection('INVALID_EVENT', 'Malformed walk-in entry');
    }
    const branchId = await this.assertBranch(tx, ctx, p.branchId);
    await tx.dailyEntry.create({
      data: {
        id: ev.id,
        gymId: branchId,
        terminalId: ctx.terminalId,
        cardUid: p.cardUid,
        occurredAt: new Date(ev.createdAt),
        // DailyEntry.amount is whole pesos.
        amount: Math.round(p.amountCents / 100),
      },
    });
  }

  private async memberUpserted(tx: Tx, ctx: Ctx, m: Record<string, any>) {
    if (!isStr(m.id) || !isStr(m.name) || m.tenantId !== ctx.tenantId) {
      throw new Rejection('INVALID_EVENT', 'Malformed member');
    }
    const homeBranchId = await this.assertBranch(tx, ctx, m.homeBranchId);
    const tenant = await tx.tenant.findUnique({ where: { id: ctx.tenantId }, select: { crossBranchAccessEnabled: true, placeType: true, country: true } });
    // Without the cross-branch add-on, members are always stored as home-branch only.
    const crossBranch = !!tenant?.crossBranchAccessEnabled;
    const scope = !crossBranch
      ? 'SINGLE_BRANCH'
      : m.accessScope === 'ALL'
        ? 'ALL_BRANCHES'
        : m.accessScope === 'SELECTED'
          ? 'MULTI_BRANCH'
          : 'SINGLE_BRANCH';
    const allowed = crossBranch && Array.isArray(m.allowedBranchIds) ? m.allowedBranchIds.filter(isStr) : [];
    if (allowed.length) {
      const found = await tx.branch.count({ where: { id: { in: allowed }, tenantId: ctx.tenantId } });
      if (found !== new Set(allowed).size) throw new Rejection('INVALID_EVENT', 'Allowed branch is not in this gym');
    }
    const { firstName, lastName } = splitName(m.name);
    const typedPhone = isStr(m.phone) ? m.phone.slice(0, 40) : null;

    const existingUser = await tx.user.findUnique({ where: { id: m.id }, include: { gymMemberProfile: true } });
    if (existingUser && existingUser.gymMemberProfile?.tenantId !== ctx.tenantId) {
      throw new Rejection('INVALID_EVENT', 'Member id belongs to another gym');
    }
    // A wrong number is kept as typed, never refused: the tablet can't ask again, and without the member
    // their card and payment would be refused too.
    const keep = !typedPhone || typedPhone === existingUser?.phoneNumber || (tenant?.country ?? 'PH') !== 'PH';
    const phone = keep ? typedPhone : (toPhPhone(typedPhone) ?? typedPhone);

    if (!existingUser) {
      await tx.user.create({
        data: { id: m.id, firstName, lastName, phoneNumber: phone, role: 'CLIENT', tenantId: ctx.tenantId },
      });
      await tx.gymMemberProfile.create({
        data: {
          userId: m.id,
          tenantId: ctx.tenantId,
          role: 'GYM_MEMBER',
          isStaff: m.isStaff === true,
          // Made here, not on the tablet: two tablets without internet would pick the same one.
          externalMemberId: worksShifts(tenant?.placeType, m.isStaff === true) ? await nextCode(tx, ctx.tenantId) : null,
          status: m.disabled ? 'SUSPENDED' : 'ACTIVE',
          primaryBranchId: homeBranchId,
          accessLevel: scope,
          joinedDate: isNum(m.createdAt) ? new Date(m.createdAt) : new Date(),
          profileMetadata: { allowedBranchIds: allowed, createdOnDevice: true },
        },
      });
      return;
    }

    const profile = existingUser.gymMemberProfile!;
    await tx.user.update({ where: { id: m.id }, data: { firstName, lastName, phoneNumber: phone } });
    await tx.gymMemberProfile.update({
      where: { id: profile.id },
      data: {
        primaryBranchId: homeBranchId,
        accessLevel: scope,
        profileMetadata: { ...((profile.profileMetadata as object) ?? {}), allowedBranchIds: allowed },
        ...(m.disabled ? { status: 'SUSPENDED' } : profile.status === 'SUSPENDED' ? { status: 'ACTIVE' } : {}),
      },
    });
  }

  private async paymentRecorded(tx: Tx, ctx: Ctx, p: Record<string, any>) {
    if (
      !isStr(p.id) ||
      p.tenantId !== ctx.tenantId ||
      (p.kind !== 'RENEWAL' && p.kind !== 'VOID') ||
      !isNum(p.paidAt) ||
      !isNum(p.amountCents) ||
      !isNum(p.durationDays)
    ) {
      throw new Rejection('INVALID_EVENT', 'Malformed payment');
    }
    const profile = await this.memberProfile(tx, ctx, p.memberId);
    if (profile.isStaff) throw new Rejection('INVALID_EVENT', "Staff don't need a pass");
    const branchId = await this.assertBranch(tx, ctx, p.branchId);
    if (await tx.memberPayment.findUnique({ where: { id: p.id } })) return; // already recorded

    const ledger = {
      id: p.id,
      tenantId: ctx.tenantId,
      memberId: profile.userId,
      branchId,
      terminalId: ctx.terminalId,
      kind: p.kind,
      durationDays: Math.round(p.durationDays),
      amountCents: Math.round(p.amountCents),
      paidAt: new Date(p.paidAt),
      voidsPaymentId: isStr(p.voidsPaymentId) ? p.voidsPaymentId : null,
      createdByStaffId: isStr(p.createdBy) ? p.createdBy : null,
    };

    // Who was signed in on the tablet, if they still work here.
    const staff = ledger.createdByStaffId
      ? await tx.user.findFirst({
          where: { id: ledger.createdByStaffId, tenantId: ctx.tenantId, role: { in: ['OWNER', 'MANAGER', 'STAFF'] } },
          select: { id: true, role: true },
        })
      : null;

    if (p.kind === 'VOID') {
      if (staff?.role === 'STAFF') throw new Rejection('INVALID_EVENT', 'Only an owner or manager can void a payment');
      if (!ledger.voidsPaymentId) throw new Rejection('PAYMENT_NOT_FOUND', 'VOID without voidsPaymentId');
      const target = await tx.memberPayment.findFirst({ where: { id: ledger.voidsPaymentId, tenantId: ctx.tenantId, memberId: profile.userId } });
      // A web-made subscription reaches the device as a synthetic RENEWAL whose id is the subscription id.
      const subscriptionId =
        target?.subscriptionId ??
        (await tx.gymMemberSubscription.findFirst({ where: { id: ledger.voidsPaymentId, tenantId: ctx.tenantId, memberId: profile.userId }, select: { id: true } }))?.id;
      if (!target && !subscriptionId) throw new Rejection('PAYMENT_NOT_FOUND', 'Payment to void not found');
      if (subscriptionId) {
        await lockMember(tx, profile.userId);
        await voidSale(tx, subscriptionId, {
          reason: isStr(p.reason) ? p.reason.trim().slice(0, 200) : 'Voided at the device',
          by: staff?.id ?? null,
        });
      }
      await tx.memberPayment.create({ data: ledger });
      return;
    }

    if (ledger.durationDays <= 0) throw new Rejection('INVALID_EVENT', 'Renewal needs durationDays > 0');

    // Same rule as the device's replay: extend from the current expiry if still active, else from paidAt.
    await lockMember(tx, profile.userId);
    await unfreezePass(tx, ctx.tenantId, profile.userId, p.paidAt); // so the frozen days aren't lost
    const current = await currentPass(tx, ctx.tenantId, profile.userId, p.paidAt);
    const startDate = nextPassStart(current?.endDate, p.paidAt);
    const endDate = addDays(startDate, ledger.durationDays);
    // The plan picked on the tablet (0.1.29 on), even if it stopped being sold meanwhile.
    const picked = isStr(p.planId)
      ? await tx.gymMembershipPlan.findFirst({
          where: { id: p.planId, tenantId: ctx.tenantId, duration: ledger.durationDays },
        })
      : null;
    const plan =
      picked ??
      (await planForDays(
        tx,
        ctx.tenantId,
        ledger.durationDays,
        new Prisma.Decimal(ledger.amountCents).div(100),
      ));

    const subscription = await tx.gymMemberSubscription.create({
      data: {
        tenantId: ctx.tenantId,
        branchId,
        memberId: profile.userId,
        gymMembershipPlanId: plan.id,
        status: 'ACTIVE',
        startDate,
        endDate,
        price: new Prisma.Decimal(ledger.amountCents).div(100),
        currency: 'PHP',
        autoRenew: false,
      },
      select: { id: true },
    });
    await tx.memberPayment.create({ data: { ...ledger, subscriptionId: subscription.id } });
    // Revenue counts transactions; date it when the money was taken at the front desk.
    const amountPesos = new Prisma.Decimal(ledger.amountCents).div(100);
    await tx.customerTransaction.create({
      data: {
        tenantId: ctx.tenantId,
        customerId: profile.userId,
        gymMemberSubscriptionId: subscription.id,
        businessType: 'gym',
        transactionCategory: 'membership',
        amount: amountPesos,
        netAmount: amountPesos,
        currency: 'PHP',
        paymentMethod: 'cash',
        transactionType: 'PAYMENT',
        status: 'COMPLETED',
        description: `Renewal at the front desk device: ${ledger.durationDays} days`,
        processedBy: staff?.id ?? null,
        metadata: { source: 'device-sync', paymentId: ledger.id, terminalId: ctx.terminalId },
        createdAt: ledger.paidAt,
      },
    });
    if (profile.status !== 'SUSPENDED' && profile.status !== 'ACTIVE') {
      await tx.gymMemberProfile.update({ where: { id: profile.id }, data: { status: 'ACTIVE' } });
    }
  }

  private async cardAssigned(tx: Tx, ctx: Ctx, p: Record<string, any>) {
    if (!isStr(p.cardUid)) throw new Rejection('INVALID_EVENT', 'Missing cardUid');
    const branchId = await this.assertBranch(tx, ctx, p.branchId);
    const profile = await this.memberProfile(tx, ctx, p.memberId);
    if (await this.changeTestCard(tx, ctx, p.cardUid, profile.userId)) return;

    const inventory = await tx.inventoryCard.findUnique({ where: { uid: p.cardUid } });
    if (!inventory) throw new Rejection('CARD_NOT_AVAILABLE', 'Card is not in inventory');
    if (inventory.allocatedGymId !== branchId) throw new Rejection('CARD_NOT_IN_BRANCH', "Card belongs to another branch's inventory");

    const existing = await tx.card.findUnique({ where: { uid: p.cardUid } });
    if (inventory.status !== 'AVAILABLE') {
      // Re-sent assignment of the same card to the same member: nothing to do.
      if (existing?.active && existing.memberId === profile.userId) return;
      throw new Rejection('CARD_NOT_AVAILABLE', 'Card is already assigned or disabled');
    }

    await tx.card.upsert({
      where: { uid: p.cardUid },
      create: { uid: p.cardUid, gymId: branchId, memberId: profile.userId, type: 'MONTHLY', active: true },
      update: { gymId: branchId, memberId: profile.userId, type: 'MONTHLY', active: true, isReclaimPending: false },
    });
    await tx.inventoryCard.update({ where: { uid: p.cardUid }, data: { status: 'ASSIGNED' } });
    await tx.gymMemberProfile.update({
      where: { id: profile.id },
      data: { cardStatus: 'ACTIVE', cardUid: p.cardUid, cardAssignedAt: new Date() },
    });
  }

  /**
   * One of our own test cards at this place: only this place's row changes, never the Card another
   * place may have. Turned off (null) it is a spare again. false = not a test card here.
   */
  private async changeTestCard(tx: Tx, ctx: Ctx, uid: string, memberId: string | null): Promise<boolean> {
    const key = { tenantId_uid: { tenantId: ctx.tenantId, uid } };
    const card = await tx.testCard.findUnique({ where: key });
    if (!card) return false;
    if (card.type !== 'MONTHLY' || (memberId && card.memberId && card.memberId !== memberId)) {
      throw new Rejection('CARD_NOT_AVAILABLE', 'Card is already assigned or disabled');
    }
    await tx.testCard.update({ where: key, data: { memberId } });
    return true;
  }

  private async cardDisabled(tx: Tx, ctx: Ctx, p: Record<string, any>) {
    if (!isStr(p.cardUid)) throw new Rejection('INVALID_EVENT', 'Missing cardUid');
    if (await this.changeTestCard(tx, ctx, p.cardUid, null)) return;
    const branchIds = (await tx.branch.findMany({ where: { tenantId: ctx.tenantId }, select: { id: true } })).map((b) => b.id);

    const card = await tx.card.findUnique({ where: { uid: p.cardUid } });
    const inventory = await tx.inventoryCard.findUnique({ where: { uid: p.cardUid } });
    const inTenant =
      (card && branchIds.includes(card.gymId)) || (inventory && branchIds.includes(inventory.allocatedGymId));
    if (!inTenant) throw new Rejection('CARD_NOT_AVAILABLE', 'Card not found in this gym');

    if (card) await tx.card.update({ where: { uid: p.cardUid }, data: { active: false } });
    if (inventory) await tx.inventoryCard.update({ where: { uid: p.cardUid }, data: { status: 'DISABLED' } });
    if (card?.memberId) {
      await tx.gymMemberProfile.updateMany({
        where: { userId: card.memberId, tenantId: ctx.tenantId, cardUid: p.cardUid },
        data: { cardStatus: 'DISABLED' },
      });
    }
  }
}
