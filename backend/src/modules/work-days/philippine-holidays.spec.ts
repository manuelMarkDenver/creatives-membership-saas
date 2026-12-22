import {
  HOLIDAYS_TO_COME,
  METRO_MANILA_DAYS,
  PHILIPPINE_HOLIDAYS,
  philippineHolidays,
} from './philippine-holidays';

const weekday = (date: string) =>
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${date}T00:00:00Z`).getUTCDay()];
const named = (year: number) =>
  Object.fromEntries((philippineHolidays(year) ?? []).map((h) => [`${h.name}`, `${h.date.slice(5)} ${weekday(h.date)}`]));
const count = (year: number, kind: string) => philippineHolidays(year)?.filter((h) => h.kind === kind).length;

describe('Philippine holidays', () => {
  // The proclamations print the weekday next to the day, so a wrong date shows here
  it('2026: the weekdays are the printed ones', () => {
    expect(named(2026)).toEqual({
      "New Year's Day": '01-01 Thu', 'Chinese New Year': '02-17 Tue', 'EDSA People Power Revolution Anniversary': '02-25 Wed',
      "Eid'l Fitr": '03-20 Fri', 'Maundy Thursday': '04-02 Thu', 'Good Friday': '04-03 Fri', 'Black Saturday': '04-04 Sat',
      'Araw ng Kagitingan': '04-09 Thu', 'Labor Day': '05-01 Fri', "Eid'l Adha": '05-27 Wed', 'Independence Day': '06-12 Fri',
      'Ninoy Aquino Day': '08-21 Fri', 'National Heroes Day': '08-31 Mon', "All Saints' Day": '11-01 Sun', "All Souls' Day": '11-02 Mon',
      'Bonifacio Day': '11-30 Mon', 'Feast of the Immaculate Conception of Mary': '12-08 Tue', 'Christmas Eve': '12-24 Thu',
      'Christmas Day': '12-25 Fri', 'Rizal Day': '12-30 Wed', 'Last Day of the Year': '12-31 Thu',
    });
  });

  it('2027: the weekdays are the printed ones', () => {
    expect(named(2027)).toEqual({
      "New Year's Day": '01-01 Fri', 'Chinese New Year': '02-06 Sat', 'EDSA People Power Revolution Anniversary': '02-25 Thu',
      'Maundy Thursday': '03-25 Thu', 'Good Friday': '03-26 Fri', 'Black Saturday': '03-27 Sat', 'Araw ng Kagitingan': '04-09 Fri',
      'Labor Day': '05-01 Sat', 'Independence Day': '06-12 Sat', 'Ninoy Aquino Day': '08-21 Sat', 'National Heroes Day': '08-30 Mon',
      "All Saints' Day": '11-01 Mon', "All Souls' Day": '11-02 Tue', 'Bonifacio Day': '11-30 Tue',
      'Feast of the Immaculate Conception of Mary': '12-08 Wed', 'Christmas Eve': '12-24 Fri', 'Christmas Day': '12-25 Sat',
      'Rizal Day': '12-30 Thu', 'Last Day of the Year': '12-31 Fri',
    });
  });

  it('12 regular holidays a year, of which the two Eid days of 2027 are still to come', () => {
    expect([count(2026, 'REGULAR'), count(2026, 'SPECIAL'), count(2026, 'SPECIAL_WORKING')]).toEqual([12, 8, 1]);
    expect([count(2027, 'REGULAR'), count(2027, 'SPECIAL'), count(2027, 'SPECIAL_WORKING')]).toEqual([10, 8, 1]);
    expect(HOLIDAYS_TO_COME.map((h) => [h.year, h.name, h.kind])).toEqual([
      [2027, "Eid'l Fitr", 'REGULAR'],
      [2027, "Eid'l Adha", 'REGULAR'],
    ]);
  });

  it('goes by date, one of each, and says when a year is not in it', () => {
    const dates = PHILIPPINE_HOLIDAYS.map((h) => h.date);
    expect(dates).toEqual([...new Set(dates)].sort());
    expect(philippineHolidays(2028)).toBeNull();
    for (const local of METRO_MANILA_DAYS) expect(dates).not.toContain(local.date);
  });
});
