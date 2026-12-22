/**
 * Made-up tap history for demo / sample places (Tenant.isDemo).
 *
 * Used by prisma/seed-family-sample.js and by the super admin "Reset demo data" button
 * (POST /admin/demo/:tenantId/reset), so both build the same kind of history.
 *
 * What it makes, for the last `days` local days (Asia/Manila, today included):
 * - IN / OUT taps (Event ACCESS_ALLOW), the same rows a tablet pushes. Weekdays most people come in
 *   for a full day (some step out for lunch); weekends only a few, for a few hours.
 * - Activity start / end events (Event ACTIVITY_START / ACTIVITY_END, meta with the activity id and
 *   code), always inside an IN period. Some have no END: the OUT tap closes them, as on a tablet.
 * - `missingTapOuts` past days where someone forgot to tap out (an odd number of taps).
 * - Nothing after `now`: today stops at the current time (people still in show as IN).
 *
 * The generator is pure (seeded random, clock passed in), so tests can pin it down.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { ensureDefaultActivities, ensureStaffBreaks } from '../activities/activity-defaults';
import { localDateOf, localDayStart } from '../access/hours-report';
import { worksShifts } from '../access/shift-days';
import { addDays, periodOf, DEFAULT_SETTING } from '../pay/pay-periods';
import { resolvePlaceConfig } from '../place-types/place-types';
import type { DemoMoney } from './demo-money';
import { demoPayStart } from './demo-pay';
import { DOOR_STATUS, metaOf, type SamplePlace } from './demo-people';
import { seededRandom } from './demo-random';
import { generateShifts, generateVisits, Visitor, WorkerPerson } from './demo-shifts';
import { plainWork, resetDemoWork } from './demo-work';

export const DEMO_HISTORY_DAYS = 14;
export const DEMO_MISSING_TAP_OUTS = 2;

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

export interface DemoPerson {
  memberId: string;
  /** The person's card, if any (stored on the events like a real tap). */
  cardUid: string | null;
  /** Branch their taps happen at. */
  branchId: string;
}

export interface DemoActivity {
  id: string;
  code: string;
  name: string;
}

export interface DemoHistoryOptions {
  people: DemoPerson[];
  /** CUSTOM, not removed. Empty = taps only. */
  activities: DemoActivity[];
  now: Date;
  days?: number;
  /** Same seed + same inputs = same history. */
  seed?: number;
  missingTapOuts?: number;
}

export type DemoEventType = 'ACCESS_ALLOW' | 'ACTIVITY_START' | 'ACTIVITY_END';

export interface DemoEvent {
  gymId: string;
  type: DemoEventType;
  cardUid: string | null;
  memberId: string;
  createdAt: Date;
  meta: Record<string, string>;
}

/** Saturday or Sunday (of a local YYYY-MM-DD date). */
export function isWeekend(date: string): boolean {
  const dow = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

interface PlannedDay {
  person: DemoPerson;
  date: string;
  /** Minutes after local midnight: IN, OUT, IN, OUT ... (always even). */
  taps: number[];
  activities: { activity: DemoActivity; start: number; end: number | null }[];
  dropLastOut: boolean;
}

/** The history, oldest first. Never anything after `now`. */
export function generateDemoHistory(opts: DemoHistoryOptions): DemoEvent[] {
  const days = opts.days ?? DEMO_HISTORY_DAYS;
  const rnd = seededRandom(opts.seed ?? 1);
  const between = (lo: number, hi: number) =>
    Math.round(lo + rnd() * (hi - lo));
  const today = localDateOf(opts.now);
  const planned: PlannedDay[] = [];

  for (let back = days - 1; back >= 0; back--) {
    const date = localDateOf(
      new Date(localDayStart(today).getTime() - back * DAY + 12 * 60 * MIN),
    );
    const weekend = isWeekend(date);
    for (const person of opts.people) {
      if (rnd() >= (weekend ? 0.3 : 0.85)) continue;
      const inAt = weekend
        ? between(9 * 60, 11 * 60)
        : between(7 * 60, 9 * 60 + 30);
      const outAt =
        inAt + (weekend ? between(120, 300) : between(7 * 60, 9 * 60 + 30));
      const taps = [inAt];
      if (!weekend && rnd() < 0.3) {
        const lunchOut = between(12 * 60, 12 * 60 + 30);
        const lunchIn = lunchOut + between(30, 60);
        if (lunchOut > inAt + 60 && lunchIn < outAt - 60)
          taps.push(lunchOut, lunchIn);
      }
      taps.push(outAt);

      const activities: PlannedDay['activities'] = [];
      if (opts.activities.length && rnd() < (weekend ? 0.3 : 0.6)) {
        // Inside one IN period (a pair of taps), never across an OUT.
        for (let s = 0; s < taps.length; s += 2) {
          let cursor = taps[s] + between(20, 90);
          const sessionEnd = taps[s + 1];
          const count = between(0, 2);
          for (let k = 0; k < count; k++) {
            const start = cursor;
            const end = Math.min(start + between(15, 90), sessionEnd - 5);
            if (end - start < 10) break;
            const activity =
              opts.activities[Math.floor(rnd() * opts.activities.length)];
            // Now and then nobody taps END: the OUT tap (or the next START) closes it.
            const closedByOut = rnd() < 0.15 && k === count - 1;
            activities.push({ activity, start, end: closedByOut ? null : end });
            if (closedByOut) break;
            cursor = end + between(10, 60);
          }
        }
      }
      planned.push({ person, date, taps, activities, dropLastOut: false });
    }
  }

  // A couple of forgotten tap outs, on past days (today may simply not be over yet).
  const candidates = planned.filter((p) => p.date !== today);
  for (
    let n = 0;
    n < (opts.missingTapOuts ?? DEMO_MISSING_TAP_OUTS) && candidates.length;
    n++
  ) {
    const [pick] = candidates.splice(Math.floor(rnd() * candidates.length), 1);
    pick.dropLastOut = true;
  }

  const events: DemoEvent[] = [];
  const nowMs = opts.now.getTime();
  for (const day of planned) {
    const at = (minutes: number) =>
      new Date(localDayStart(day.date).getTime() + minutes * MIN);
    const base = {
      gymId: day.person.branchId,
      cardUid: day.person.cardUid,
      memberId: day.person.memberId,
    };
    const taps = day.dropLastOut ? day.taps.slice(0, -1) : day.taps;
    for (const t of taps) {
      events.push({
        ...base,
        type: 'ACCESS_ALLOW',
        createdAt: at(t),
        meta: { source: 'demo' },
      });
    }
    for (const a of day.activities) {
      const meta = {
        source: 'demo',
        activityId: a.activity.id,
        activityCode: a.activity.code,
        activityName: a.activity.name,
      };
      events.push({
        ...base,
        type: 'ACTIVITY_START',
        createdAt: at(a.start),
        meta,
      });
      if (a.end !== null)
        events.push({
          ...base,
          type: 'ACTIVITY_END',
          createdAt: at(a.end),
          meta,
        });
    }
  }
  return events
    .filter((e) => e.createdAt.getTime() <= nowMs)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

type Db = Pick<
  PrismaClient,
  | 'tenant'
  | 'branch'
  | 'gymMemberProfile'
  | 'activity'
  | 'event'
  | 'eventCorrection'
  | 'tapCooldown'
>;

/** What the reset made before the taps, so they agree with it. */
export interface DemoSample {
  tx: Prisma.TransactionClient;
  place: SamplePlace;
  money: DemoMoney | null;
}

export interface DemoRebuildResult {
  deleted: { events: number; corrections: number };
  created: { taps: number; activityEvents: number };
  people: number;
  activities: number;
  from: string;
  to: string;
}

/**
 * Wipes a place's history (taps, activity events, all other door events, corrections, tap cooldowns)
 * and writes a fresh `days` of it for the people and activities it already has: visits at a gym, shifts
 * with breaks for people at work (from the first of last month where Staff pay is on, so there are
 * whole pay periods), days at home anywhere else. With `sample`, schedules, leave and the place's own holidays are
 * made again too, and members only come on days their pass was good. Does NOT check Tenant.isDemo: callers do
 * that. Run it in a transaction.
 */
export async function rebuildDemoHistory(
  db: Db,
  tenantId: string,
  opts: { now?: Date; seed?: number; days?: number; sample?: DemoSample } = {},
): Promise<DemoRebuildResult> {
  const now = opts.now ?? new Date();
  const days = opts.days ?? DEMO_HISTORY_DAYS;
  const branches = await db.branch.findMany({
    where: { tenantId },
    select: { id: true, isMainBranch: true, deletedAt: true },
  });
  const branchIds = branches.map((b) => b.id);
  const live = branches.filter((b) => !b.deletedAt);
  const fallbackBranch = (live.find((b) => b.isMainBranch) ?? live[0])?.id;

  const corrections = await db.eventCorrection.deleteMany({
    where: { tenantId },
  });
  const deletedEvents = branchIds.length
    ? await db.event.deleteMany({ where: { gymId: { in: branchIds } } })
    : { count: 0 };
  if (branchIds.length) {
    await db.tapCooldown.deleteMany({
      where: { terminal: { gymId: { in: branchIds } } },
    });
  }

  const place = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { placeType: true, featureOverrides: true },
  });
  const config = resolvePlaceConfig(place?.placeType, place?.featureOverrides);
  const { features, memberBilling } = config;
  await ensureDefaultActivities(db, tenantId);
  // Without a lunch break to tap, everyone would work an hour too long
  if (opts.sample?.place.isGym) await ensureStaffBreaks(db, tenantId, config);
  if (opts.sample && !opts.sample.place.isGym) await ensureOfficeActivities(db, tenantId);
  const listed = await db.activity.findMany({
    where: { tenantId, kind: 'CUSTOM', archivedAt: null },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, code: true, name: true, forStaff: true },
  });
  const only = (forStaff: boolean): DemoActivity[] =>
    listed.filter((a) => a.forStaff === forStaff).map(({ id, code, name }) => ({ id, code, name }));
  const activities = only(false);
  const profiles = await db.gymMemberProfile.findMany({
    where: { tenantId, deletedAt: null, status: 'ACTIVE' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { userId: true, cardUid: true, primaryBranchId: true, isStaff: true, flexibleHours: true, profileMetadata: true },
  });
  const liveIds = new Set(live.map((b) => b.id));
  const people: DemoPerson[] = [];
  const workers: WorkerPerson[] = [];
  for (const p of profiles) {
    if (metaOf(p.profileMetadata).demo === DOOR_STATUS) continue;
    const branchId =
      p.primaryBranchId && liveIds.has(p.primaryBranchId)
        ? p.primaryBranchId
        : fallbackBranch;
    if (!branchId) continue;
    const person = { memberId: p.userId, cardUid: p.cardUid, branchId };
    if (worksShifts(place?.placeType, p.isStaff))
      workers.push({ ...person, flexible: p.flexibleHours });
    else people.push(person);
  }

  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const { sample } = opts;
  const today = localDateOf(now);
  const firstDay = localDateOf(
    new Date(localDayStart(today).getTime() - (days - 1) * DAY + 12 * 60 * MIN),
  );
  // A week more than the first period: a holiday on its first days is only paid after work on the day before
  const workFrom = features.staffPay ? addDays(demoPayStart(now), sample ? -7 : 0) : firstDay;
  // Never missing in a period that is over: it couldn't be locked.
  const openFrom = features.staffPay ? periodOf(DEFAULT_SETTING, today)!.from : firstDay;
  const work = sample
    ? await resetDemoWork(sample.tx, sample.place, workers, { from: workFrom, openFrom, now })
    : plainWork(workers, workFrom, openFrom, now);
  const shifts = generateShifts({
    ...work,
    flexible: workers.filter((w) => w.flexible),
    breaks: only(true),
    activities: sample && !sample.place.isGym ? activities : [],
    from: workFrom,
    to: today,
    now,
    seed: seed + 1,
  });
  const visitFrom = sample?.money ? demoPayStart(now) : firstDay;
  const events = [
    ...(memberBilling === 'PASSES'
      ? generateVisits({ people: visitors(people, sample), from: visitFrom, to: today, now, seed })
      : generateDemoHistory({ people, activities, now, days, seed })),
    ...shifts.events,
  ];
  if (events.length) {
    await db.event.createMany({
      data: events.map((e) => ({
        ...e,
        meta: e.meta as Prisma.InputJsonObject,
      })),
    });
  }
  if (shifts.fixed.length) {
    await db.eventCorrection.createMany({
      data: shifts.fixed.map((f) => ({
        tenantId,
        branchId: f.branchId,
        memberId: f.memberId,
        date: f.date,
        action: 'ADD' as const,
        kind: 'TAP' as const,
        newAt: f.at,
        reason: 'Forgot to tap out',
        createdById: sample?.place.owner?.id ?? null,
        // Noticed the next morning, or just now
        createdAt: new Date(Math.min(now.getTime(), f.at.getTime() + 16 * 60 * MIN)),
      })),
    });
  }
  return {
    deleted: { events: deletedEvents.count, corrections: corrections.count },
    created: {
      taps: events.filter((e) => e.type === 'ACCESS_ALLOW').length,
      activityEvents: events.filter((e) => e.type !== 'ACCESS_ALLOW').length,
    },
    people: people.length + workers.length,
    activities: activities.length,
    from: workers.length ? workFrom : firstDay,
    to: today,
  };
}

/** Sample members only on days their pass was good. Someone added by hand comes like anyone. */
function visitors(people: DemoPerson[], sample: DemoSample | undefined): Visitor[] {
  if (!sample?.money) return people;
  const known = new Set(sample.place.members.map((m) => m.id));
  const { passes } = sample.money;
  return people.map((p) =>
    known.has(p.memberId)
      ? {
          ...p,
          good: passes
            .filter((pass) => pass.memberId === p.memberId)
            .map((pass) => ({
              from: pass.start,
              to: pass.stopped ? localDateOf(new Date(pass.stopped.at.getTime() - DAY)) : pass.end,
            })),
        }
      : p,
  );
}

/** What people at an office can pick besides their breaks. Left alone once the place has any, also removed ones. */
async function ensureOfficeActivities(db: Db, tenantId: string) {
  if (await db.activity.count({ where: { tenantId, kind: 'CUSTOM', forStaff: false } })) return;
  await db.activity.createMany({
    data: [
      { code: 'meeting', name: 'Meeting' },
      { code: 'client-visit', name: 'Client visit' },
      { code: 'training', name: 'Training' },
    ].map((a, i) => ({ ...a, tenantId, kind: 'CUSTOM' as const, sortOrder: i })),
    skipDuplicates: true,
  });
}
