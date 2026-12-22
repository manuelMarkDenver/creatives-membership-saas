import {
  buildPresenceDashboard,
  mondayOf,
  presenceRange,
} from './presence-dashboard';
import type { HoursReport, HoursRow } from './hours.service';

function row(
  p: Partial<HoursRow> & Pick<HoursRow, 'memberId' | 'name' | 'date'>,
): HoursRow {
  return {
    nickname: null,
    firstIn: null,
    lastOut: null,
    totalSeconds: 0,
    paidSeconds: p.totalSeconds ?? 0, // no unpaid breaks
    tapCount: 0,
    missingTapOut: false,
    atWork: false,
    taps: [],
    activities: [],
    activityPeriods: [],
    openActivity: false,
    edited: false,
    corrections: [],
    cancelled: [],
    ...p,
  };
}

const report = (rows: HoursRow[]): HoursReport => ({
  timezone: 'Asia/Manila',
  utcOffset: '+08:00',
  from: '2026-12-15',
  to: '2026-12-21',
  maxRangeDays: 62,
  branches: [],
  people: [],
  activities: [],
  labels: { in: 'IN', out: 'OUT' },
  rows,
});

describe('presence dashboard', () => {
  it('weeks start on Monday and the range covers the missing tap out days', () => {
    expect(mondayOf('2026-12-21')).toBe('2026-12-21'); // a Monday
    expect(mondayOf('2026-12-27')).toBe('2026-12-21'); // Sunday
    expect(presenceRange('2026-12-21')).toEqual({
      from: '2026-12-15',
      to: '2026-12-21',
    });
    expect(presenceRange('2026-12-27')).toEqual({
      from: '2026-12-21',
      to: '2026-12-27',
    });
  });

  it('in now, today, this week and missing tap outs', () => {
    const today = '2026-12-23'; // Wednesday
    const d = buildPresenceDashboard(
      report([
        row({
          memberId: 'a',
          name: 'Ana',
          date: today,
          firstIn: '2026-12-23T00:00:00.000Z',
          lastOut: '2026-12-23T04:00:00.000Z',
          totalSeconds: 4 * 3600,
          tapCount: 3,
          missingTapOut: true,
          atWork: true,
          taps: [
            { at: '2026-12-23T00:00:00.000Z', direction: 'IN', branchId: 'b' },
            { at: '2026-12-23T04:00:00.000Z', direction: 'OUT', branchId: 'b' },
            { at: '2026-12-23T05:00:00.000Z', direction: 'IN', branchId: 'b' },
          ],
          activityPeriods: [
            {
              activityId: 'x',
              name: 'Meeting',
              start: '2026-12-23T05:30:00.000Z',
              end: null,
              seconds: 0,
            },
          ],
          openActivity: true,
        }),
        row({
          memberId: 'b',
          name: 'Ben',
          date: today,
          firstIn: '2026-12-22T23:00:00.000Z',
          lastOut: '2026-12-23T01:00:00.000Z',
          totalSeconds: 2 * 3600,
          tapCount: 2,
        }),
        row({
          memberId: 'b',
          name: 'Ben',
          date: '2026-12-22',
          totalSeconds: 8 * 3600,
          tapCount: 2,
        }),
        // Before Monday: not in this week, but its missing tap out counts.
        row({
          memberId: 'a',
          name: 'Ana',
          date: '2026-12-20',
          totalSeconds: 3600,
          tapCount: 1,
          missingTapOut: true,
        }),
        // Too old for missing tap outs.
        row({
          memberId: 'a',
          name: 'Ana',
          date: '2026-12-10',
          tapCount: 1,
          missingTapOut: true,
        }),
      ]),
      today,
    );
    expect(d.weekFrom).toBe('2026-12-21');
    expect(d.inNow).toEqual([
      {
        memberId: 'a',
        name: 'Ana',
        nickname: null,
        since: '2026-12-23T05:00:00.000Z',
        activity: { name: 'Meeting', since: '2026-12-23T05:30:00.000Z' },
      },
    ]);
    expect(d.today.map((t) => [t.name, t.isIn])).toEqual([
      ['Ben', false],
      ['Ana', true],
    ]);
    expect(d.week).toEqual([
      {
        memberId: 'b',
        name: 'Ben',
        nickname: null,
        totalSeconds: 10 * 3600,
        days: 2,
      },
      {
        memberId: 'a',
        name: 'Ana',
        nickname: null,
        totalSeconds: 4 * 3600,
        days: 1,
      },
    ]);
    expect(d.missingTapOuts).toEqual([
      { memberId: 'a', name: 'Ana', nickname: null, date: '2026-12-20' },
    ]);
  });
});
