import { addDays, daysIn, isDay, periodOf, recentPeriods, without } from './pay-periods';

const twice = { schedule: 'TWICE_A_MONTH', firstDay: null } as const;
const p = (from: string, to: string) => ({ from, to });

describe('pay periods', () => {
  it.each([
    ['2026-12-01', '2026-12-01', '2026-12-15'],
    ['2026-12-15', '2026-12-01', '2026-12-15'],
    ['2026-12-16', '2026-12-16', '2026-12-31'],
    ['2027-02-28', '2027-02-16', '2027-02-28'],
    ['2028-02-29', '2028-02-16', '2028-02-29'],
  ])('twice a month: %s is in %s to %s', (day, from, to) => {
    expect(periodOf(twice, day)).toEqual({ from, to });
  });

  it('monthly', () => {
    expect(periodOf({ schedule: 'MONTHLY', firstDay: null }, '2026-04-30')).toEqual(p('2026-04-01', '2026-04-30'));
  });

  it('weekly and every 2 weeks run on from the first day, both ways and over a year end', () => {
    const weekly = { schedule: 'WEEKLY', firstDay: '2026-12-24' } as const;
    expect(periodOf(weekly, '2026-12-24')).toEqual(p('2026-12-24', '2026-12-30'));
    expect(periodOf(weekly, '2027-01-01')).toEqual(p('2026-12-31', '2027-01-06'));
    expect(periodOf(weekly, '2026-12-23')).toEqual(p('2026-12-17', '2026-12-23'));
    const two = { schedule: 'TWO_WEEKS', firstDay: '2026-12-07' } as const;
    expect(periodOf(two, '2026-12-20')).toEqual(p('2026-12-07', '2026-12-20'));
    expect(periodOf(two, '2026-12-21')).toEqual(p('2026-12-21', '2027-01-03'));
  });

  it('own dates have no periods of their own', () => {
    const own = { schedule: 'OWN_DATES', firstDay: null } as const;
    expect(periodOf(own, '2026-12-01')).toBeNull();
    expect(recentPeriods(own, '2026-12-01', 5)).toEqual([]);
  });

  it('recent periods are newest first, with no day missing or twice', () => {
    for (const setting of [twice, { schedule: 'TWO_WEEKS', firstDay: '2026-12-09' } as const, { schedule: 'MONTHLY', firstDay: null } as const]) {
      const list = recentPeriods(setting, '2027-01-03', 30);
      expect(list).toHaveLength(30);
      for (let i = 1; i < list.length; i++) expect(addDays(list[i].to, 1)).toBe(list[i - 1].from);
    }
  });

  it('days already approved are cut off a period, so no day falls in between', () => {
    const week = p('2026-12-14', '2026-12-20');
    expect(without(week, [p('2026-12-01', '2026-12-15')])).toEqual([p('2026-12-16', '2026-12-20')]);
    expect(without(week, [p('2026-12-16', '2026-12-17')])).toEqual([p('2026-12-14', '2026-12-15'), p('2026-12-18', '2026-12-20')]);
    expect(without(week, [p('2026-12-01', '2026-12-31')])).toEqual([]);
    expect(without(week, [p('2026-12-21', '2026-12-31')])).toEqual([week]);
  });

  it('counts days, and knows a real day', () => {
    expect(daysIn(p('2026-12-01', '2026-12-15'))).toBe(15);
    expect(['2026-02-28', '2026-02-30', '2026-2-3', '2026-13-01', 'x'].map(isDay)).toEqual([true, false, false, false, false]);
  });
});
