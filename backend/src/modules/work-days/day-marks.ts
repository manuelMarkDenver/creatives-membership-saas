import { SHIFT_MAX_MS } from '../access/shift-days';
import type { WorkTimes } from './schedule-rules';

/**
 * Late, left early and absent for one day. Only marks: nothing here changes hours or pay.
 *
 * - Late counts from the start of the work, once the grace minutes are over: with 5 minutes of grace, 8:05 is
 *   on time and 8:06 is 6 minutes late. Leaving has no grace.
 * - Whole minutes, parts of a minute never count against anyone.
 * - Nobody knows when the unpaid break was, so it is taken to be in the middle of the work: 8 to 5 with an hour
 *   is 8 to 12 and 1 to 5. Coming at 1:30 is 4 hours 30 minutes late, not 5 hours 30.
 * - Half a day of leave takes off one of those two halves. Which one isn't asked: it is the half that fits
 *   their taps best, so 8 to 12 and 1 to 5 are both exactly right. Without any tap the other half is absent.
 */
export interface Stretch {
  start: Date;
  /** Null = never tapped out, or still in. */
  end: Date | null;
}
export interface TappedStretch extends Stretch {
  /** The day of its row on Hours. */
  date: string;
}

export interface Marks {
  lateMinutes: number;
  leftEarlyMinutes: number;
  /** They didn't come at all. On half a day of leave: for the other half. */
  absent: boolean;
}
export const NO_MARKS: Marks = { lateMinutes: 0, leftEarlyMinutes: 0, absent: false };

const MINUTE = 60_000;
type Piece = [start: number, end: number];

const endOf = (s: Stretch) => s.end?.getTime() ?? s.start.getTime() + SHIFT_MAX_MS;
const overlap = (s: Stretch, t: WorkTimes) =>
  Math.max(0, Math.min(endOf(s), t.endsAt.getTime()) - Math.max(s.start.getTime(), t.startsAt.getTime()));

/**
 * The working day each stretch between two taps belongs to: the one whose hours it falls in. That can be
 * another day than on Hours, for someone who comes to the 10 PM shift after midnight, or to the midnight shift
 * before it. Outside all working hours it stays on its own day.
 */
export function byWorkDay(
  stretches: TappedStretch[],
  timesOf: (date: string) => WorkTimes | null,
  near: (date: string) => string[],
): Map<string, TappedStretch[]> {
  const days = new Map<string, TappedStretch[]>();
  for (const s of stretches) {
    let [best, most] = [s.date, 0];
    for (const date of [s.date, ...near(s.date)]) {
      const times = timesOf(date);
      const ms = times ? overlap(s, times) : 0;
      if (ms > most) [best, most] = [date, ms];
    }
    days.set(best, [...(days.get(best) ?? []), s]);
  }
  return days;
}

/** The two halves of the work, with the break between them. */
function halvesOf(t: WorkTimes): [Piece, Piece] {
  const [start, end] = [t.startsAt.getTime(), t.endsAt.getTime()];
  const half = (t.workMinutes * MINUTE) / 2;
  return [[start, start + half], [end - half, end]];
}

const whole = (ms: number) => Math.floor(ms / MINUTE);

function missed(pieces: Piece[], grace: number, came: number, left: number | null) {
  const before = pieces.reduce((sum, [s, e]) => sum + Math.max(0, Math.min(e, came) - s), 0);
  const after = left === null ? 0 : pieces.reduce((sum, [s, e]) => sum + Math.max(0, e - Math.max(s, left)), 0);
  return {
    lateMinutes: whole(came - pieces[0][0]) > grace ? whole(before) : 0,
    leftEarlyMinutes: whole(after),
  };
}

/** `share`: how much of the day they are on leave. Only for days they are expected at work. */
export function marksOf(times: WorkTimes, stretches: Stretch[], share: 0 | 0.5 | 1, now: Date, isPast: boolean): Marks {
  if (share === 1) return NO_MARKS;
  const isOver = now >= times.endsAt;
  if (!stretches.length) return { ...NO_MARKS, absent: isPast && isOver };

  const halves = halvesOf(times);
  const during = stretches.filter((s) => overlap(s, times) > 0);
  if (!during.length) {
    // They were here, but not while they had to be
    const minutes = share ? times.workMinutes / 2 : times.workMinutes;
    return { ...NO_MARKS, lateMinutes: isOver ? Math.floor(minutes) : 0 };
  }
  const came = Math.min(...during.map((s) => s.start.getTime()));
  // While the day isn't over they may still come back. Without a tap out nobody knows when they left.
  const isKnown = isOver && during.every((s) => s.end);
  const left = isKnown ? Math.max(...during.map(endOf)) : null;
  const options = (share ? halves.map((h) => [h]) : [halves]).map((pieces) => missed(pieces, times.graceMinutes, came, left));
  const [best] = options.sort((a, b) => a.lateMinutes + a.leftEarlyMinutes - (b.lateMinutes + b.leftEarlyMinutes));
  return { ...best, absent: false };
}
