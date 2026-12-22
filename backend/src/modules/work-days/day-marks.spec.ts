import { byWorkDay, marksOf, type TappedStretch } from './day-marks';
import { FIRST_DAY, timesOn, type ScheduleVersion } from './schedule-rules';

const at = (text: string) => new Date(`${text.replace(' ', 'T')}+08:00`);
/** stretch('2026-12-07 08:00', '2026-12-07 17:00') */
const stretch = (start: string, end: string | null): TappedStretch => ({ date: start.slice(0, 10), start: at(start), end: end ? at(end) : null });
const every = (start: string, end: string, breakMinutes = 60): ScheduleVersion => ({
  startsOn: FIRST_DAY, graceMinutes: 5, days: Array.from({ length: 7 }, () => ({ start, end, breakMinutes })),
});
const D = '2026-12-07';
const LATER = at('2026-12-20 12:00');
const office = timesOn(every('08:00', '17:00'), D)!;
const marks = (times: [string, string | null][], share: 0 | 0.5 | 1 = 0, now = LATER, isPast = true) =>
  marksOf(office, times.map(([a, b]) => stretch(`${D} ${a}`, b && `${D} ${b}`)), share, now, isPast);
const NONE = { lateMinutes: 0, leftEarlyMinutes: 0, absent: false };

describe('late and left early', () => {
  it('has grace for coming, none for leaving, and never counts part of a minute', () => {
    expect(marks([['08:05', '17:00']])).toEqual(NONE);
    expect(marks([['08:05:59', '16:59:01']])).toEqual(NONE);
    expect(marks([['08:06', '17:00']])).toEqual({ ...NONE, lateMinutes: 6 });
    expect(marks([['07:30', '16:58']])).toEqual({ ...NONE, leftEarlyMinutes: 2 });
  });

  it('leaves the break in the middle out', () => {
    expect(marks([['13:30', '17:00']]).lateMinutes).toBe(4 * 60 + 30);
    expect(marks([['08:00', '12:20']]).leftEarlyMinutes).toBe(240);
    expect(marks([['16:00', '16:30']])).toEqual({ ...NONE, lateMinutes: 420, leftEarlyMinutes: 30 });
  });

  it('going out for lunch is not leaving early, coming back in the evening does not hide it', () => {
    expect(marks([['08:00', '12:00'], ['13:00', '17:00']])).toEqual(NONE);
    expect(marks([['08:00', '16:30'], ['19:00', '20:00']]).leftEarlyMinutes).toBe(30);
  });

  it('a missing tap out is not left early', () => {
    expect(marks([['08:00', null]])).toEqual(NONE);
    expect(marks([['08:00', '12:00'], ['13:00', null]])).toEqual(NONE);
    expect(marks([['08:20', null]])).toEqual({ ...NONE, lateMinutes: 20 });
  });

  it('while the day goes on: late already shows, left early and absent do not', () => {
    const now = at(`${D} 12:30`);
    expect(marks([['08:20', '12:00']], 0, now, false)).toEqual({ ...NONE, lateMinutes: 20 });
    expect(marks([], 0, now, false)).toEqual(NONE);
    expect(marks([], 0, at(`${D} 23:00`), false)).toEqual(NONE); // today is never absent
    expect(marks([])).toEqual({ ...NONE, absent: true });
  });

  it('here, but only outside the work hours: not absent, the whole day late', () => {
    expect(marks([['18:00', '20:00']])).toEqual({ ...NONE, lateMinutes: 480 });
  });
});

describe('leave', () => {
  it('a whole day asks for nothing, with or without taps', () => {
    expect(marks([], 1)).toEqual(NONE);
    expect(marks([['10:00', '11:00']], 1)).toEqual(NONE);
  });

  it('half a day takes off the half that fits the taps', () => {
    expect(marks([['08:00', '12:00']], 0.5)).toEqual(NONE);
    expect(marks([['13:00', '17:00']], 0.5)).toEqual(NONE);
    expect(marks([['08:30', '12:00']], 0.5)).toEqual({ ...NONE, lateMinutes: 30 });
    expect(marks([['13:00', '16:00']], 0.5)).toEqual({ ...NONE, leftEarlyMinutes: 60 });
    expect(marks([['08:00', '17:00']], 0.5)).toEqual(NONE);
    expect(marks([['18:00', '20:00']], 0.5)).toEqual({ ...NONE, lateMinutes: 240 });
  });

  it('half a day without any tap: absent for the other half', () => {
    expect(marks([], 0.5)).toEqual({ ...NONE, absent: true });
  });
});

describe('shifts past midnight', () => {
  const near = (date: string) => [-1, 1].map((n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10));
  const work = (v: ScheduleVersion, ...s: TappedStretch[]) => {
    const days = byWorkDay(s, (d) => timesOn(v, d), near);
    return (date: string) => marksOf(timesOn(v, date)!, days.get(date) ?? [], 0, LATER, true);
  };

  it('10 PM to 6 AM, on time and leaving at 5', () => {
    const on = work(every('22:00', '06:00'), stretch('2026-12-07 21:55', '2026-12-08 06:02'), stretch('2026-12-08 22:00', '2026-12-09 05:00'));
    expect(on('2026-12-07')).toEqual(NONE);
    expect(on('2026-12-08')).toEqual({ ...NONE, leftEarlyMinutes: 60 });
  });

  it('coming after midnight is late for the evening before, not a new day', () => {
    const on = work(every('22:00', '06:00', 0), stretch('2026-12-08 00:10', '2026-12-08 06:00'), stretch('2026-12-08 22:00', '2026-12-09 06:00'));
    expect(on('2026-12-07')).toEqual({ ...NONE, lateMinutes: 130 });
    expect(on('2026-12-08')).toEqual(NONE);
  });

  it('coming before midnight for a shift that starts at midnight', () => {
    const on = work(every('00:00', '08:00'), stretch('2026-12-07 23:50', '2026-12-08 08:00'));
    expect(on('2026-12-08')).toEqual(NONE);
    expect(on('2026-12-07')).toEqual({ ...NONE, absent: true });
  });

  it('extra time in the morning says nothing about the night', () => {
    const on = work(every('22:00', '06:00'), stretch('2026-12-07 09:00', '2026-12-07 11:00'), stretch('2026-12-07 22:30', '2026-12-08 06:00'));
    expect(on('2026-12-07')).toEqual({ ...NONE, lateMinutes: 30 });
  });
});
