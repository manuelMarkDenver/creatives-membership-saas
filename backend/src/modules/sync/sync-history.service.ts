import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { HistoryPage, HistoryTap, HistoryActivity, OtherTaps } from './sync.types';

/** Tablets delete their own taps after the same time. Older ones are on the website. */
export const HISTORY_DAYS = 30;
export const HISTORY_PAGE = 1000;
/** The first time a tablet asks for the others' taps, it gets those uploaded in the last day. */
const OTHERS_FIRST_MS = 24 * 60 * 60 * 1000;
/** An upload is dated when it starts to be saved: ask a little further back. The tablet skips what it has. */
const OTHERS_OVERLAP_MS = 10_000;

/** The results a tablet knows, by the type they are stored under. Card jobs and web-only types are not taps to it. */
const RESULTS = [
  'ALLOW',
  'DENY_UNKNOWN',
  'DENY_EXPIRED',
  'DENY_DISABLED',
  'DENY_WRONG_GYM',
  'DENY_OFFLINE',
  'DENY_STOPPED',
  'ADMIN_CARD',
];
const TYPES = [...RESULTS.map((r) => `ACCESS_${r}`), 'ACTIVITY_START', 'ACTIVITY_END'];

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** "<time>_<event id>" of the last one sent. Anything else = from the newest. */
function decodeBefore(before: string | null | undefined): { at: Date; id: string } | null {
  const m = /^(\d{1,15})_([\w-]{1,64})$/.exec(before ?? '');
  return m ? { at: new Date(Number(m[1])), id: m[2] } : null;
}

type EventRow = { id: string; type: string; cardUid: string | null; memberId: string | null; createdAt: Date; meta: unknown };
const SELECT = { id: true, type: true, cardUid: true, memberId: true, createdAt: true, meta: true } as const;

function toTablet(rows: EventRow[]): { taps: HistoryTap[]; activities: HistoryActivity[] } {
  const taps: HistoryTap[] = [];
  const activities: HistoryActivity[] = [];
  for (const e of rows) {
    const meta = (e.meta ?? {}) as Record<string, unknown>;
    // The tablet's own id for it, so one that still has it doesn't get it twice.
    const base = { id: text(meta.syncEventId) ?? e.id, cardUid: e.cardUid!, at: e.createdAt.getTime() };
    if (e.type.startsWith('ACCESS_')) {
      taps.push({ ...base, memberId: e.memberId, result: e.type.slice('ACCESS_'.length), reason: text(meta.reason) });
      continue;
    }
    const activityId = text(meta.activityId);
    if (!activityId || !e.memberId) continue;
    activities.push({
      ...base,
      memberId: e.memberId,
      activityId,
      activityCode: text(meta.activityCode),
      activityName: text(meta.activityName) ?? '',
      action: e.type === 'ACTIVITY_START' ? 'START' : 'END',
    });
  }
  return { taps, activities };
}

/**
 * The branch's taps and activities of the last 30 days, newest first. Unpairing empties a tablet, so it
 * asks for these once after pairing: Recent taps, today's counts and IN / OUT go on where they were.
 */
@Injectable()
export class SyncHistoryService {
  constructor(private prisma: PrismaService) {}

  async history(tenantId: string, branchId: string, before?: string | null): Promise<HistoryPage> {
    const last = decodeBefore(before);
    const rows = await this.prisma.event.findMany({
      where: {
        gymId: branchId,
        gym: { tenantId },
        type: { in: TYPES },
        cardUid: { not: null },
        createdAt: { gte: new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000) },
        ...(last && { OR: [{ createdAt: { lt: last.at } }, { createdAt: last.at, id: { lt: last.id } }] }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: HISTORY_PAGE + 1,
      select: SELECT,
    });
    const page = rows.slice(0, HISTORY_PAGE);

    const { taps, activities } = toTablet(page);
    const end = page[page.length - 1];
    return {
      taps,
      activities,
      nextBefore: rows.length > HISTORY_PAGE ? `${end.createdAt.getTime()}_${end.id}` : null,
    };
  }

  /**
   * What the branch's other tablets uploaded since `since` (the last answer's `next`), so every tablet
   * knows who is in. By the time it was uploaded, not tapped: a tablet can have been offline for days.
   */
  async others(tenantId: string, branchId: string, terminalId: string, since?: string | null): Promise<OtherTaps> {
    const now = Date.now();
    const oldest = now - HISTORY_DAYS * 24 * 60 * 60 * 1000;
    const from = /^\d{1,15}$/.test(since ?? '') ? Math.max(Number(since) - OTHERS_OVERLAP_MS, oldest) : now - OTHERS_FIRST_MS;
    const uploads = await this.prisma.syncEvent.findMany({
      where: {
        tenantId,
        terminalId: { not: terminalId },
        type: { in: ['TAP', 'ACTIVITY'] },
        status: 'ACCEPTED',
        receivedAt: { gt: new Date(from) },
      },
      orderBy: { receivedAt: 'asc' },
      take: HISTORY_PAGE,
      select: { entityId: true, occurredAt: true, receivedAt: true },
    });
    // A full page: the next pull goes on from its last one.
    const next = String(uploads.length < HISTORY_PAGE ? now : uploads[uploads.length - 1].receivedAt.getTime());
    if (uploads.length === 0) return { taps: [], activities: [], next };

    const ids = new Set(uploads.map((u) => u.entityId));
    const rows = await this.prisma.event.findMany({
      where: {
        gymId: branchId,
        gym: { tenantId },
        type: { in: TYPES },
        cardUid: { not: null },
        createdAt: { in: uploads.map((u) => u.occurredAt), gte: new Date(oldest) },
      },
      select: SELECT,
    });
    const known = rows.filter((e) => ids.has(text((e.meta as Record<string, unknown> | null)?.syncEventId) ?? ''));
    return { ...toTablet(known), next };
  }

  /** Until when the website waits for a card tap at this branch (Give, Replace, Take back a card). */
  async cardWaitUntil(branchId: string): Promise<number | null> {
    const wait = await this.prisma.pendingMemberAssignment.findUnique({
      where: { gymId: branchId },
      select: { expiresAt: true },
    });
    return wait && wait.expiresAt.getTime() > Date.now() ? wait.expiresAt.getTime() : null;
  }
}
