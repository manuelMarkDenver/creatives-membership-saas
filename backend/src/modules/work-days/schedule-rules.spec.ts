import { countingOn, FIRST_DAY, readWeek, scheduleIdOn, timesOn, type Week } from './schedule-rules';

const day = (start: string, end: string, breakMinutes = 60) => ({ start, end, breakMinutes });
const weekdays = (hours = day('08:00', '17:00')): Week => [null, hours, hours, hours, hours, hours, null];
const version = (startsOn: string, days: Week, graceMinutes = 5) => ({ startsOn, days, graceMinutes });

describe('the times of a day', () => {
  // 2026-12-07 is a Monday
  it('8 to 5 with an hour of break is 8 hours; Sunday is a rest day', () => {
    const v = version(FIRST_DAY, weekdays());
    expect(timesOn(v, '2026-12-07')).toEqual({
      startsAt: new Date('2026-12-07T00:00:00Z'), endsAt: new Date('2026-12-07T09:00:00Z'), breakMinutes: 60, graceMinutes: 5, workMinutes: 480,
    });
    expect(timesOn(v, '2026-12-06')).toBeNull();
  });

  it('a night shift ends on the next day', () => {
    const times = timesOn(version(FIRST_DAY, weekdays(day('22:00', '06:00'))), '2026-12-31');
    expect(times).toMatchObject({ startsAt: new Date('2026-12-31T14:00:00Z'), endsAt: new Date('2026-12-31T22:00:00Z'), workMinutes: 420 });
  });
});

describe('what counts on a day', () => {
  it('a later version leaves earlier days as they were', () => {
    const versions = [version('2027-01-04', weekdays(day('09:00', '18:00'))), version(FIRST_DAY, weekdays())];
    expect(countingOn(versions, '2027-01-03')!.days[1]).toEqual(day('08:00', '17:00'));
    expect(countingOn(versions, '2027-01-04')!.days[1]).toEqual(day('09:00', '18:00'));
  });

  it("someone's own schedule wins until they go back to the usual one, which also has a history", () => {
    const usual = [
      { startsOn: '2026-12-01', scheduleId: 'day', followsUsual: false },
      { startsOn: '2026-12-20', scheduleId: 'late', followsUsual: false },
    ];
    const own = [
      { startsOn: '2026-12-10', scheduleId: 'night', followsUsual: false },
      { startsOn: '2026-12-15', scheduleId: null, followsUsual: true },
      { startsOn: '2026-12-25', scheduleId: null, followsUsual: false },
    ];
    const on = (date: string) => scheduleIdOn(own, usual, date);
    expect(['2026-11-30', '2026-12-01', '2026-12-10', '2026-12-15', '2026-12-20', '2026-12-25'].map(on)).toEqual([
      null, 'day', 'night', 'day', 'late', null,
    ]);
  });
});

describe('checking a week', () => {
  const wrong = (week: unknown) => {
    try {
      readWeek(week);
      return 'fine';
    } catch (e) {
      return (e as Error).message;
    }
  };
  it('takes good weeks and says what is wrong with others', () => {
    expect(readWeek(weekdays())).toEqual(weekdays());
    expect(wrong(weekdays(day('22:00', '06:00')))).toBe('fine');
    expect(wrong([null, null, null, null, null, null, null])).toBe('Pick at least one working day');
    expect(wrong([])).toBe('A week has seven days');
    expect(wrong(weekdays(day('8:00', '17:00')))).toBe('Monday: type a start and an end time');
    expect(wrong(weekdays(day('08:00', '08:00')))).toBe('Monday: the start and the end are the same');
    expect(wrong(weekdays(day('08:00', '09:00', 60)))).toBe('Monday: the break is longer than the work');
    expect(wrong(weekdays(day('08:00', '17:00', 7.5)))).toBe('Monday: type the break in whole minutes');
    expect(wrong(weekdays(day('18:00', '08:00')))).toBe('Monday: a shift past midnight can be at most 13 hours');
    const clash = weekdays();
    clash[1] = day('20:00', '08:30');
    expect(wrong(clash)).toBe('Monday ends after Tuesday starts');
    const saturday = [day('05:00', '09:00', 0), null, null, null, null, null, day('20:00', '06:00')];
    expect(wrong(saturday)).toBe('Saturday ends after Sunday starts');
  });
});
