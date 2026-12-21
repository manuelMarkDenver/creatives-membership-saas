import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { defaultLabels } from '../activities/activity-defaults';
import {
  buildHoursDays,
  HOURS_MAX_RANGE_DAYS,
  HOURS_TIMEZONE,
  HoursActivityInput,
  HoursDay,
  rangeWindow,
} from './hours-report';

export interface HoursPerson {
  id: string;
  name: string;
  nickname: string | null;
}

export interface HoursRow extends HoursDay {
  name: string;
  nickname: string | null;
}

export interface HoursReport {
  timezone: string;
  from: string;
  to: string;
  maxRangeDays: number;
  branches: { id: string; name: string }[];
  people: HoursPerson[];
  /**
   * Activities with time (or an open period) in these rows, in the place's order. Empty = no activity
   * columns. Keyed by id; `code` is the stable slug. Removed ones still show (archived).
   */
  activities: { id: string; code: string | null; name: string; archived: boolean }[];
  /** What the place calls a tap in / tap out (Settings → Activities → Defaults). "IN" / "OUT" by default. */
  labels: { in: string; out: string };
  rows: HoursRow[];
}

interface Caller {
  id: string;
  role: Role | null;
  tenantId: string | null;
}

@Injectable()
export class HoursService {
  constructor(private prisma: PrismaService) {}

  /**
   * Branches of the caller's tenant they may see: OWNER all of them,
   * MANAGER only the ones assigned to them (GymUserBranch).
   */
  private async visibleBranches(caller: Caller, tenantId: string) {
    const where =
      caller.role === Role.OWNER || caller.role === Role.SUPER_ADMIN
        ? { tenantId, deletedAt: null }
        : {
            tenantId,
            deletedAt: null,
            gymUserBranches: { some: { userId: caller.id } },
          };
    return this.prisma.branch.findMany({
      where,
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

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

    const branches = await this.visibleBranches(caller, tenantId);
    let gymIds = branches.map((b) => b.id);
    if (query.branchId && query.branchId !== 'all') {
      if (!gymIds.includes(query.branchId)) {
        throw new ForbiddenException('Access denied to requested branch');
      }
      gymIds = [query.branchId];
    }
    const memberId =
      query.memberId && query.memberId !== 'all' ? query.memberId : undefined;

    const profiles = await this.prisma.gymMemberProfile.findMany({
      where: { tenantId, deletedAt: null },
      select: {
        userId: true,
        profileMetadata: true,
        user: { select: { firstName: true, lastName: true } },
      },
    });
    const people = new Map<string, HoursPerson>(
      profiles.map((p) => [
        p.userId,
        {
          id: p.userId,
          name: `${p.user.firstName ?? ''} ${p.user.lastName ?? ''}`.trim(),
          nickname: nicknameOf(p.profileMetadata),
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
            createdAt: { gte: window.start, lt: window.end },
          },
          select: { memberId: true, gymId: true, createdAt: true },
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
            createdAt: { gte: window.start, lt: window.end },
          },
          select: { memberId: true, type: true, createdAt: true, meta: true },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    // Removed ones included: their past time keeps showing under their (current) name.
    const catalog = activityRows.length
      ? await this.prisma.activity.findMany({
          where: { tenantId, kind: 'CUSTOM' },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, code: true, name: true, archivedAt: true },
        })
      : [];
    const currentName = new Map(catalog.map((a) => [a.id, a.name]));
    const idByCode = new Map(catalog.map((a) => [a.code, a.id]));
    const activityEvents: HoursActivityInput[] = [];
    for (const e of activityRows) {
      const meta = (e.meta ?? {}) as Record<string, unknown>;
      // Keyed by id, never by name. The code is the fallback (stable across renames).
      const activityId =
        (typeof meta.activityId === 'string' && currentName.has(meta.activityId) ? meta.activityId : null) ??
        (typeof meta.activityCode === 'string' ? idByCode.get(meta.activityCode) : undefined) ??
        (typeof meta.activityId === 'string' ? meta.activityId : null);
      if (!activityId) continue;
      activityEvents.push({
        memberId: e.memberId as string,
        at: e.createdAt,
        activityId,
        // The current name, so a rename shows everywhere; the stored one if the activity is gone.
        activityName:
          currentName.get(activityId) ??
          (typeof meta.activityName === 'string' ? meta.activityName : 'Activity'),
        action: e.type === 'ACTIVITY_START' ? 'START' : 'END',
      });
    }

    const days = buildHoursDays(
      events.map((e) => ({
        memberId: e.memberId as string,
        at: e.createdAt,
        branchId: e.gymId,
      })),
      activityEvents,
    );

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
      }));
    for (const d of days) {
      for (const p of d.activityPeriods) {
        if (!reportActivities.some((a) => a.id === p.activityId)) {
          reportActivities.push({ id: p.activityId, code: null, name: p.name, archived: true });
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
        });
      }
    }

    const rows: HoursRow[] = days
      .map((d) => {
        const person = people.get(d.memberId);
        return {
          ...d,
          name: person?.name || 'Unknown',
          nickname: person?.nickname ?? null,
        };
      })
      .sort((a, b) =>
        a.date === b.date
          ? a.name.localeCompare(b.name)
          : b.date.localeCompare(a.date),
      );

    return {
      timezone: HOURS_TIMEZONE,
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

function nicknameOf(metadata: unknown): string | null {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const nick = (metadata as Record<string, unknown>).nickname;
    if (typeof nick === 'string' && nick.trim()) return nick.trim();
  }
  return null;
}
