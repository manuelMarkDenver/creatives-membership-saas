import {
  buildHoursDays,
  localDateOf,
  localDayStart,
  rangeWindow,
  summariseDay,
  HoursTapInput,
} from './hours-report';

/** A tap at a Manila wall-clock time, e.g. manila('2026-12-20T07:15'). */
const manila = (local: string) => new Date(`${local}:00+08:00`);
const tap = (memberId: string, local: string, branchId = 'branch-a') =>
  ({ memberId, at: manila(local), branchId }) as HoursTapInput;

describe('hours-report', () => {
  describe('summariseDay', () => {
    it('pairs IN/OUT and sums closed pairs', () => {
      const day = summariseDay('m1', '2026-12-20', [
        tap('m1', '2026-12-20T08:00'),
        tap('m1', '2026-12-20T12:00'),
        tap('m1', '2026-12-20T13:00'),
        tap('m1', '2026-12-20T17:30'),
      ]);
      expect(day.taps.map((t) => t.direction)).toEqual([
        'IN',
        'OUT',
        'IN',
        'OUT',
      ]);
      expect(day.totalSeconds).toBe((4 * 60 + 4 * 60 + 30) * 60);
      expect(day.firstIn).toBe(manila('2026-12-20T08:00').toISOString());
      expect(day.lastOut).toBe(manila('2026-12-20T17:30').toISOString());
      expect(day.missingTapOut).toBe(false);
      expect(day.tapCount).toBe(4);
    });

    it('sorts taps that arrive out of order', () => {
      const day = summariseDay('m1', '2026-12-20', [
        tap('m1', '2026-12-20T17:00'),
        tap('m1', '2026-12-20T09:00'),
      ]);
      expect(day.taps[0].direction).toBe('IN');
      expect(day.taps[0].at).toBe(manila('2026-12-20T09:00').toISOString());
      expect(day.totalSeconds).toBe(8 * 3600);
    });

    it('flags a single tap as missing tap out with zero time', () => {
      const day = summariseDay('m1', '2026-12-20', [
        tap('m1', '2026-12-20T06:30'),
      ]);
      expect(day.missingTapOut).toBe(true);
      expect(day.totalSeconds).toBe(0);
      expect(day.firstIn).toBe(manila('2026-12-20T06:30').toISOString());
      expect(day.lastOut).toBeNull();
      expect(day.taps).toHaveLength(1);
      expect(day.taps[0].direction).toBe('IN');
    });

    it('ignores the trailing IN of an odd count', () => {
      const day = summariseDay('m1', '2026-12-20', [
        tap('m1', '2026-12-20T08:00'),
        tap('m1', '2026-12-20T10:00'),
        tap('m1', '2026-12-20T11:00'),
      ]);
      expect(day.missingTapOut).toBe(true);
      expect(day.totalSeconds).toBe(2 * 3600);
      expect(day.lastOut).toBe(manila('2026-12-20T10:00').toISOString());
      expect(day.taps.map((t) => t.direction)).toEqual(['IN', 'OUT', 'IN']);
    });
  });

  describe('Manila day boundary', () => {
    it('puts 23:30 and 00:30 Manila on different days', () => {
      const late = manila('2026-12-20T23:30');
      const early = manila('2026-12-21T00:30');
      expect(localDateOf(late)).toBe('2026-12-20');
      expect(localDateOf(early)).toBe('2026-12-21');
      // Both are on 2026-12-20 in UTC, which is the trap this guards against.
      expect(late.toISOString().slice(0, 10)).toBe('2026-12-20');
      expect(early.toISOString().slice(0, 10)).toBe('2026-12-20');

      const days = buildHoursDays([
        { memberId: 'm1', at: late, branchId: 'b' },
        { memberId: 'm1', at: early, branchId: 'b' },
      ]);
      expect(days.map((d) => d.date)).toEqual(['2026-12-21', '2026-12-20']);
      expect(days.every((d) => d.missingTapOut)).toBe(true);
      expect(days.every((d) => d.totalSeconds === 0)).toBe(true);
    });

    it('treats 07:59 UTC as the same Manila day as 16:01 UTC the day before', () => {
      // 16:01 UTC Dec 19 = 00:01 Manila Dec 20; 07:59 UTC Dec 20 = 15:59 Manila Dec 20
      const days = buildHoursDays([
        { memberId: 'm1', at: new Date('2026-12-19T16:01:00Z'), branchId: 'b' },
        { memberId: 'm1', at: new Date('2026-12-20T07:59:00Z'), branchId: 'b' },
      ]);
      expect(days).toHaveLength(1);
      expect(days[0].date).toBe('2026-12-20');
      expect(days[0].missingTapOut).toBe(false);
    });
  });

  describe('buildHoursDays', () => {
    it('groups per person per day, newest day first', () => {
      const days = buildHoursDays([
        tap('m2', '2026-12-19T09:00'),
        tap('m1', '2026-12-20T07:00'),
        tap('m1', '2026-12-20T22:00'),
        tap('m1', '2026-12-19T07:00'),
      ]);
      expect(days.map((d) => `${d.date} ${d.memberId}`)).toEqual([
        '2026-12-20 m1',
        '2026-12-19 m1',
        '2026-12-19 m2',
      ]);
      expect(days[0].totalSeconds).toBe(15 * 3600);
    });

    it('returns nothing for no taps', () => {
      expect(buildHoursDays([])).toEqual([]);
    });
  });

  describe('rangeWindow', () => {
    it('covers whole Manila days, inclusive', () => {
      const { start, end, days } = rangeWindow('2026-12-15', '2026-12-21');
      expect(start.toISOString()).toBe('2026-12-14T16:00:00.000Z');
      expect(end.toISOString()).toBe('2026-12-21T16:00:00.000Z');
      expect(days).toBe(7);
    });

    it('rejects reversed and too-long ranges and bad dates', () => {
      expect(() => rangeWindow('2026-12-21', '2026-12-20')).toThrow();
      expect(() => rangeWindow('2026-01-01', '2026-12-31')).toThrow(/62/);
      // Jan 1 .. Mar 3 is exactly 62 days; one more day is over the cap.
      expect(rangeWindow('2026-01-01', '2026-03-03').days).toBe(62);
      expect(() => rangeWindow('2026-01-01', '2026-03-04')).toThrow(/62/);
      expect(() => localDayStart('20-12-2026')).toThrow();
      expect(() => localDayStart('2026-13-45')).toThrow();
      expect(() => localDayStart('2026-02-30')).toThrow();
    });
  });
});
