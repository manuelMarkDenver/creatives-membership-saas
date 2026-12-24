import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { Caller, HoursService, visibleBranches } from './hours.service';
import { eventRef } from './hours-corrections';
import { localDateOf, localDayStart, rangeWindow, TapDirection } from './hours-report';

export const TAPS_PAGE_SIZE = 50;

/** Why the device said no. Card jobs, repeat taps and admin cards are not someone at the door. */
const REFUSED = [
  'DENY_UNKNOWN',
  'DENY_EXPIRED',
  'DENY_DISABLED',
  'DENY_WRONG_GYM',
  'DENY_OFFLINE',
  'DENY_STOPPED',
] as const;
const TYPES = [
  'ACCESS_ALLOW',
  ...REFUSED.map((r) => `ACCESS_${r}`),
  'DAILY_WALK_OUT',
  'ACTIVITY_START',
  'ACTIVITY_END',
];

export type TapKind = 'IN' | 'OUT' | 'REFUSED' | 'WALK_IN' | 'WALK_OUT' | 'ACTIVITY_START' | 'ACTIVITY_END';
export type TapsShown = 'all' | 'in' | 'refused' | 'walk-ins';

export interface TapRow {
  id: string;
  at: string;
  /** null = let in, but its time was cancelled on the Hours page, so it is neither in nor out. */
  kind: TapKind | null;
  memberId: string | null;
  /** null = a card nobody has, or a walk-in. */
  name: string | null;
  isStaff: boolean;
  cardUid: string | null;
  branchId: string;
  /** REFUSED: which answer the device gave, and the detail it sent. */
  result: string | null;
  reason: string | null;
  activityName: string | null;
  /** WALK_IN: whole pesos, and whether it was voided. */
  amount: number | null;
  voided: boolean;
  /** Its time was changed or cancelled on the Hours page. This list keeps what the device saw. */
  corrected: boolean;
}

export interface TapsDay {
  date: string;
  branches: { id: string; name: string }[];
  summary: {
    /** People who tapped in, walk-ins included. Each person once. */
    cameIn: number;
    /** Cards that were refused, each once. */
    refused: number;
    walkIns: number;
    walkInCash: number;
  };
  taps: TapRow[];
  page: number;
  pageSize: number;
  total: number;
}

const SHOWS: Record<TapsShown, (row: TapRow) => boolean> = {
  all: () => true,
  in: (r) => r.kind === 'IN' || r.kind === 'WALK_IN',
  refused: (r) => r.kind === 'REFUSED',
  'walk-ins': (r) => r.kind === 'WALK_IN' || r.kind === 'WALK_OUT',
};

/** One day at the door, as the devices saw it: who came in, who was refused, walk-in cash. */
@Injectable()
export class TapsService {
  constructor(
    private prisma: PrismaService,
    private hours: HoursService,
  ) {}

  async getDay(
    caller: Caller,
    query: { date: string; branchId?: string; show?: TapsShown; page?: number },
  ): Promise<TapsDay> {
    const { tenantId } = caller;
    if (!tenantId) throw new ForbiddenException('User must be associated with a tenant');

    // In or out is worked out by the Hours page's own rules, so the two never disagree. The day before
    // too: a night shift's tap out belongs to the day it started. Refuses a date that doesn't exist.
    const report = await this.hours.getHours(caller, { from: dayBefore(query.date), to: query.date });
    const directions = new Map<string, TapDirection>();
    const corrected = new Set<string>();
    for (const row of report.rows) {
      for (const tap of row.taps) {
        if (!tap.ref) continue;
        directions.set(tap.ref, tap.direction);
        if (tap.edited) corrected.add(tap.ref);
      }
      for (const c of row.cancelled) corrected.add(c.ref);
    }

    const branches = await visibleBranches(this.prisma, caller, tenantId);
    let gymIds = branches.map((b) => b.id);
    if (query.branchId && query.branchId !== 'all') {
      if (!gymIds.includes(query.branchId)) {
        throw new ForbiddenException('Access denied to requested branch');
      }
      gymIds = [query.branchId];
    }
    const { start, end } = rangeWindow(query.date, query.date);

    const [events, walkIns] = await Promise.all([
      this.prisma.event.findMany({
        where: { gymId: { in: gymIds }, type: { in: TYPES }, createdAt: { gte: start, lt: end } },
        select: {
          id: true,
          type: true,
          gymId: true,
          cardUid: true,
          memberId: true,
          createdAt: true,
          meta: true,
          member: {
            select: { firstName: true, lastName: true, gymMemberProfile: { select: { isStaff: true } } },
          },
        },
      }),
      this.prisma.dailyEntry.findMany({
        where: { gymId: { in: gymIds }, occurredAt: { gte: start, lt: end } },
        select: { id: true, gymId: true, cardUid: true, occurredAt: true, amount: true, status: true },
      }),
    ]);

    const rows: TapRow[] = walkIns.map((w) => ({
      id: w.id,
      at: w.occurredAt.toISOString(),
      kind: 'WALK_IN',
      memberId: null,
      name: null,
      isStaff: false,
      cardUid: w.cardUid,
      branchId: w.gymId,
      result: null,
      reason: null,
      activityName: null,
      amount: w.amount,
      voided: w.status === 'VOIDED',
      corrected: false,
    }));
    for (const e of events) {
      const meta = (e.meta ?? {}) as Record<string, unknown>;
      const reason = typeof meta.reason === 'string' ? meta.reason : null;
      // The walk-in itself is above, with what was paid.
      if (e.type === 'ACCESS_ALLOW' && reason === 'DAILY_WALK_IN') continue;
      const refused = e.type.startsWith('ACCESS_DENY_');
      const ref = eventRef(e.id);
      let kind: TapKind | null;
      if (refused) kind = 'REFUSED';
      else if (e.type === 'DAILY_WALK_OUT' || reason === 'DAILY_WALK_OUT') kind = 'WALK_OUT';
      else if (e.type === 'ACTIVITY_START' || e.type === 'ACTIVITY_END') kind = e.type;
      else kind = directions.get(ref) ?? null;
      rows.push({
        id: e.id,
        at: e.createdAt.toISOString(),
        kind,
        memberId: e.memberId,
        name: e.member ? `${e.member.firstName ?? ''} ${e.member.lastName ?? ''}`.trim() || null : null,
        isStaff: !!e.member?.gymMemberProfile?.isStaff,
        cardUid: e.cardUid,
        branchId: e.gymId,
        result: refused ? e.type.slice('ACCESS_'.length) : null,
        reason,
        activityName: typeof meta.activityName === 'string' ? meta.activityName : null,
        amount: null,
        voided: false,
        corrected: corrected.has(ref),
      });
    }
    rows.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));

    const paid = rows.filter((r) => r.kind === 'WALK_IN' && !r.voided);
    const matching = rows.filter(SHOWS[query.show ?? 'all']);
    const page = query.page ?? 1;
    return {
      date: query.date,
      branches,
      summary: {
        cameIn: new Set(rows.filter((r) => r.kind === 'IN').map((r) => r.memberId)).size + paid.length,
        refused: new Set(rows.filter((r) => r.kind === 'REFUSED').map((r) => r.cardUid)).size,
        walkIns: paid.length,
        walkInCash: paid.reduce((sum, r) => sum + (r.amount ?? 0), 0),
      },
      taps: matching.slice((page - 1) * TAPS_PAGE_SIZE, page * TAPS_PAGE_SIZE),
      page,
      pageSize: TAPS_PAGE_SIZE,
      total: matching.length,
    };
  }
}

/** The day before a YYYY-MM-DD day. One that doesn't exist comes back as it is, for getHours to refuse. */
function dayBefore(date: string): string {
  try {
    return localDateOf(new Date(localDayStart(date).getTime() - 1));
  } catch {
    return date;
  }
}
