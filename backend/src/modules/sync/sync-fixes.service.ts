import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  applyCorrections,
  CorrectionRecord,
  EVENT_TYPE_KIND,
  OriginalEvent,
  parseRef,
} from '../access/hours-corrections';
import { localDateOf } from '../access/hours-report';
import { HISTORY_DAYS } from './sync-history.service';
import type { WebFix, WebFixes } from './sync.types';

const DAY_MS = 24 * 60 * 60 * 1000;
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * Taps and activity times corrected on the website (Hours page), so a tablet and Hours agree on who is
 * in. The tablet keeps its own taps as they were and reads these over them.
 */
@Injectable()
export class SyncFixesService {
  constructor(private prisma: PrismaService) {}

  /** `known`: the version the tablet has. The list is only sent when there is another one, and always whole. */
  async fixes(tenantId: string, branchId: string, known: string): Promise<WebFixes> {
    // A day more than the taps a tablet keeps.
    const where = { tenantId, branchId, date: { gte: localDateOf(new Date(Date.now() - (HISTORY_DAYS + 1) * DAY_MS)) } };
    // Read before the list: one saved in between comes again next time, and is never missed.
    const { _count, _max } = await this.prisma.eventCorrection.aggregate({ where, _count: true, _max: { createdAt: true } });
    const version = `${_count}_${_max.createdAt?.getTime() ?? 0}`;
    if (version === known) return { version };

    const rows = await this.prisma.eventCorrection.findMany({ where });
    const corrections: CorrectionRecord[] = rows;
    const eventIds = [...new Set(rows.flatMap((c) => c.targetEventId ?? []))];
    const activityIds = new Set(rows.flatMap((c) => c.activityId ?? []));
    const [events, activities] = await Promise.all([
      this.prisma.event.findMany({
        where: { id: { in: eventIds }, gymId: branchId, gym: { tenantId } },
        select: { id: true, type: true, memberId: true, createdAt: true, meta: true },
      }),
      this.prisma.activity.findMany({ where: { tenantId, id: { in: [...activityIds] } }, select: { id: true, code: true, name: true } }),
    ]);

    const metas = new Map(events.map((e) => [e.id, (e.meta ?? {}) as Record<string, unknown>]));
    const originals: OriginalEvent[] = events.flatMap((e) =>
      EVENT_TYPE_KIND[e.type] && e.memberId
        ? [{ id: e.id, kind: EVENT_TYPE_KIND[e.type], memberId: e.memberId, branchId, at: e.createdAt, activityId: text(metas.get(e.id)?.activityId) }]
        : [],
    );
    const byId = new Map(activities.map((a) => [a.id, a]));
    const { effective, cancelled } = applyCorrections(originals, corrections);
    const list = [...effective, ...cancelled].map((e): WebFix => {
      const ref = parseRef(e.ref)!;
      const meta = 'eventId' in ref ? metas.get(ref.eventId) : undefined;
      const activity = e.activityId ? byId.get(e.activityId) : undefined;
      return {
        // The tablet's own id for a tap it made or was sent (as in sync-history).
        id: 'eventId' in ref ? (text(meta?.syncEventId) ?? ref.eventId) : ref.correctionId,
        kind: e.kind,
        memberId: e.memberId,
        at: 'cancelled' in e ? null : e.at.getTime(),
        activityId: e.activityId ?? null,
        activityCode: activity?.code ?? text(meta?.activityCode),
        activityName: activity?.name ?? text(meta?.activityName),
      };
    });
    return { version, list };
  }
}
