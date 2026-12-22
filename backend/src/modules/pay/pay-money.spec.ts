import { estimate, Rate, rateOn, ratesIn } from './pay-money';

const HOUR = 3600;
const day = (date: string, paidSeconds: number, missingTapOut = false) => ({ date, paidSeconds, missingTapOut });
const perHour = (centavos: number, startsOn = '2026-01-01'): Rate => ({ unit: 'HOUR', centavos, startsOn });
const perDay = (centavos: number, startsOn = '2026-01-01'): Rate => ({ unit: 'DAY', centavos, startsOn });

describe('estimated pay', () => {
  it('per hour: exact time x the rate, rounded once at the end', () => {
    // 3 days of 20 minutes at 1.00: 33.33 a day would make 99.99
    const days = ['01', '02', '03'].map((d) => day(`2026-12-${d}`, 1200));
    expect(estimate(days, [perHour(100)])).toEqual({ days: 3, paidSeconds: 3600, grossCentavos: 100, daysWithoutRate: 0 });
  });

  it('half a centavo goes up, less goes down', () => {
    expect(estimate([day('2026-12-01', 1800)], [perHour(1)]).grossCentavos).toBe(1);
    expect(estimate([day('2026-12-01', 1799)], [perHour(1)]).grossCentavos).toBe(0);
  });

  it('per day: a full rate for each day worked, however long, and nothing for a day without time', () => {
    const days = [day('2026-12-01', 8 * HOUR), day('2026-12-02', 60), day('2026-12-03', 0), day('2026-12-04', 0, true)];
    expect(estimate(days, [perDay(610_00)])).toMatchObject({ days: 3, grossCentavos: 3 * 610_00 });
  });

  it('a rate that starts inside the period counts from its day, also with another unit', () => {
    const days = [day('2026-12-07', 8 * HOUR), day('2026-12-08', 8 * HOUR), day('2026-12-09', 7.5 * HOUR)];
    // The worked example: 8 h x 80.00, then 8 h + 7.5 h x 85.50
    expect(estimate(days, [perHour(85_50, '2026-12-08'), perHour(80_00)]).grossCentavos).toBe(640_00 + 1325_25);
    expect(estimate(days, [perHour(80_00), perDay(700_00, '2026-12-09')]).grossCentavos).toBe(1280_00 + 700_00);
  });

  it('days before the first rate add nothing and are counted', () => {
    const days = [day('2026-12-01', HOUR), day('2026-12-02', HOUR)];
    expect(estimate(days, [perHour(100_00, '2026-12-02')])).toMatchObject({ grossCentavos: 100_00, daysWithoutRate: 1, paidSeconds: 2 * HOUR });
    expect(estimate(days, [])).toEqual({ days: 2, paidSeconds: 2 * HOUR, grossCentavos: null, daysWithoutRate: 2 });
  });

  it('no work is 0 with a rate, unknown without', () => {
    expect(estimate([], [perHour(1)]).grossCentavos).toBe(0);
    expect(estimate([], []).grossCentavos).toBeNull();
  });

  it('the highest rate for the longest period stays exact and fits its column', () => {
    const days = Array.from({ length: 62 }, (_, i) => day(`d${String(i).padStart(2, '0')}`, 24 * HOUR));
    const { grossCentavos } = estimate(days, [perHour(10_000_00, 'a')]);
    expect(grossCentavos).toBe(62 * 24 * 10_000_00);
    expect(grossCentavos).toBeLessThan(2 ** 31);
  });

  it('picks the rate in force, and the ones that count in a period', () => {
    const rates = [perHour(3, '2026-12-20'), perHour(1, '2026-01-01'), perHour(2, '2026-12-10'), perHour(0, '2025-01-01')];
    expect(rateOn(rates, '2026-12-09')?.centavos).toBe(1);
    expect(rateOn(rates, '2026-12-10')?.centavos).toBe(2);
    expect(rateOn(rates, '2024-01-01')).toBeNull();
    expect(ratesIn(rates, '2026-12-01', '2026-12-15').map((r) => r.centavos)).toEqual([1, 2]);
  });
});
