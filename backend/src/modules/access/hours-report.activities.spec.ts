import { buildHoursDays, summariseDay, HoursActivityInput, HoursTapInput } from './hours-report';

/** An instant at a Manila wall-clock time, e.g. manila('2026-12-20T07:15'). */
const manila = (local: string) => new Date(`${local}:00+08:00`);
const tap = (local: string, memberId = 'ana') =>
  ({ memberId, at: manila(local), branchId: 'branch-a' }) as HoursTapInput;
const act = (
  action: 'START' | 'END',
  local: string,
  activityId = 'dota',
  memberId = 'ana',
): HoursActivityInput => ({
  memberId,
  at: manila(local),
  activityId,
  activityName: activityId === 'dota' ? 'Dota' : 'Sleep',
  action,
});
const H = 3600;

describe('hours-report with activities', () => {
  it('counts activity time inside the total and per activity', () => {
    const day = summariseDay(
      'ana',
      '2026-12-20',
      [tap('2026-12-20T08:00'), tap('2026-12-20T17:00')],
      [act('START', '2026-12-20T10:00'), act('END', '2026-12-20T12:10')],
    );
    expect(day.totalSeconds).toBe(9 * H); // unchanged by activities
    expect(day.taps.map((t) => t.direction)).toEqual(['IN', 'OUT']);
    expect(day.activities).toEqual([
      { activityId: 'dota', name: 'Dota', seconds: 2 * H + 10 * 60 },
    ]);
    expect(day.openActivity).toBe(false);
  });

  it('adds up several periods of the same activity and keeps others apart', () => {
    const day = summariseDay(
      'ana',
      '2026-12-20',
      [tap('2026-12-20T07:00'), tap('2026-12-20T23:00')],
      [
        act('START', '2026-12-20T09:00'),
        act('END', '2026-12-20T10:00'),
        act('START', '2026-12-20T13:00', 'sleep'),
        act('END', '2026-12-20T14:30', 'sleep'),
        act('START', '2026-12-20T20:00'),
        act('END', '2026-12-20T20:30'),
      ],
    );
    expect(day.activities).toEqual([
      { activityId: 'dota', name: 'Dota', seconds: 1.5 * H },
      { activityId: 'sleep', name: 'Sleep', seconds: 1.5 * H },
    ]);
    expect(day.activityPeriods).toHaveLength(3);
  });

  it('closes an activity at the OUT tap', () => {
    const day = summariseDay(
      'ana',
      '2026-12-20',
      [tap('2026-12-20T08:00'), tap('2026-12-20T12:00')],
      [act('START', '2026-12-20T11:00')],
    );
    expect(day.activities[0].seconds).toBe(H);
    expect(day.activityPeriods[0].end).toBe(manila('2026-12-20T12:00').toISOString());
    expect(day.openActivity).toBe(false);
  });

  it('switching activities closes the first one at the second start', () => {
    const day = summariseDay(
      'ana',
      '2026-12-20',
      [tap('2026-12-20T08:00'), tap('2026-12-20T18:00')],
      [act('START', '2026-12-20T09:00'), act('START', '2026-12-20T10:00', 'sleep'), act('END', '2026-12-20T11:00', 'sleep')],
    );
    expect(day.activities).toEqual([
      { activityId: 'dota', name: 'Dota', seconds: H },
      { activityId: 'sleep', name: 'Sleep', seconds: H },
    ]);
  });

  it('an activity still open at the end of the day adds nothing and is flagged (like a trailing IN)', () => {
    const day = summariseDay(
      'ana',
      '2026-12-20',
      [tap('2026-12-20T08:00')],
      [act('START', '2026-12-20T21:00')],
    );
    expect(day.missingTapOut).toBe(true);
    expect(day.totalSeconds).toBe(0);
    expect(day.openActivity).toBe(true);
    expect(day.activities).toEqual([{ activityId: 'dota', name: 'Dota', seconds: 0 }]);
    expect(day.activityPeriods[0].end).toBeNull();
  });

  it('ignores a START while OUT and an END with nothing open', () => {
    const day = summariseDay(
      'ana',
      '2026-12-20',
      [tap('2026-12-20T08:00'), tap('2026-12-20T09:00')],
      [act('END', '2026-12-20T08:30'), act('START', '2026-12-20T10:00'), act('END', '2026-12-20T11:00')],
    );
    expect(day.activities).toEqual([]);
    expect(day.activityPeriods).toEqual([]);
    expect(day.openActivity).toBe(false);
  });

  it('a START at the same instant as the IN tap still counts', () => {
    const day = summariseDay(
      'ana',
      '2026-12-20',
      [tap('2026-12-20T08:00'), tap('2026-12-20T10:00')],
      [act('START', '2026-12-20T08:00'), act('END', '2026-12-20T09:00')],
    );
    expect(day.activities[0].seconds).toBe(H);
  });

  it('days without activity events look exactly like before', () => {
    const day = summariseDay('ana', '2026-12-20', [tap('2026-12-20T08:00'), tap('2026-12-20T10:00')]);
    expect(day.activities).toEqual([]);
    expect(day.activityPeriods).toEqual([]);
    expect(day.openActivity).toBe(false);
    expect(day.totalSeconds).toBe(2 * H);
  });

  it('buildHoursDays routes activity events to the right person and Manila day', () => {
    const days = buildHoursDays(
      [
        tap('2026-12-20T08:00'),
        tap('2026-12-20T20:00'),
        tap('2026-12-21T07:00'),
        tap('2026-12-21T09:00'),
        tap('2026-12-20T08:00', 'ben'),
        tap('2026-12-20T09:00', 'ben'),
      ],
      [
        act('START', '2026-12-20T19:00'),
        act('END', '2026-12-20T19:30'),
        // 07:10 Manila on the 21st is still the 20th in UTC: must land on the 21st
        act('START', '2026-12-21T07:10'),
        act('END', '2026-12-21T07:40'),
        // a person with no taps that day: dropped
        act('START', '2026-12-22T08:00', 'dota', 'carl'),
      ],
    );
    const ana20 = days.find((d) => d.memberId === 'ana' && d.date === '2026-12-20')!;
    const ana21 = days.find((d) => d.memberId === 'ana' && d.date === '2026-12-21')!;
    const ben20 = days.find((d) => d.memberId === 'ben')!;
    expect(ana20.activities[0].seconds).toBe(30 * 60);
    expect(ana21.activities[0].seconds).toBe(30 * 60);
    expect(ben20.activities).toEqual([]);
    expect(days.some((d) => d.memberId === 'carl')).toBe(false);
  });
});
