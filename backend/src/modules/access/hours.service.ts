import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  buildHoursDays,
  HOURS_MAX_RANGE_DAYS,
  HOURS_TIMEZONE,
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

    const days = buildHoursDays(
      events.map((e) => ({
        memberId: e.memberId as string,
        at: e.createdAt,
        branchId: e.gymId,
      })),
    );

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
