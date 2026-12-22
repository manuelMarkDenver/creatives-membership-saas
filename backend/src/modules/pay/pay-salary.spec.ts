import type { Rate } from './pay-money';
import type { Period } from './pay-periods';
import { addDays, periodOf } from './pay-periods';
import { Employment, MonthSplit, salaryIn } from './pay-salary';

const always: Employment = { startsOn: null, endsOn: null };
const monthly = (pesos: number, startsOn = '2020-01-01'): Rate => ({ unit: 'MONTH', centavos: Math.round(pesos * 100), startsOn });
const pay = (from: string, to: string, rates: Rate[], split: MonthSplit, e = always) => salaryIn({ from, to }, rates, e, () => split);
const amount = (...args: Parameters<typeof pay>) => (pay(...args).centavos ?? 0) / 100;

describe('fixed monthly pay', () => {
  it('twice a month: half and half, also in February', () => {
    for (const [a, b, c, d] of [['2026-12-01', '2026-12-15', '2026-12-16', '2026-12-31'], ['2027-02-01', '2027-02-15', '2027-02-16', '2027-02-28']]) {
      expect(amount(a, b, [monthly(20_000)], 'HALVES')).toBe(10_000);
      expect(amount(c, d, [monthly(20_000)], 'HALVES')).toBe(10_000);
    }
    expect(pay('2026-12-01', '2026-12-15', [monthly(20_000)], 'HALVES').how).toEqual(['₱20,000.00 a month: half']);
  });

  it('an odd centavo goes to the first half, and the two add up', () => {
    // 10,000.01 / 2 = 5,000.005 → 5,000.01, then 10,000.01 - 5,000.01 = 5,000.00
    expect(amount('2026-12-01', '2026-12-15', [monthly(10_000.01)], 'HALVES')).toBe(5_000.01);
    expect(amount('2026-12-16', '2026-12-31', [monthly(10_000.01)], 'HALVES')).toBe(5_000);
  });

  it('every month: all of it', () => {
    expect(pay('2026-12-01', '2026-12-31', [monthly(20_000)], 'HALVES')).toEqual({ centavos: 20_000_00, how: ['₱20,000.00 a month: all of December 2026'] });
  });

  it('a week over two months takes its days from each', () => {
    // 31,000: 1/30 of November = 1,033.33; 6/31 of December = 6,000.00
    const { centavos, how } = pay('2026-11-30', '2026-12-06', [monthly(31_000)], 'DAYS');
    expect(centavos).toBe(7_033_33 + 0);
    expect(how).toEqual([
      '₱31,000.00 a month: 1 of the 30 days of November 2026 (Nov 30)',
      '₱31,000.00 a month: 6 of the 31 days of December 2026 (Dec 1 to 6)',
    ]);
  });

  it('starting inside a month: the calendar days employed', () => {
    // from Dec 8: 8 of 15 days of 10,000 = 5,333.33
    const e = { startsOn: '2026-12-08', endsOn: null };
    expect(pay('2026-12-01', '2026-12-15', [monthly(20_000)], 'HALVES', e)).toEqual({
      centavos: 5_333_33, how: ['₱20,000.00 a month: 8 of the 15 days of a half (Dec 8 to 15)'],
    });
    expect(amount('2026-12-16', '2026-12-31', [monthly(20_000)], 'HALVES', e)).toBe(10_000);
  });

  it('leaving inside a month: up to the last day, then nothing', () => {
    // until Dec 20: 5 of 16 days of 10,000 = 3,125
    const e = { startsOn: null, endsOn: '2026-12-20' };
    expect(amount('2026-12-16', '2026-12-31', [monthly(20_000)], 'HALVES', e)).toBe(3_125);
    expect(pay('2027-01-01', '2027-01-15', [monthly(20_000)], 'HALVES', e).centavos).toBeNull();
  });

  it('a rate that changes inside a month: each day its own', () => {
    // 20,000 to Dec 10, 30,000 from Dec 11. First half 10/15 x 10,000 + 5/15 x 15,000 = 11,666.67; then 15,000
    const rates = [monthly(20_000), monthly(30_000, '2026-12-11')];
    expect(amount('2026-12-01', '2026-12-15', rates, 'HALVES')).toBe(11_666.67);
    expect(amount('2026-12-16', '2026-12-31', rates, 'HALVES')).toBe(15_000);
    // By days: 10/31 x 20,000 + 21/31 x 30,000 = 26,774.19
    expect(amount('2026-12-01', '2026-12-31', rates, 'DAYS')).toBe(26_774.19);
  });

  it('days with a daily or hourly rate, or none, are not in it', () => {
    const rates: Rate[] = [{ unit: 'DAY', centavos: 600_00, startsOn: '2026-01-01' }, monthly(20_000, '2026-12-16')];
    expect(pay('2026-12-01', '2026-12-15', rates, 'HALVES').centavos).toBeNull();
    expect(amount('2026-12-16', '2026-12-31', rates, 'HALVES')).toBe(10_000);
    expect(pay('2026-12-01', '2026-12-15', [], 'HALVES').centavos).toBeNull();
  });

  it('whatever the cuts, a month adds up to the salary to the centavo', () => {
    const cuts: [MonthSplit, (day: string) => Period][] = [
      ['HALVES', (d) => periodOf({ schedule: 'TWICE_A_MONTH', firstDay: null }, d)!],
      ['DAYS', (d) => periodOf({ schedule: 'WEEKLY', firstDay: '2026-12-02' }, d)!],
      ['DAYS', (d) => periodOf({ schedule: 'TWO_WEEKS', firstDay: '2026-12-09' }, d)!],
      ['DAYS', (d) => ({ from: d, to: addDays(d, 2) })],
      ['HALVES', (d) => ({ from: d, to: addDays(d, 4) })],
    ];
    for (const salary of [20_000, 17_333.33, 0.01, 99_999.99, 1_000_000])
      for (const [split, cut] of cuts) {
        // From a cut at or before Jan 1, 2027 to one at or after Dec 31, 2028
        let total = 0;
        for (let day = '2027-01-01'; day <= '2028-12-31'; ) {
          const p = cut(day);
          const from = p.from < '2027-01-01' ? '2027-01-01' : p.from;
          const to = p.to > '2028-12-31' ? '2028-12-31' : p.to;
          total += pay(from, to, [monthly(salary)], split).centavos!;
          day = addDays(to, 1);
        }
        expect([split, salary, total]).toEqual([split, salary, 24 * Math.round(salary * 100)]);
      }
  });
});
