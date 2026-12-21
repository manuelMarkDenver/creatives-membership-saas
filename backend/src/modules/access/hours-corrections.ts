/**
 * Corrections on top of the original taps and activity events (Hours page, web only).
 *
 * The original Event rows are never changed. A correction is one of:
 * - ADD:    a new tap / activity start / activity end at `newAt` (e.g. a missing tap out).
 * - CHANGE: move a target to `newAt` (same local day). After a CANCEL it brings the target back.
 * - CANCEL: drop a target from the hours.
 * A target is an original event ("e:<eventId>") or an event added by an ADD ("c:<correctionId>"), so a
 * wrong ADD is undone by cancelling it. Corrections apply in the order they were made; the latest
 * CHANGE / CANCEL on a target wins. A CHANGE or CANCEL can't target another CHANGE / CANCEL.
 */

export type CorrectionAction = 'ADD' | 'CHANGE' | 'CANCEL';
export type CorrectionKind = 'TAP' | 'ACTIVITY_START' | 'ACTIVITY_END';

export const EVENT_TYPE_KIND: Record<string, CorrectionKind> = {
  ACCESS_ALLOW: 'TAP',
  ACTIVITY_START: 'ACTIVITY_START',
  ACTIVITY_END: 'ACTIVITY_END',
};

export const eventRef = (eventId: string) => `e:${eventId}`;
export const addedRef = (correctionId: string) => `c:${correctionId}`;

export function parseRef(
  ref: string,
): { eventId: string } | { correctionId: string } | null {
  const m = /^([ec]):(.+)$/.exec(ref ?? '');
  if (!m) return null;
  return m[1] === 'e' ? { eventId: m[2] } : { correctionId: m[2] };
}

export interface OriginalEvent {
  id: string;
  kind: CorrectionKind;
  memberId: string;
  branchId: string;
  at: Date;
  /** Activity events only. */
  activityId?: string | null;
}

export interface CorrectionRecord {
  id: string;
  action: CorrectionAction;
  kind: CorrectionKind;
  memberId: string;
  branchId: string;
  targetEventId: string | null;
  targetCorrectionId: string | null;
  activityId: string | null;
  newAt: Date | null;
  createdAt: Date;
}

export interface EffectiveEvent {
  ref: string;
  kind: CorrectionKind;
  memberId: string;
  branchId: string;
  at: Date;
  activityId?: string | null;
  /** Time changed, or added on the web. */
  edited: boolean;
  /** The time it really had (an original's tap time); null for an added one. */
  originalAt: Date | null;
}

export interface CancelledEvent extends EffectiveEvent {
  /** `at` is the time it had when it was cancelled. */
  cancelled: true;
}

/** Applies corrections (any order in; sorted by createdAt, then id) to the originals. */
export function applyCorrections(
  originals: OriginalEvent[],
  corrections: CorrectionRecord[],
): { effective: EffectiveEvent[]; cancelled: CancelledEvent[] } {
  type State = EffectiveEvent & { isCancelled: boolean };
  const states = new Map<string, State>();
  for (const e of originals) {
    states.set(eventRef(e.id), {
      ref: eventRef(e.id),
      kind: e.kind,
      memberId: e.memberId,
      branchId: e.branchId,
      at: e.at,
      activityId: e.activityId ?? null,
      edited: false,
      originalAt: e.at,
      isCancelled: false,
    });
  }
  const sorted = [...corrections].sort(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
  for (const c of sorted) {
    if (c.action === 'ADD') {
      if (!c.newAt) continue;
      states.set(addedRef(c.id), {
        ref: addedRef(c.id),
        kind: c.kind,
        memberId: c.memberId,
        branchId: c.branchId,
        at: c.newAt,
        activityId: c.activityId,
        edited: true,
        originalAt: null,
        isCancelled: false,
      });
      continue;
    }
    const ref = c.targetEventId
      ? eventRef(c.targetEventId)
      : c.targetCorrectionId
        ? addedRef(c.targetCorrectionId)
        : null;
    const state = ref ? states.get(ref) : undefined;
    // Unknown target (e.g. outside the loaded branches): nothing to apply it to.
    if (!state) continue;
    if (c.action === 'CANCEL') {
      state.isCancelled = true;
    } else if (c.newAt) {
      state.isCancelled = false;
      state.at = c.newAt;
      state.edited =
        state.originalAt === null ||
        state.at.getTime() !== state.originalAt.getTime();
    }
  }
  const effective: EffectiveEvent[] = [];
  const cancelled: CancelledEvent[] = [];
  for (const { isCancelled, ...event } of states.values()) {
    if (isCancelled) cancelled.push({ ...event, cancelled: true });
    else effective.push(event);
  }
  return { effective, cancelled };
}
