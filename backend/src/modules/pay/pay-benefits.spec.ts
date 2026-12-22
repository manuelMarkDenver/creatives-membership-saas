import { OFFICIAL_BENEFITS } from './contribution-tables';
import { BenefitContext, BenefitSetup, EarlierPay, finalPay, PayItem, payItems, TypedAmount } from './pay-benefits';
import { placeInMonth } from './pay-month';
import type { Period, PeriodSetting } from './pay-periods';

const TWICE: PeriodSetting = { schedule: 'TWICE_A_MONTH', firstDay: null };
const FIRST: Period = { from: '2026-12-01', to: '2026-12-15' };
const SECOND: Period = { from: '2026-12-16', to: '2026-12-31' };

const official = (key: keyof typeof OFFICIAL_BENEFITS, more: Partial<BenefitSetup> = {}): BenefitSetup => ({
  id: key, name: OFFICIAL_BENEFITS[key].name, direction: 'TAKE', official: key, takes: 'LAST', countsAsPay: false,
  rules: OFFICIAL_BENEFITS[key].rules, ...more,
});
const own = (more: Partial<BenefitSetup> = {}): BenefitSetup => ({
  id: 'own', name: 'Health card', direction: 'TAKE', official: null, takes: 'LAST', countsAsPay: false, rules: [], ...more,
});
const fixed = (pesos: number, employer = 0, from = '2026-01') =>
  ({ kind: 'FIXED', from, through: null, employeeCentavos: pesos * 100, employerCentavos: employer * 100 }) as const;
const typed = (employee: number | null, employer: number | null = null): TypedAmount => ({
  employeeCentavos: employee === null ? null : employee * 100, employerCentavos: employer === null ? null : employer * 100, by: 'Olga', at: 'then',
});

interface Case extends Partial<Omit<BenefitContext, 'grossCentavos' | 'salaryCentavos'>> {
  period?: Period;
  setting?: PeriodSetting;
  gross: number | null;
  salary?: number;
  typed?: Record<string, TypedAmount>;
}
function items(benefits: BenefitSetup[], c: Case): PayItem[] {
  const period = c.period ?? SECOND;
  const place = placeInMonth(c.setting ?? TWICE, period);
  return payItems(benefits, (id) => c.typed?.[id], {
    name: 'Ana', period, place, isLast: place.isLast, daysWithoutRate: 0, earlier: [], notLocked: [],
    paidBy: c.salary ? 'month' : 'day', ...c,
    grossCentavos: c.gross === null ? null : Math.round(c.gross * 100),
    salaryCentavos: c.salary ? c.salary * 100 : null,
  });
}
/** What a locked period leaves for the next one, as pay.service.ts makes it. */
const lockedAs = (period: Period, gross: number, was: PayItem[] = []): EarlierPay => ({
  ...period, grossCentavos: Math.round(gross * 100),
  countedCentavos: was.filter((i) => i.countsAsPay).reduce((n, i) => n + i.employeeCentavos!, 0),
  taken: Object.fromEntries(was.map((i) => [i.benefitId, { employee: i.employeeCentavos ?? 0, employer: i.employerCentavos ?? 0 }])),
});
/** Employee and employer in pesos. */
const both = (i: PayItem) => [i, i].map((x, n) => { const v = n ? x.employerCentavos : x.employeeCentavos; return v === null ? null : v / 100; });

describe('only in the last period of the month (the default)', () => {
  const three = [official('sss'), official('philhealth'), official('pagibig')];

  it('twice a month on 20,000: nothing on the 15th, everything at the end', () => {
    const first = items(three, { period: FIRST, gross: 10_000, salary: 20_000 });
    expect(first.map(both)).toEqual([[0, 0], [0, 0], [0, 0]]);
    expect(first[0]).toMatchObject({ note: 'Comes with the last pay of December 2026', missing: [] });
    expect(finalPay(10_000_00, first)).toEqual({ additionsCentavos: 0, deductionsCentavos: 0, netCentavos: 10_000_00, employerCentavos: 0 });

    // SSS on 20,000: 5% = 1,000, employer 10% = 2,000 + EC 30. PhilHealth 2.5% = 500 each. Pag-IBIG 2% of 10,000 = 200 each
    const second = items(three, { gross: 10_000, salary: 20_000, earlier: [lockedAs(FIRST, 10_000, first)] });
    expect(second.map(both)).toEqual([[1_000, 2_030], [500, 500], [200, 200]]);
    // 10,000 - 1,000 - 500 - 200 = 8,300; employer 2,030 + 500 + 200 = 2,730
    expect(finalPay(10_000_00, second)).toEqual({ additionsCentavos: 0, deductionsCentavos: 1_700_00, netCentavos: 8_300_00, employerCentavos: 2_730_00 });
    expect(second[0]).toMatchObject({
      how: ['Pay of the month ₱20,000.00: Dec 1 to 15 ₱10,000.00 + Dec 16 to 31 ₱10,000.00', 'Table, ₱19,750.00 to ₱20,249.99: ₱1,000.00, employer ₱2,030.00'],
      rule: { from: '2025-01', issuance: 'SSS Circular 2024-006', checkedOn: '2026-12-22', source: expect.stringContaining('sss.gov.ph') },
    });
    expect(second[1].how).toEqual(['Monthly salary ₱20,000.00', '2.5% of ₱20,000.00 = ₱500.00, employer ₱500.00']);
    expect(second[2].how).toEqual(['Monthly salary ₱20,000.00', 'Counts as ₱10,000.00, the highest', '2% of ₱10,000.00 = ₱200.00, employer ₱200.00']);
  });

  it('days taken off lower SSS (what was earned), not PhilHealth (the salary)', () => {
    // 20,000 - 3,000 = 17,000 → SSS 850; PhilHealth stays 500
    const list = items(three, { gross: 7_000, salary: 20_000, earlier: [lockedAs(FIRST, 10_000)] });
    expect(list.map(both)).toEqual([[850, 1_730], [500, 500], [200, 200]]);
  });

  it('daily pay: SSS and Pag-IBIG from what was earned, PhilHealth is asked for', () => {
    // 6,710 + 7,320 = 14,030 → credit 14,000: 700, 1,400 + 10. Pag-IBIG 2% of 10,000
    const list = items(three, { gross: 7_320, earlier: [lockedAs(FIRST, 6_710)] });
    expect(list.map(both)).toEqual([[700, 1_410], [null, null], [200, 200]]);
    expect(list[1]).toMatchObject({ missing: ['employee', 'employer'], note: 'PhilHealth goes by a monthly salary, and Ana is paid by the day. Type the amount.' });
    // The unknown one is not in net pay: 7,320 - 700 - 200
    expect(finalPay(7_320_00, list).netCentavos).toBe(6_420_00);
  });

  it('someone who leaves on the 10th pays the month then', () => {
    const [sss] = items([official('sss')], { period: FIRST, gross: 6_000, isLast: true });
    expect(both(sss)).toEqual([300, 610]); // 6,000 → 300, 600 + 10
  });

  it('an earlier period that is not locked: no guess', () => {
    const list = items(three, { gross: 10_000, salary: 20_000, notLocked: [FIRST] });
    // The salary alone decides PhilHealth, and Pag-IBIG from 10,000 on
    expect(list.map(both)).toEqual([[null, null], [500, 500], [200, 200]]);
    expect(list[0].note).toBe("Dec 1 to 15 is not locked, so the month's pay isn't known. Lock that first, or type the amount.");
  });

  it('days without a rate: no guess', () => {
    expect(both(items([official('sss')], { gross: 5_000, daysWithoutRate: 2 })[0])).toEqual([null, null]);
    expect(both(items([official('sss')], { gross: 5_000, earlier: [{ ...lockedAs(FIRST, 0), grossCentavos: null }] })[0])).toEqual([null, null]);
  });

  it('nothing earned all month: nothing taken, and it says so', () => {
    // PhilHealth too: a daily rate has no monthly salary to go by, but there is no pay to ask about
    for (const i of items([official('sss'), official('philhealth')], { gross: 0, earlier: [lockedAs(FIRST, 0)] })) expect(i).toMatchObject({ employeeCentavos: 0, employerCentavos: 0, missing: [], note: 'No pay to work it out from. Type an amount if one is due.' });
  });

  it('no rate, so no pay from here: nothing is worked out or asked for', () => {
    const list = items([...three, own({ rules: [fixed(100)] })], { gross: null });
    expect(list.flatMap((i) => [i.employeeCentavos, ...i.missing])).toEqual([0, 0, 0, 0]);
    expect(finalPay(null, list).netCentavos).toBeNull();
  });
});

describe('the short note', () => {
  const short = (b: BenefitSetup, c: Case) => items([b], c)[0].short;
  it('says the basis, the bracket or percentage, and the employee share', () => {
    expect(short(official('sss'), { gross: 18_000 })).toBe('Pay of ₱18,000 is in the ₱17,750 to ₱18,249.99 bracket, employee share ₱900');
    expect(short(official('sss'), { gross: 90_000 })).toBe('Pay of ₱90,000 is in the ₱34,750 and up bracket, employee share ₱1,750');
    expect(short(official('philhealth'), { gross: 10_000, salary: 20_000 })).toBe('2.5% of the monthly salary of ₱20,000, employee share ₱500');
    expect(short(official('philhealth'), { gross: 4_000, salary: 8_000 })).toBe('Monthly salary of ₱8,000 counts as ₱10,000, the lowest: 2.5%, employee share ₱250');
    expect(short(official('pagibig'), { gross: 14_030 })).toBe('Pay of ₱14,030 counts as ₱10,000, the highest: 2%, employee share ₱200');
    expect(short(official('pagibig'), { gross: 1_500 })).toBe('1% of the pay of ₱1,500, employee share ₱15');
    expect(short(own({ rules: [fixed(100)] }), { gross: 5_000 })).toBe('₱100.00 a month');
  });
  it('says when it is part of a month, or when some was taken before', () => {
    expect(short(official('sss', { takes: 'SPLIT' }), { period: FIRST, gross: 9_000 })).toBe('Pay of ₱18,000 is in the ₱17,750 to ₱18,249.99 bracket, employee share ₱900. 1 of 2 parts of the month now');
    const first = items([official('sss')], { period: FIRST, gross: 9_000, typed: { sss: typed(300) } });
    expect(short(official('sss'), { gross: 9_000, earlier: [lockedAs(FIRST, 9_000, first)] })).toMatch(/share ₱900\. ₱300 was taken earlier this month$/);
  });
  it('is not there when nothing was worked out', () => {
    expect(short(official('philhealth'), { gross: 9_000 })).toBeNull();
    expect(short(official('sss'), { period: FIRST, gross: 9_000 })).toBeNull();
  });
});

describe('split over the month', () => {
  const sss = official('sss', { takes: 'SPLIT' });

  it('a fixed amount in two periods adds up to the centavo', () => {
    // 333.33: half is 166.665 → 166.67, then 166.66. Employer 100.01: 50.01, then 50.00
    const rule = { ...fixed(0), employeeCentavos: 333_33, employerCentavos: 100_01 };
    const benefit = own({ takes: 'SPLIT', rules: [rule] });
    const first = items([benefit], { period: FIRST, gross: 5_000 });
    const second = items([benefit], { gross: 5_000, earlier: [lockedAs(FIRST, 5_000, first)] });
    expect([both(first[0]), both(second[0])]).toEqual([[166.67, 50.01], [166.66, 50]]);
  });

  it('SSS on uneven pay: the first at its pace, the last settles the real month', () => {
    // 9,000 x 2 = 18,000 → 900 and 1,830; half = 450 and 915
    const first = items([sss], { period: FIRST, gross: 9_000 });
    expect(both(first[0])).toEqual([450, 915]);
    // 9,000 + 11,000 = 20,000 → 1,000 and 2,030; left 550 and 1,115
    const second = items([sss], { gross: 11_000, earlier: [lockedAs(FIRST, 9_000, first)] });
    expect(both(second[0])).toEqual([550, 1_115]);
  });

  it('too much taken at first is given back at the end', () => {
    // 1,000 typed on the 15th, and no more pay after it: 15,000 → 750 and 1,530, so 250 back
    const byHand = items([sss], { period: FIRST, gross: 15_000, typed: { sss: typed(1_000, 1_530) } });
    const [last] = items([sss], { gross: 0, earlier: [lockedAs(FIRST, 15_000, byHand)] });
    expect(both(last)).toEqual([-250, 0]);
    expect(last.how.at(-1)).toBe('₱1,000.00 was taken earlier this month: ₱250.00 too much, given back');
    expect(finalPay(0, [last]).netCentavos).toBe(250_00);
  });

  it('weekly: four weeks end in December, and they add up', () => {
    // Weeks from Monday Nov 30: ending Dec 6, 13, 20, 27. 5,000 a week = 20,000 → 1,000: 250 each
    const setting: PeriodSetting = { schedule: 'WEEKLY', firstDay: '2026-11-30' };
    const earlier: EarlierPay[] = [];
    const taken: number[] = [];
    for (const [from, to] of [['2026-11-30', '2026-12-06'], ['2026-12-07', '2026-12-13'], ['2026-12-14', '2026-12-20'], ['2026-12-21', '2026-12-27']]) {
      const list = items([sss], { period: { from, to }, setting, gross: 5_000, earlier: [...earlier] });
      taken.push(both(list[0])[0]!);
      earlier.push(lockedAs({ from, to }, 5_000, list));
    }
    expect(taken).toEqual([250, 250, 250, 250]);
  });
});

describe('every period by itself', () => {
  it('a percentage of that pay, and a fixed amount', () => {
    const percent = { kind: 'PERCENT', from: '2026-01', through: null, floorCentavos: null, capCentavos: null, employeeRate: 150, employerRate: 50 } as const;
    // 1.5% of 9,333.33 = 139.99995 → 140.00; 0.5% = 46.67
    const list = items([own({ takes: 'EVERY', rules: [percent] }), own({ id: 'b', name: 'Uniform', takes: 'EVERY', rules: [fixed(75)] })], { period: FIRST, gross: 9_333.33 });
    expect(list.map(both)).toEqual([[140, 46.67], [75, 0]]);
  });
});

describe('typed amounts', () => {
  it('replace the calculated one for this payday, which stays visible', () => {
    const earlier = [lockedAs(FIRST, 10_000)];
    const [i] = items([official('sss')], { gross: 10_000, earlier, typed: { sss: typed(800) } });
    expect(both(i)).toEqual([800, 2_030]);
    expect(i).toMatchObject({ calculated: { employee: 1_000_00, employer: 2_030_00 }, typed: { employee: true, employer: false, by: 'Olga' } });
  });

  it('typed on the 15th counts as taken at the end', () => {
    const first = items([official('sss')], { period: FIRST, gross: 10_000, typed: { sss: typed(300) } });
    expect(both(first[0])).toEqual([300, 0]);
    const [last] = items([official('sss')], { gross: 10_000, earlier: [lockedAs(FIRST, 10_000, first)] });
    expect(both(last)).toEqual([700, 2_030]);
  });

  it('0 is an amount too', () => {
    expect(both(items([official('sss')], { gross: 20_000, typed: { sss: typed(0) } })[0])[0]).toBe(0);
  });

  it('a benefit without a rule is what was typed, else nothing', () => {
    expect(items([own()], { gross: 5_000 })[0]).toMatchObject({ employeeCentavos: 0, note: null, missing: [] });
    expect(both(items([own()], { gross: 5_000, typed: { own: typed(1_500) } })[0])).toEqual([1_500, 0]);
  });
});

describe('months without a confirmed rate', () => {
  const january: Period = { from: '2027-01-16', to: '2027-01-31' };
  const all = [official('sss'), official('philhealth'), official('pagibig')];

  it('January 2027: a plain note and nothing taken, until it is typed', () => {
    const list = items(all, { period: january, gross: 10_000, salary: 20_000, earlier: [lockedAs({ from: '2027-01-01', to: '2027-01-15' }, 10_000)] });
    expect(list.map((i) => i.note)).toEqual(['SSS', 'PhilHealth', 'Pag-IBIG'].map((n) => `No confirmed ${n} rates for January 2027 yet. Type the amount.`));
    expect(list.every((i) => i.missing.length === 2)).toBe(true);
    expect(finalPay(10_000_00, list)).toMatchObject({ deductionsCentavos: 0, netCentavos: 10_000_00 });
    const done = items(all, { period: january, gross: 10_000, salary: 20_000, typed: { sss: typed(1_000, 2_030), philhealth: typed(500, 500), pagibig: typed(200, 200) } });
    expect(done.map((i) => [i.note, i.missing])).toEqual([[null, []], [null, []], [null, []]]);
    expect(finalPay(10_000_00, done)).toMatchObject({ netCentavos: 8_300_00, employerCentavos: 2_730_00 });
  });

  it('the first half of January asks for nothing: it comes at the end', () => {
    const [i] = items([official('sss')], { period: { from: '2027-01-01', to: '2027-01-15' }, gross: 10_000 });
    expect(i).toMatchObject({ missing: [], note: 'Comes with the last pay of January 2027' });
  });

  it("a place's own rule: the one of the month, and nothing before its first", () => {
    const benefit = own({ rules: [{ ...fixed(100, 0, '2026-11'), through: '2026-12' }, fixed(150, 0, '2027-01')] });
    expect(both(items([benefit], { gross: 5_000 })[0])[0]).toBe(100);
    expect(both(items([benefit], { period: january, gross: 5_000 })[0])[0]).toBe(150);
    expect(items([benefit], { period: { from: '2026-10-16', to: '2026-10-31' }, gross: 5_000 })[0]).toMatchObject({ employeeCentavos: 0, note: 'Starts in November 2026', missing: [] });
  });
});

describe('additions', () => {
  it('count as pay for SSS when the place says so, never for PhilHealth', () => {
    const allowance = (countsAsPay: boolean) => own({ id: 'a', name: 'Transport', direction: 'ADD', takes: 'EVERY', countsAsPay, rules: [fixed(1_000)] });
    const run = (counts: boolean) => {
      const list = [allowance(counts), official('sss'), official('philhealth')];
      const first = items(list, { period: FIRST, gross: 8_000, salary: 16_000 });
      return items(list, { gross: 8_000, salary: 16_000, earlier: [lockedAs(FIRST, 8_000, first)] });
    };
    expect(run(true)[1].short).toBe('Pay of ₱18,000 is in the ₱17,750 to ₱18,249.99 bracket, employee share ₱900');
    const [, pagibig] = items([allowance(true), official('pagibig')], { gross: 8_000, salary: 16_000 });
    expect(pagibig.short).toBe('Monthly salary with additions of ₱17,000 counts as ₱10,000, the highest: 2%, employee share ₱200');
    // 16,000 + 2 x 1,000 = 18,000 → 900; without: 16,000 → 800. PhilHealth 2.5% of 16,000 both times
    expect(run(true).map((i) => both(i)[0])).toEqual([1_000, 900, 400]);
    expect(run(false).map((i) => both(i)[0])).toEqual([1_000, 800, 400]);
    expect(finalPay(8_000_00, run(true)).netCentavos).toBe((8_000 + 1_000 - 900 - 400) * 100);
  });
});

it('deductions above the pay give a net below zero, for the lock to stop', () => {
  // 100 earned: SSS 250 (lowest bracket) → -150
  expect(finalPay(100_00, items([official('sss')], { gross: 100 })).netCentavos).toBe(-150_00);
});

describe('where a period is in its month', () => {
  const at = (setting: PeriodSetting, from: string, to: string) => {
    const { month, isLast, done, of } = placeInMonth(setting, { from, to });
    return [month, isLast, done, of];
  };
  it('by the setting', () => {
    expect(at(TWICE, '2027-02-16', '2027-02-28')).toEqual(['2027-02', true, 2, 2]);
    expect(at({ schedule: 'MONTHLY', firstDay: null }, '2026-12-01', '2026-12-31')).toEqual(['2026-12', true, 1, 1]);
    const weekly: PeriodSetting = { schedule: 'WEEKLY', firstDay: '2026-11-30' };
    expect(at(weekly, '2026-12-21', '2026-12-27')).toEqual(['2026-12', true, 4, 4]);
    expect(at(weekly, '2026-12-28', '2027-01-03')).toEqual(['2027-01', false, 1, 5]);
  });
  it('own dates: the last when another one as long would end in the next month', () => {
    const own: PeriodSetting = { schedule: 'OWN_DATES', firstDay: null };
    expect(at(own, '2026-12-01', '2026-12-15')).toEqual(['2026-12', false, 15, 31]);
    expect(at(own, '2026-11-26', '2026-12-10')).toEqual(['2026-12', false, 10, 31]);
    expect(at(own, '2026-12-11', '2026-12-25')).toEqual(['2026-12', true, 25, 31]);
    expect(at(own, '2026-12-16', '2026-12-31')).toEqual(['2026-12', true, 31, 31]);
  });
});
