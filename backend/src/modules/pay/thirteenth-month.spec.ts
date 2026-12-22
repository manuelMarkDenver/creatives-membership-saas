import type { Rate } from './pay-money';
import { addDays, lastDayOf } from './pay-periods';
import { basicForThirteenth, BasicInput, Earned, thirteenthMonth, ThirteenthInput } from './thirteenth-month';

const P = (pesos: number) => Math.round(pesos * 100);
const month = (m: number, pesos: number | null, year = 2026): Earned => {
  const name = `${year}-${String(m).padStart(2, '0')}`;
  return { from: `${name}-01`, to: lastDayOf(name), basicCentavos: pesos === null ? null : P(pesos), isLocked: true };
};
const months = (from: number, to: number, pesos: number) => Array.from({ length: to - from + 1 }, (_, i) => month(from + i, pesos));
const of = (more: Partial<ThirteenthInput> = {}) =>
  thirteenthMonth({ year: 2026, today: '2026-12-22', startsOn: null, endsOn: null, earned: months(1, 12, 12_000), earlierCentavos: null, paidCentavos: 0, ...more });

describe('official examples', () => {
  it('handbook 2024, page 41: 10 months in full, 10 days and 1 day without pay', () => {
    const earned = months(1, 12, 15_910.83);
    earned[8] = month(9, 9_810.83);
    earned[10] = month(11, 15_300.83);
    expect(of({ earned })).toMatchObject({ basicCentavos: P(184_219.96), centavos: P(15_351.66), missing: null });
  });
  // Labor Advisory 21-26: a year, piece rate, fixed wage without the commission, and someone who left in September
  it.each([[228_010.04, 19_000.84], [120_000, 10_000], [235_560.04, 19_630], [177_236.28, 14_769.69]])('%d / 12 = %d', (basic, amount) => {
    expect(of({ earned: [], earlierCentavos: P(basic) }).centavos).toBe(P(amount));
  });
});

describe('the amount', () => {
  it('paid in parts, and paid too much', () => {
    expect(of({ paidCentavos: P(5_000) })).toMatchObject({ centavos: P(12_000), leftCentavos: P(7_000), overPaidCentavos: 0 });
    expect(of({ paidCentavos: P(12_500) })).toMatchObject({ leftCentavos: 0, overPaidCentavos: P(500) });
  });
  it('shows what is not locked, and how far it counts', () => {
    const earned = [...months(1, 11, 12_000), { ...month(12, 6_000), to: '2026-12-15', isLocked: false }];
    expect(of({ earned })).toMatchObject({ basicCentavos: P(138_000), notLockedCentavos: P(6_000), countedTo: '2026-12-15', centavos: P(11_500) });
  });
  it('before Tap1k: asks, then uses what was typed', () => {
    const earned = months(11, 12, 12_000);
    expect(of({ earned })).toMatchObject({ centavos: null, leftCentavos: null, missing: expect.stringContaining('Jan 1 to Oct 31') });
    expect(of({ earned, earlierCentavos: P(120_000) }).centavos).toBe(P(12_000));
    expect(of({ earned, earlierCentavos: 0 }).centavos).toBe(P(2_000));
    expect(of({ earned, startsOn: '2026-11-01' }).centavos).toBe(P(2_000));
    expect(of({ earned, startsOn: '2026-10-31' }).missing).toContain('Oct 31');
  });
  it('does not count a typed amount when there are no earlier days', () => {
    const t = of({ earlierCentavos: P(50_000) });
    expect(t.centavos).toBe(P(12_000));
    expect(t.how.join()).toContain('is not used');
  });
  it('someone who left', () => {
    const earned = months(1, 9, 12_000);
    expect(of({ earned, endsOn: '2026-09-30' }).centavos).toBe(P(9_000));
    expect(of({ earned, endsOn: '2026-10-05' }).missing).toContain('Oct 1 to 5');
    // Will leave: those days are still to come
    expect(of({ earned, endsOn: '2026-10-05', today: '2026-10-01' }).centavos).toBe(P(9_000));
  });
  it.each([
    ['30 days', '2026-12-02', null, 1_000],
    ['29 days', '2026-12-03', null, 0],
    ['all of February', '2026-02-01', '2026-02-28', 1_000],
    ['28 days in two months', '2026-02-02', '2026-03-01', 0],
    ['a month, but most of it last year', '2025-12-15', '2026-01-20', 0],
  ])('at least a month: %s', (_, startsOn, endsOn, pesos) => {
    const from = startsOn < '2026' ? '2026-01-01' : startsOn;
    const earned = [{ from, to: endsOn ?? '2026-12-31', basicCentavos: P(12_000), isLocked: true }];
    expect(of({ startsOn, endsOn, earned })).toMatchObject({ centavos: P(pesos), missing: null });
  });
  it.each([
    ['a gap', { earned: [...months(1, 3, 1), ...months(5, 12, 1)] }, 'Apr 1 to 30'],
    ['no basic pay', { earned: [...months(1, 11, 1), month(12, null)] }, 'Dec 1 to 31 is not known'],
    ['two years', { earned: [{ from: '2025-12-28', to: '2026-01-03', basicCentavos: 1, isLocked: true }] }, 'two years'],
    ['a day twice', { earned: [...months(1, 12, 1), month(12, 1)] }, 'two pay periods'],
    ['nothing at all', { earned: [] }, 'No basic pay'],
    ['another year', { year: 2028 }, 'Nobody has checked'],
    ['a wrong date', { startsOn: '2026-02-30' }, 'date'],
    ['a wrong amount', { paidCentavos: NaN }, 'not right'],
  ] as [string, Partial<ThirteenthInput>, string][])('asks: %s', (_, input, why) => {
    expect(of(input)).toMatchObject({ centavos: null, leftCentavos: null, missing: expect.stringContaining(why) });
  });
  it('leaves periods of other years out, and people who came later', () => {
    expect(of({ earned: [month(12, 9_999, 2025), ...months(1, 12, 12_000)] }).centavos).toBe(P(12_000));
    expect(of({ startsOn: '2027-01-05', earned: [] })).toMatchObject({ centavos: 0, missing: null });
  });
  it('weekly periods in any order', () => {
    const weeks = Array.from({ length: 52 }, (_, i) => {
      const from = addDays('2026-01-01', i * 7);
      return { from, to: i === 51 ? '2026-12-31' : addDays(from, 6), basicCentavos: P(3_000), isLocked: true };
    }).reverse();
    expect(of({ earned: weeks }).centavos).toBe(P(13_000));
  });
});

describe('what counts as basic salary', () => {
  const hourly: Rate[] = [{ unit: 'HOUR', centavos: P(80), startsOn: '2026-01-01' }];
  const daily: Rate[] = [{ unit: 'DAY', centavos: P(610), startsOn: '2026-01-01' }];
  const basic = (more: Partial<BasicInput> = {}) =>
    basicForThirteenth({ basicCentavos: P(10_000), daysWithoutRate: 0, missedCentavos: 0, premiums: [], overtime: [], rates: daily, ...more });
  const line = (kind: BasicInput['premiums'][number]['kind'], pesos: number | null) => ({
    kind, name: kind, direction: ['LATE', 'ABSENT', 'UNPAID_LEAVE'].includes(kind) ? ('TAKE' as const) : ('ADD' as const),
    centavos: pesos === null ? null : P(pesos),
  });

  it.each([
    ['PAID_LEAVE', 10_100], ['LATE', 9_900], ['ABSENT', 9_900], ['UNPAID_LEAVE', 9_900], ['LIMIT', 10_100],
    ['OVERTIME', 10_000], ['NIGHT', 10_000], ['REST_DAY', 10_000], ['SPECIAL_DAY', 10_000], ['REGULAR_HOLIDAY', 10_000], ['HOLIDAY_NOT_WORKED', 10_000],
  ] as const)('%s of 100: %d', (kind, pesos) => {
    expect(basic({ premiums: [line(kind, 100)] }).centavos).toBe(P(pesos));
  });
  it('what the place counts too', () => {
    const premiums = [line('HOLIDAY_NOT_WORKED', 610), line('NIGHT', 50)];
    const t = basic({ premiums, also: ['HOLIDAY_NOT_WORKED'] });
    expect(t).toMatchObject({ centavos: P(10_610), notCounted: [{ name: 'NIGHT', centavos: P(50) }] });
    const additions = [{ name: 'COLA', centavos: P(300), partOfBasic: true }, { name: 'Rice', centavos: P(200), partOfBasic: false }];
    expect(basic({ additions })).toMatchObject({ centavos: P(10_300), notCounted: [{ name: 'Rice', centavos: P(200) }] });
  });
  it('hourly pay: overtime that was paid as overtime comes off once', () => {
    const overtime = [{ date: '2026-12-01', minutes: 90, counts: true }, { date: '2026-12-02', minutes: 60, counts: false }];
    expect(basic({ rates: hourly, overtime }).centavos).toBe(P(9_880));
    expect(basic({ rates: hourly, overtime, also: ['OVERTIME'], premiums: [line('OVERTIME', 30)] }).centavos).toBe(P(10_030));
    // A day's pay never had it
    expect(basic({ rates: daily, overtime }).centavos).toBe(P(10_000));
  });
  it('days typed off', () => expect(basic({ missedCentavos: P(610) }).centavos).toBe(P(9_390)));
  it('asks only for what counts', () => {
    expect(basic({ premiums: [line('LATE', null)] })).toMatchObject({ centavos: null, missing: 'LATE has no amount.' });
    expect(basic({ premiums: [line('OVERTIME', null)] }).centavos).toBe(P(10_000));
    expect(basic({ basicCentavos: null }).missing).toContain('without a rate');
    expect(basic({ daysWithoutRate: 1 }).missing).toContain('without a rate');
  });
});
