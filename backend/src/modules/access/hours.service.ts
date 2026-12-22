import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { maybeStillIn, SHIFT_LOOKBACK_DAYS, worksShifts } from './shift-days';
import { PrismaService } from '../../core/prisma/prisma.service';
import { defaultLabels } from '../activities/activity-defaults';
import {
  buildHoursDays,
  HOURS_MAX_RANGE_DAYS,
  HOURS_TIMEZONE,
  HOURS_UTC_OFFSET_MINUTES,
  HoursActivityInput,
  HoursTapInput,
  HoursDay,
  leaveReasonOf,
  localDateOf,
  rangeWindow,
  summariseDay,
} from './hours-report';
import {
  addedRef,
  applyCorrections,
  CorrectionAction,
  CorrectionKind,
  CorrectionRecord,
  eventRef,
  OriginalEvent,
} from './hours-corrections';

export interface HoursPerson {
  id: string;
  name: string;
  nickname: string | null;
  /** Works here, where staff hours are kept apart from the place's own people. */
  isStaff: boolean;
  /** Their home branch: where time added for a day without taps goes. */
  branchId: string | null;
}

/** One correction in a day's history (newest last). */
export interface HoursCorrectionView {
  id: string;
  action: CorrectionAction;
  kind: CorrectionKind;
  /** What it targeted ("e:<eventId>" / "c:<correctionId>"); for an ADD, the ref of the event it added. */
  ref: string;
  activityName: string | null;
  /** Time before (null for an ADD, or when it was cancelled). */
  oldAt: string | null;
  /** Time after (null for a CANCEL). */
  newAt: string | null;
  reason: string;
  /** When the correction was made. */
  createdAt: string;
  createdBy: { id: string | null; name: string };
}

/** A cancelled tap / activity event, so it can still be seen (and brought back with a CHANGE). */
export interface HoursCancelledView {
  ref: string;
  kind: CorrectionKind;
  /** Its time when it was cancelled. */
  at: string;
  branchId: string;
  activityName: string | null;
}

export interface HoursRow extends HoursDay {
  name: string;
  nickname: string | null;
  isStaff: boolean;
  /** Still in: not a missing tap out until the day is over (for shifts: 13 hours after the last IN, shift-days.ts). */
  atWork: boolean;
  /** Their day can end the next morning (shift-days.ts). */
  worksShifts: boolean;
  /**
   * No fixed hours: their time counts and shows, but nothing is missing, too short or too long, whatever
   * they tapped. An IN without an OUT is only `atWork` until it is too old, then nothing.
   */
  flexible: boolean;
  /** The day has corrections (made on the web). Times above already include them. */
  edited: boolean;
  corrections: HoursCorrectionView[];
  cancelled: HoursCancelledView[];
}

export interface HoursReport {
  timezone: string;
  /** Offset of `timezone`, e.g. "+08:00" (no daylight saving), to build times for corrections. */
  utcOffset: string;
  from: string;
  to: string;
  maxRangeDays: number;
  branches: { id: string; name: string }[];
  people: HoursPerson[];
  /**
   * Activities with time (or an open period) in these rows, in the place's order. Empty = no activity
   * columns. Keyed by id; `code` is the stable slug. Removed ones still show (archived).
   */
  activities: { id: string; code: string | null; name: string; archived: boolean; paid: boolean }[];
  /** What the place calls a tap in / tap out (Settings → Activities → Defaults). "IN" / "OUT" by default. */
  labels: { in: string; out: string };
  rows: HoursRow[];
}

export interface Caller {
  id: string;
  role: Role | null;
  tenantId: string | null;
}

/**
 * Branches of the caller's tenant they may see: OWNER all of them,
 * ACCOUNTANT too (pay is for the whole place), MANAGER only the ones assigned to them (GymUserBranch).
 */
export function visibleBranches(
  prisma: Pick<PrismaService, 'branch'>,
  caller: Caller,
  tenantId: string,
) {
  const where =
    caller.role === Role.OWNER || caller.role === Role.ACCOUNTANT || caller.role === Role.SUPER_ADMIN
      ? { tenantId, deletedAt: null }
      : {
          tenantId,
          deletedAt: null,
          gymUserBranches: { some: { userId: caller.id } },
        };
  return prisma.branch.findMany({
    where,
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
}

function utcOffsetLabel(minutes: number): string {
  const abs = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class HoursService {
  constructor(private prisma: PrismaService) {}

  async getHours(
    caller: Caller,
    query: { from: string; to: string; branchId?: string; memberId?: string },
  ): Promise<HoursReport> {
    const tenantId = caller.tenantId;
    if (!tenantId) {
      throw new ForbiddenException('User must be associated with a tenant');
    }

    let window: { start: Date; end: Date };
    try {
      window = rangeWindow(query.from, query.to);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }

    const branches = await visibleBranches(this.prisma, caller, tenantId);
    let gymIds = branches.map((b) => b.id);
    if (query.branchId && query.branchId !== 'all') {
      if (!gymIds.includes(query.branchId)) {
        throw new ForbiddenException('Access denied to requested branch');
      }
      gymIds = [query.branchId];
    }
    const memberId =
      query.memberId && query.memberId !== 'all' ? query.memberId : undefined;

    const place = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { placeType: true } });
    // Deleted ones too: their earlier days are still theirs.
    const everyone = await this.prisma.gymMemberProfile.findMany({
      where: { tenantId },
      select: {
        userId: true,
        isStaff: true,
        flexibleHours: true,
        primaryBranchId: true,
        deletedAt: true,
        profileMetadata: true,
        user: { select: { firstName: true, lastName: true } },
      },
    });
    const profiles = everyone.filter((p) => !p.deletedAt);
    const staffIds = new Set(everyone.filter((p) => p.isStaff).map((p) => p.userId));
    const shifts = (id: string) => worksShifts(place?.placeType, staffIds.has(id));
    // Kept when a place stops being a time-clock place, but only counts where people work.
    const flexibleIds = new Set(everyone.filter((p) => p.flexibleHours && shifts(p.userId)).map((p) => p.userId));
    // Shifts past midnight need the taps around these days as well.
    const loaded =
      worksShifts(place?.placeType, false) || staffIds.size > 0
        ? {
            start: new Date(window.start.getTime() - SHIFT_LOOKBACK_DAYS * DAY_MS),
            end: new Date(window.end.getTime() + DAY_MS),
          }
        : window;
    const people = new Map<string, HoursPerson>(
      profiles.map((p) => [
        p.userId,
        {
          id: p.userId,
          name: `${p.user.firstName ?? ''} ${p.user.lastName ?? ''}`.trim(),
          nickname: nicknameOf(p.profileMetadata),
          isStaff: p.isStaff,
          branchId: p.primaryBranchId ?? null,
        },
      ]),
    );

    const events = gymIds.length
      ? await this.prisma.event.findMany({
          where: {
            gymId: { in: gymIds },
            gym: { tenantId },
            type: 'ACCESS_ALLOW',
            memberId: memberId ?? { not: null },
            createdAt: { gte: loaded.start, lt: loaded.end },
          },
          select: { id: true, memberId: true, gymId: true, createdAt: true, meta: true },
          orderBy: { createdAt: 'asc' },
        })
      : [];

    const activityRows = gymIds.length
      ? await this.prisma.event.findMany({
          where: {
            gymId: { in: gymIds },
            gym: { tenantId },
            type: { in: ['ACTIVITY_START', 'ACTIVITY_END'] },
            memberId: memberId ?? { not: null },
            createdAt: { gte: loaded.start, lt: loaded.end },
          },
          select: { id: true, memberId: true, gymId: true, type: true, createdAt: true, meta: true },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    // Corrections of these days in these branches (day = local day, never moved by a correction).
    const correctionRows = gymIds.length
      ? await this.prisma.eventCorrection.findMany({
          where: {
            tenantId,
            branchId: { in: gymIds },
            date: { gte: localDateOf(loaded.start), lte: localDateOf(new Date(loaded.end.getTime() - 1)) },
            ...(memberId && { memberId }),
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: { createdBy: { select: { id: true, firstName: true, lastName: true } } },
        })
      : [];
    // Removed ones included: their past time keeps showing under their (current) name.
    const catalog = activityRows.length || correctionRows.some((c) => c.activityId)
      ? await this.prisma.activity.findMany({
          where: { tenantId, kind: 'CUSTOM' },
          orderBy: [{ forStaff: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, code: true, name: true, archivedAt: true, paid: true, minMinutes: true, maxMinutes: true },
        })
      : [];
    const currentName = new Map(catalog.map((a) => [a.id, a.name]));
    // Today's rules, also for earlier days: setting lunch to paid corrects them all.
    const breakRules = new Map(catalog.map((a) => [a.id, a]));
    const leaveReasons = new Map(events.map((e) => [eventRef(e.id), leaveReasonOf((e.meta as { leaveReason?: unknown } | null)?.leaveReason)]));
    const idByCode = new Map(catalog.map((a) => [a.code, a.id]));
    const originals: OriginalEvent[] = events.map((e) => ({
      id: e.id,
      kind: 'TAP',
      memberId: e.memberId as string,
      branchId: e.gymId,
      at: e.createdAt,
    }));
    const storedActivityName = new Map<string, string>();
    for (const e of activityRows) {
      const meta = (e.meta ?? {}) as Record<string, unknown>;
      // Keyed by id, never by name. The code is the fallback (stable across renames).
      const activityId =
        (typeof meta.activityId === 'string' && currentName.has(meta.activityId) ? meta.activityId : null) ??
        (typeof meta.activityCode === 'string' ? idByCode.get(meta.activityCode) : undefined) ??
        (typeof meta.activityId === 'string' ? meta.activityId : null);
      if (!activityId) continue;
      if (typeof meta.activityName === 'string') storedActivityName.set(activityId, meta.activityName);
      originals.push({
        id: e.id,
        kind: e.type === 'ACTIVITY_START' ? 'ACTIVITY_START' : 'ACTIVITY_END',
        memberId: e.memberId as string,
        branchId: e.gymId,
        at: e.createdAt,
        activityId,
      });
    }
    // The current name, so a rename shows everywhere; the stored one if the activity is gone.
    const activityNameOf = (id: string | null | undefined) =>
      id ? (currentName.get(id) ?? storedActivityName.get(id) ?? 'Activity') : null;

    const corrections: CorrectionRecord[] = correctionRows.map((c) => ({
      id: c.id,
      action: c.action,
      kind: c.kind,
      memberId: c.memberId,
      branchId: c.branchId,
      targetEventId: c.targetEventId,
      targetCorrectionId: c.targetCorrectionId,
      activityId: c.activityId,
      newAt: c.newAt,
      createdAt: c.createdAt,
    }));
    const { effective, cancelled } = applyCorrections(originals, corrections);

    const activityEvents: HoursActivityInput[] = [];
    const tapInputs: HoursTapInput[] = [];
    for (const e of effective) {
      if (e.kind === 'TAP') {
        tapInputs.push({
          memberId: e.memberId,
          at: e.at,
          branchId: e.branchId,
          ref: e.ref,
          edited: e.edited,
          originalAt: e.originalAt,
          leaveReason: leaveReasons.get(e.ref),
        });
      } else {
        activityEvents.push({
          memberId: e.memberId,
          at: e.at,
          activityId: e.activityId as string,
          activityName: activityNameOf(e.activityId) as string,
          action: e.kind === 'ACTIVITY_START' ? 'START' : 'END',
          ref: e.ref,
          edited: e.edited,
          rules: breakRules.get(e.activityId as string),
        });
      }
    }

    const asked = (date: string) => date >= query.from && date <= query.to;
    const days = buildHoursDays(tapInputs, activityEvents, shifts).filter((d) => asked(d.date));
    // A day whose taps were all cancelled keeps its row, so its history stays one click away.
    const dayKeys = new Set(days.map((d) => `${d.memberId}|${d.date}`));
    for (const c of correctionRows) {
      const key = `${c.memberId}|${c.date}`;
      if (asked(c.date) && !dayKeys.has(key)) {
        dayKeys.add(key);
        days.push(summariseDay(c.memberId, c.date, []));
      }
    }

    // Day history and cancelled events, per person per day.
    const refOfCorrection = (c: (typeof correctionRows)[number]) =>
      c.action === 'ADD'
        ? addedRef(c.id)
        : c.targetEventId
          ? eventRef(c.targetEventId)
          : addedRef(c.targetCorrectionId as string);
    const kindActivity = new Map(effective.concat(cancelled).map((e) => [e.ref, e.activityId]));
    const historyByDay = new Map<string, HoursCorrectionView[]>();
    for (const c of correctionRows) {
      const key = `${c.memberId}|${c.date}`;
      const ref = refOfCorrection(c);
      const list = historyByDay.get(key) ?? [];
      list.push({
        id: c.id,
        action: c.action,
        kind: c.kind,
        ref,
        activityName: c.kind === 'TAP' ? null : activityNameOf(c.activityId ?? kindActivity.get(ref)),
        oldAt: c.oldAt ? c.oldAt.toISOString() : null,
        newAt: c.newAt ? c.newAt.toISOString() : null,
        reason: c.reason,
        createdAt: c.createdAt.toISOString(),
        createdBy: {
          id: c.createdBy?.id ?? null,
          name: c.createdBy
            ? `${c.createdBy.firstName ?? ''} ${c.createdBy.lastName ?? ''}`.trim() || 'Unknown'
            : 'Deleted user',
        },
      });
      historyByDay.set(key, list);
    }
    const cancelledByDay = new Map<string, HoursCancelledView[]>();
    // On the day it was cancelled from: after midnight that is the shift's day, not the tap's own.
    const cancelledFrom = new Map(correctionRows.filter((c) => c.action === 'CANCEL').map((c) => [refOfCorrection(c), c.date]));
    for (const e of cancelled) {
      const key = `${e.memberId}|${cancelledFrom.get(e.ref) ?? localDateOf(e.at)}`;
      const list = cancelledByDay.get(key) ?? [];
      list.push({
        ref: e.ref,
        kind: e.kind,
        at: e.at.toISOString(),
        branchId: e.branchId,
        activityName: e.kind === 'TAP' ? null : activityNameOf(e.activityId),
      });
      cancelledByDay.set(key, list);
    }

    const usedActivityIds = new Set(
      days.flatMap((d) => d.activityPeriods.map((p) => p.activityId)),
    );
    const reportActivities: HoursReport['activities'] = catalog
      .filter((a) => usedActivityIds.has(a.id))
      .map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        archived: !!a.archivedAt,
        paid: a.paid,
      }));
    for (const d of days) {
      for (const p of d.activityPeriods) {
        if (!reportActivities.some((a) => a.id === p.activityId)) {
          reportActivities.push({ id: p.activityId, code: null, name: p.name, archived: true, paid: p.paid });
        }
      }
    }
    const labels = await defaultLabels(this.prisma, tenantId);

    // Tapped people who are no longer active members still get a row.
    const missing = days
      .map((d) => d.memberId)
      .filter((id, i, all) => !people.has(id) && all.indexOf(id) === i);
    if (missing.length) {
      const users = await this.prisma.user.findMany({
        where: { id: { in: missing } },
        select: { id: true, firstName: true, lastName: true },
      });
      for (const u of users) {
        people.set(u.id, {
          id: u.id,
          name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim(),
          nickname: null,
          isStaff: staffIds.has(u.id),
          branchId: null,
        });
      }
    }

    const now = new Date();
    const rows: HoursRow[] = days
      .map((d) => {
        const person = people.get(d.memberId);
        const key = `${d.memberId}|${d.date}`;
        const history = historyByDay.get(key) ?? [];
        const atWork = d.missingTapOut && maybeStillIn(new Date(d.taps[d.taps.length - 1].at), now, shifts(d.memberId));
        const flexible = flexibleIds.has(d.memberId);
        return {
          ...d,
          ...(flexible && nothingToFix(d, atWork)),
          flexible,
          name: person?.name || 'Unknown',
          nickname: person?.nickname ?? null,
          isStaff: staffIds.has(d.memberId),
          worksShifts: shifts(d.memberId),
          atWork,
          edited: history.length > 0,
          corrections: history,
          cancelled: (cancelledByDay.get(key) ?? []).sort((a, b) => a.at.localeCompare(b.at)),
        };
      })
      .sort((a, b) =>
        a.date === b.date
          ? a.name.localeCompare(b.name)
          : b.date.localeCompare(a.date),
      );

    return {
      timezone: HOURS_TIMEZONE,
      utcOffset: utcOffsetLabel(HOURS_UTC_OFFSET_MINUTES),
      from: query.from,
      to: query.to,
      maxRangeDays: HOURS_MAX_RANGE_DAYS,
      branches,
      people: profiles
        .map((p) => people.get(p.userId) as HoursPerson)
        .sort((a, b) => a.name.localeCompare(b.name)),
      activities: reportActivities,
      labels,
      rows,
    };
  }
}

/** The day of someone with flexible hours: the same time, without what would need fixing. */
const nothingToFix = (d: HoursDay, atWork: boolean): Partial<HoursDay> => ({
  missingTapOut: false,
  openActivity: d.openActivity && atWork,
  activityPeriods: d.activityPeriods.map((p) => ({ ...p, mark: null })),
});

function nicknameOf(metadata: unknown): string | null {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const nick = (metadata as Record<string, unknown>).nickname;
    if (typeof nick === 'string' && nick.trim()) return nick.trim();
  }
  return null;
}
