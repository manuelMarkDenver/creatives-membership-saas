import { buildHoursDays, localDateOf } from '../access/hours-report';
import {
  DemoEvent,
  generateDemoHistory,
  isWeekend,
} from './demo-history';
import { seededRandom } from './demo-random';

// Mon 21 Dec 2026, 15:30 in Manila (07:30 UTC).
const NOW = new Date('2026-12-21T07:30:00.000Z');
const people = Array.from({ length: 8 }, (_, i) => ({
  memberId: `m${i}`,
  cardUid: `9900000${i}`,
  branchId: 'b1',
}));
const activities = [
  { id: 'a1', code: 'meeting', name: 'Meeting' },
  { id: 'a2', code: 'break', name: 'Break' },
];
const generate = (
  seed = 42,
  extra: Partial<Parameters<typeof generateDemoHistory>[0]> = {},
) => generateDemoHistory({ people, activities, now: NOW, seed, ...extra });

function byPersonDay(events: DemoEvent[]) {
  const map = new Map<string, DemoEvent[]>();
  for (const e of events) {
    const key = `${e.memberId}|${localDateOf(e.createdAt)}`;
    map.set(key, [...(map.get(key) ?? []), e]);
  }
  return map;
}

describe('seededRandom', () => {
  it('repeats for the same seed and stays in [0, 1)', () => {
    const a = seededRandom(7);
    const b = seededRandom(7);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('generateDemoHistory', () => {
  it('is deterministic for a seed and clock', () => {
    expect(generate(42)).toEqual(generate(42));
    expect(generate(42)).not.toEqual(generate(43));
  });

  it('never makes anything after now, and is sorted oldest first', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const events = generate(seed);
      expect(events.length).toBeGreaterThan(0);
      for (let i = 0; i < events.length; i++) {
        expect(events[i].createdAt.getTime()).toBeLessThanOrEqual(
          NOW.getTime(),
        );
        if (i)
          expect(events[i].createdAt.getTime()).toBeGreaterThanOrEqual(
            events[i - 1].createdAt.getTime(),
          );
      }
    }
  });

  it('covers the last 14 Manila days, today included', () => {
    const dates = new Set(generate().map((e) => localDateOf(e.createdAt)));
    const sorted = [...dates].sort();
    expect(sorted[sorted.length - 1]).toBe('2026-12-21');
    expect(sorted[0] >= '2026-12-08').toBe(true);
    expect(dates.size).toBeGreaterThanOrEqual(12);
  });

  it('honours days', () => {
    const dates = new Set(
      generate(42, { days: 3 }).map((e) => localDateOf(e.createdAt)),
    );
    expect([...dates].every((d) => d >= '2026-12-19')).toBe(true);
  });

  it('every tap out comes after its tap in, within the same Manila day', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const list of byPersonDay(generate(seed)).values()) {
        const taps = list
          .filter((e) => e.type === 'ACCESS_ALLOW')
          .map((e) => e.createdAt.getTime());
        for (let i = 1; i < taps.length; i++)
          expect(taps[i]).toBeGreaterThan(taps[i - 1]);
        // Taps on a day are counted in local time: the first one is mid-morning, not 00:xx UTC.
        const firstLocalHour = (new Date(taps[0]).getUTCHours() + 8) % 24;
        expect(firstLocalHour).toBeGreaterThanOrEqual(7);
        expect(firstLocalHour).toBeLessThan(12);
      }
    }
  });

  it('has exactly the asked number of forgotten tap outs on past days', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const odd = [...byPersonDay(generate(seed)).entries()].filter(
        ([key, list]) =>
          !key.endsWith('2026-12-21') &&
          list.filter((e) => e.type === 'ACCESS_ALLOW').length % 2 === 1,
      );
      expect(odd).toHaveLength(2);
    }
    const none = [
      ...byPersonDay(generate(1, { missingTapOuts: 0 })).entries(),
    ].filter(
      ([key, list]) =>
        !key.endsWith('2026-12-21') &&
        list.filter((e) => e.type === 'ACCESS_ALLOW').length % 2 === 1,
    );
    expect(none).toHaveLength(0);
  });

  it('puts activities inside an IN period, END after START', () => {
    const days = buildHoursDays(
      generate(9)
        .filter((e) => e.type === 'ACCESS_ALLOW')
        .map((e) => ({
          memberId: e.memberId,
          at: e.createdAt,
          branchId: e.gymId,
        })),
      generate(9)
        .filter((e) => e.type !== 'ACCESS_ALLOW')
        .map((e) => ({
          memberId: e.memberId,
          at: e.createdAt,
          activityId: e.meta.activityId,
          activityName: e.meta.activityName,
          action: e.type === 'ACTIVITY_START' ? 'START' : 'END',
        })),
    );
    const generated = generate(9).filter(
      (e) => e.type === 'ACTIVITY_START',
    ).length;
    const counted = days.reduce((n, d) => n + d.activityPeriods.length, 0);
    expect(generated).toBeGreaterThan(0);
    // Every START the Hours page sees turns into a period (none ignored for being OUT).
    expect(counted).toBe(generated);
    for (const d of days) {
      for (const p of d.activityPeriods) {
        if (p.end)
          expect(Date.parse(p.end)).toBeGreaterThan(Date.parse(p.start));
      }
    }
  });

  it('makes weekends lighter than weekdays', () => {
    let weekday = 0;
    let weekend = 0;
    let weekdayDays = 0;
    let weekendDays = 0;
    const events = generate(3, { days: 28, now: NOW });
    const dates = new Set(events.map((e) => localDateOf(e.createdAt)));
    for (const date of dates) {
      if (isWeekend(date)) weekendDays++;
      else weekdayDays++;
    }
    for (const key of byPersonDay(events).keys()) {
      if (isWeekend(key.split('|')[1])) weekend++;
      else weekday++;
    }
    expect(weekend / weekendDays).toBeLessThan(weekday / weekdayDays);
  });

  it('makes taps only when there are no activities', () => {
    const events = generateDemoHistory({
      people,
      activities: [],
      now: NOW,
      seed: 5,
    });
    expect(events.every((e) => e.type === 'ACCESS_ALLOW')).toBe(true);
  });

  it('stores the activity id and code on activity events, like a tablet', () => {
    const start = generate().find((e) => e.type === 'ACTIVITY_START');
    expect(start?.meta).toEqual(
      expect.objectContaining({
        source: 'demo',
        activityId: expect.any(String),
        activityCode: expect.any(String),
      }),
    );
  });
});

describe('isWeekend', () => {
  it('knows Saturday and Sunday', () => {
    expect(isWeekend('2026-12-19')).toBe(true);
    expect(isWeekend('2026-12-20')).toBe(true);
    expect(isWeekend('2026-12-21')).toBe(false);
  });
});
