import { DE_MINIMIS_RULES, TAX_RULES, TAX_SOURCES, TaxTable, taxRuleOn } from './tax-tables';
import {
  deMinimisPart,
  overYearlyLimit,
  taxablePay,
  TaxablePayInput,
  withholdingTax,
  WithholdingInput,
  yearEndTax,
  YearEndInput,
} from './withholding-tax';

const P = (pesos: number) => Math.round(pesos * 100);
const payday = (more: Partial<WithholdingInput> = {}) =>
  withholdingTax({
    schedule: 'MONTHLY', paidOn: '2026-12-15', regularCentavos: 0, supplementaryCentavos: 0, minimumWage: false,
    earlierEmployer: false, cumulativeBefore: false, yearSoFar: null, ...more,
  });
const taxOf = (schedule: WithholdingInput['schedule'], pesos: number, more: Partial<WithholdingInput> = {}) =>
  payday({ schedule, regularCentavos: P(pesos), ...more }).centavos;
const year = (more: Partial<YearEndInput> = {}) =>
  yearEndTax({
    year: 2026, taxableCentavos: 0, withheldCentavos: 0, thirteenthAndOtherCentavos: 0, otherEmployer: 'NONE', monthsMissing: [], ...more,
  });

/**
 * The BIR's own examples, from RR 11-2018, pages 27 to 37. They are for 2018, so they go through the table of 2018.
 */
describe("the BIR's worked examples", () => {
  const paidOn = '2018-06-30';

  it.each([
    ['6, daily', 'DAILY', 2_500, 0, 448.56],
    ['7, weekly', 'WEEKLY', 9_500, 0, 1_028.92],
    ['8, twice a month', 'TWICE_A_MONTH', 15_500, 0, 1_016.6],
    // The two together are over 166,667, and still 30%: only regular pay picks the bracket
    ['9, with extra pay', 'MONTHLY', 165_000, 5_000, 41_833.23],
  ] as const)('illustration %s', (_, schedule, regular, extra, tax) => {
    expect(taxOf(schedule, regular, { paidOn, supplementaryCentavos: P(extra) })).toBe(P(tax));
  });

  const months = (regular: number, extras: number[]) => {
    const soFar = { taxableCentavos: 0, withheldCentavos: 0, units: 0 };
    return extras.map((extra) => {
      const t = payday({ paidOn, regularCentavos: P(regular), supplementaryCentavos: P(extra), yearSoFar: { ...soFar } });
      expect(t.method).toBe('CUMULATIVE');
      soFar.taxableCentavos += P(regular + extra);
      soFar.withheldCentavos += t.centavos!;
      soFar.units += 1;
      return t.centavos! / 100;
    });
  };
  it('illustration 10, regular pay too low to be taxed, with commission', () => {
    expect(months(15_000, [20_000, 15_000, 25_000])).toEqual([2_916.75, 1_750.05, 4_083.45]);
  });
  it('illustration 11, extra pay as much as regular pay', () => {
    expect(months(15_000, [15_000, 15_000, 20_000])).toEqual([1_833.4, 1_833.4, 2_833.39]);
  });

  it('illustration 12, an employer before this one', () => {
    const month = (units: number, before: number, withheld: number) =>
      taxOf('MONTHLY', 35_000, {
        paidOn, earlierEmployer: true, yearSoFar: { units, taxableCentavos: P(before), withheldCentavos: P(withheld) },
      })! / 100;
    // The BIR has 2,833.35: it writes 1,976.25 for 1,976.258, and rounds up everywhere else. 7 x 1,976.26 here
    expect(month(6, 180_000, 11_000.4)).toBe(2_833.42);
    expect(month(7, 215_000, 13_833.75)).toBe(2_833.45);
    expect(month(8, 250_000, 16_667.2)).toBe(2_833.37);
    expect(month(9, 285_000, 19_500.57)).toBe(2_833.43);
    expect(month(10, 320_000, 22_334)).toBe(2_833.45);
  });

  const other = (taxable: number, withheld: number) => ({ taxableCentavos: P(taxable), withheldCentavos: P(withheld), benefitsCentavos: 0 });
  it.each([
    ['13, leaves in June', { taxableCentavos: P(720_000), withheldCentavos: P(134_164.5), leaves: true }, 110_000, -24_164.5],
    ['14, another employer', { taxableCentavos: P(795_000), withheldCentavos: P(178_997.4), otherEmployer: other(720_000, 134_164.5) }, 344_500, 31_338.1],
    ['15.1, to take', { taxableCentavos: P(610_000), withheldCentavos: P(73_334.25), thirteenthAndOtherCentavos: P(60_000) }, 82_500, 9_165.75],
    ['15.2, to give back', { taxableCentavos: P(150_000), withheldCentavos: P(4_167), thirteenthAndOtherCentavos: P(30_000), otherEmployer: other(125_000, 4_167) }, 5_000, -3_334],
  ] as [string, Partial<YearEndInput>, number, number][])('illustration %s', (_, input, due, difference) => {
    expect(year({ year: 2018, ...input })).toMatchObject({ dueCentavos: P(due), differenceCentavos: P(difference), missing: null });
  });

  it('illustration 4, minimum wage with commission: only the commission is taxed pay', () => {
    const t = taxablePay({
      minimumWage: true, basicCentavos: P(175_000), missedCentavos: 0, contributions: [],
      premiums: [
        { kind: 'OVERTIME', name: 'Overtime', direction: 'ADD', centavos: P(40_000) },
        { kind: 'NIGHT', name: 'Night pay', direction: 'ADD', centavos: P(25_000) },
      ],
      additions: [{ name: 'Commission', centavos: P(20_000), tax: 'EXTRA' }],
    });
    expect(t).toMatchObject({ freeCentavos: P(240_000), taxableCentavos: P(20_000), missing: null });
    expect(year({ year: 2018, taxableCentavos: t.taxableCentavos }).dueCentavos).toBe(0);
  });
});

/** Typed over from Annex E and the BIR's page: from | tax on that | percent of the rest. */
const ANNEX_E: Record<TaxTable, [number, number, number][]> = {
  DAILY: [[685, 0, 15], [1096, 61.65, 20], [2192, 280.85, 25], [5479, 1102.6, 30], [21918, 6034.3, 35]],
  WEEKLY: [[4808, 0, 15], [7692, 432.6, 20], [15385, 1971.2, 25], [38462, 7740.45, 30], [153846, 42355.65, 35]],
  TWICE_A_MONTH: [[10417, 0, 15], [16667, 937.5, 20], [33333, 4270.7, 25], [83333, 16770.7, 30], [333333, 91770.7, 35]],
  MONTHLY: [[20833, 0, 15], [33333, 1875, 20], [66667, 8541.8, 25], [166667, 33541.8, 30], [666667, 183541.8, 35]],
};

describe('the table from 2023, at every edge', () => {
  const edges = (Object.keys(ANNEX_E) as TaxTable[]).flatMap((t) =>
    ANNEX_E[t].map(([from, base, percent], i) => [t, from, base, percent, i ? ANNEX_E[t][i - 1][2] : 0] as const),
  );
  it.each(edges)('%s from %d', (schedule, from, base, percent, percentBefore) => {
    // A centavo of pay is at most 0.35 centavo of tax, so a centavo around the edge changes nothing
    expect(taxOf(schedule, from - 0.01)).toBe(P(base));
    expect(taxOf(schedule, from)).toBe(P(base));
    expect(taxOf(schedule, from + 0.01)).toBe(P(base));
    // 100 pesos around it shows which percentage is used on each side
    expect(taxOf(schedule, from - 100)).toBe(P(base) - percentBefore * 100);
    expect(taxOf(schedule, from + 100)).toBe(P(base) + percent * 100);
    // Extra pay is taxed at the bracket of the regular pay, a centavo below the edge and on it
    const extra = (regular: number) => payday({ schedule, regularCentavos: P(regular), supplementaryCentavos: P(200) });
    if (percentBefore) expect(extra(from - 0.01).centavos).toBe(P(base) + percentBefore * 200);
    if (percentBefore) expect(extra(from).centavos).toBe(P(base) + percent * 200);
  });

  it.each([
    [250_000, 0, 15, 0], [400_000, 22_500, 20, 15], [800_000, 102_500, 25, 20], [2_000_000, 402_500, 30, 25], [8_000_000, 2_202_500, 35, 30],
  ])('a year, from %d', (from, base, percent, percentBefore) => {
    const due = (pesos: number) => year({ taxableCentavos: P(pesos) }).dueCentavos;
    for (const at of [from - 0.01, from, from + 0.01]) expect(due(at)).toBe(P(base));
    expect(due(from - 100)).toBe(P(base) - percentBefore * 100);
    expect(due(from + 100)).toBe(P(base) + percent * 100);
  });

  it('rounds half a centavo up', () => {
    // 15% of 0.10 = 1.5 centavos, of 0.09 = 1.35
    expect(taxOf('MONTHLY', 20_833.1)).toBe(2);
    expect(taxOf('MONTHLY', 20_833.09)).toBe(1);
  });
});

describe('other paydays', () => {
  it('every 2 weeks: half through the weekly table, times 2', () => {
    // 10,000 a week: 432.60 + 20% of 2,308 = 894.20
    expect(payday({ schedule: 'TWO_WEEKS', regularCentavos: P(20_000) })).toMatchObject({ centavos: P(1_788.4), method: 'TABLE' });
  });
  it('own dates: a day through the daily table, times the days', () => {
    // 1,500 a day: 61.65 + 20% of 404 = 142.45
    expect(taxOf('OWN_DATES', 15_000, { days: 10 })).toBe(P(1_424.5));
    expect(payday({ schedule: 'OWN_DATES', regularCentavos: P(15_000) })).toMatchObject({ centavos: null, missing: expect.stringContaining('How many days') });
    expect(taxOf('OWN_DATES', 15_000, { days: 0 })).toBeNull();
  });
});

describe('by the year so far', () => {
  const soFar = { taxableCentavos: P(20_000), withheldCentavos: 0, units: 2 };
  it.each([
    ['regular pay on the limit', 10_417, 1, 'CUMULATIVE'],
    ['a centavo over it', 10_417.01, 1, 'TABLE'],
    ['no extra pay', 10_000, 0, 'TABLE'],
    ['as much extra as regular', 12_000, 12_000, 'CUMULATIVE'],
    ['a centavo less', 12_000, 11_999.99, 'TABLE'],
  ])('%s', (_, regular, extra, method) => {
    expect(taxMethod(regular, extra)).toBe(method);
  });
  const taxMethod = (regular: number, extra: number) =>
    payday({ schedule: 'TWICE_A_MONTH', regularCentavos: P(regular), supplementaryCentavos: P(extra), yearSoFar: soFar }).method;

  it('stays that way for the rest of the year, and is known to need the year', () => {
    expect(payday({ regularCentavos: P(30_000), cumulativeBefore: true, yearSoFar: soFar }).method).toBe('CUMULATIVE');
    expect(payday({ regularCentavos: P(10_000), supplementaryCentavos: P(500) })).toMatchObject({ centavos: null, missing: expect.stringContaining('not known') });
    expect(payday({ regularCentavos: P(30_000), earlierEmployer: null })).toMatchObject({ centavos: null, missing: expect.stringContaining('another employer') });
  });
  it('takes nothing when more was taken already', () => {
    const t = payday({ regularCentavos: P(10_000), supplementaryCentavos: P(100), yearSoFar: { ...soFar, withheldCentavos: P(500) } });
    expect(t.centavos).toBe(0);
    expect(t.how.join()).toContain('gives it back');
  });
});

describe('minimum wage', () => {
  const minimum = { minimumWage: true, earlierEmployer: null } as const;
  it('no tax on the wage; other pay goes through the table by itself', () => {
    expect(payday(minimum)).toMatchObject({ centavos: 0, method: 'MINIMUM_WAGE' });
    expect(payday({ ...minimum, supplementaryCentavos: P(20_833) }).centavos).toBe(0);
    expect(payday({ ...minimum, supplementaryCentavos: P(21_833) }).centavos).toBe(P(150));
  });
  it('extra for rest days only matters when it changes the tax', () => {
    expect(payday({ ...minimum, openCentavos: P(20_833) }).centavos).toBe(0);
    expect(payday({ ...minimum, openCentavos: P(20_933) })).toMatchObject({ centavos: null, missing: expect.stringContaining('rest days') });
    expect(year({ openCentavos: P(250_100) })).toMatchObject({ dueCentavos: null, missing: expect.stringContaining('rest days') });
  });
  it('asks when nobody answered', () => {
    expect(payday({ minimumWage: null, regularCentavos: 100 })).toMatchObject({ centavos: null, missing: expect.stringContaining('minimum wage') });
  });
});

describe('what is taxed', () => {
  const pay = (more: Partial<TaxablePayInput> = {}) =>
    taxablePay({ minimumWage: false, basicCentavos: P(15_000), missedCentavos: 0, premiums: [], additions: [], contributions: [], ...more });
  const line = (kind: TaxablePayInput['premiums'][number]['kind'], pesos: number | null, direction: 'ADD' | 'TAKE' = 'ADD') => ({
    kind, name: kind, direction, centavos: pesos === null ? null : P(pesos),
  });
  const lines = [
    line('OVERTIME', 100), line('NIGHT', 20), line('REST_DAY', 300), line('SPECIAL_DAY', 400), line('REGULAR_HOLIDAY', 5_000),
    line('HOLIDAY_NOT_WORKED', 600), line('PAID_LEAVE', 700), line('LATE', 50, 'TAKE'), line('ABSENT', 1_000, 'TAKE'),
    line('UNPAID_LEAVE', 200, 'TAKE'), line('LIMIT', 10),
  ];
  const contributions = [{ name: 'SSS', centavos: P(750) }, { name: 'PhilHealth', centavos: P(375) }];

  it('ordinary pay: everything, regular and extra apart, contributions off', () => {
    expect(pay({ premiums: lines, missedCentavos: P(500), contributions })).toMatchObject({
      // 15,000 - 500 + 700 - 50 - 1,000 - 200 + 10 = 13,960, less 1,125
      regularCentavos: P(12_835), supplementaryCentavos: P(6_420), openCentavos: 0, taxableCentavos: P(19_255), freeCentavos: 0,
    });
  });
  it('minimum wage: only additions, and rest and special days apart', () => {
    const additions = [{ name: 'Commission', centavos: P(2_000), tax: 'EXTRA' as const }];
    const t = { minimumWage: true, premiums: lines, contributions };
    // Free: 15,000 + 700 - 50 - 1,000 - 200 + 10 + 100 + 20 + 5,000 + 600
    expect(pay(t)).toMatchObject({ regularCentavos: 0, supplementaryCentavos: 0, openCentavos: P(700), taxableCentavos: 0, freeCentavos: P(20_180) });
    expect(pay({ ...t, additions })).toMatchObject({ regularCentavos: 0, supplementaryCentavos: P(875), taxableCentavos: P(875) });
  });
  it('additions go where the place says', () => {
    const additions = (['REGULAR', 'EXTRA', 'BENEFIT', 'FREE'] as const).map((tax, i) => ({ name: tax, tax, centavos: P(10 ** i) }));
    expect(pay({ additions })).toMatchObject({
      regularCentavos: P(15_001), supplementaryCentavos: P(10), benefitsCentavos: P(100), freeCentavos: P(1_000), taxableCentavos: P(15_011),
    });
  });
  it('contributions beyond the regular pay come off the rest, and the year keeps what is below zero', () => {
    expect(pay({ basicCentavos: P(500), premiums: [line('OVERTIME', 400)], contributions })).toMatchObject({
      regularCentavos: 0, supplementaryCentavos: 0, taxableCentavos: P(-225),
    });
    expect(pay({ basicCentavos: P(1_000), premiums: [line('OVERTIME', 400)], contributions })).toMatchObject({ supplementaryCentavos: P(275) });
    expect(pay({ contributions: [{ name: 'SSS', centavos: P(-100) }] }).regularCentavos).toBe(P(15_100));
  });
  it.each([
    [{ minimumWage: null }, 'minimum wage'],
    [{ basicCentavos: null }, 'no rate'],
    [{ additions: [{ name: 'Rice', centavos: 1, tax: null }] }, 'Say whether Rice is taxed'],
    [{ premiums: [line('LATE', null, 'TAKE')] }, 'LATE has no amount'],
    [{ contributions: [{ name: 'SSS', centavos: null }] }, 'SSS has no amount'],
    [{ missedCentavos: 0.5 }, 'not right'],
  ] as [Partial<TaxablePayInput>, string][])('asks: %j', (input, why) => {
    expect(pay(input).missing).toContain(why);
  });
});

describe('free up to a limit', () => {
  const benefits = (earlierCentavos: number | null, nowCentavos: number, paidOn = '2026-12-15') => overYearlyLimit({ paidOn, earlierCentavos, nowCentavos });
  it.each([
    [0, 90_000, 0], [0, 90_000.01, 0.01], [89_999.99, 0.01, 0], [89_999.99, 0.02, 0.01], [60_000, 50_000, 20_000], [95_000, 1_000, 1_000],
  ])('90,000 a year: %d before, %d now, %d over', (before, now, over) => {
    expect(benefits(P(before), P(now))).toMatchObject({ overCentavos: P(over), freeCentavos: P(now) - P(over) });
  });
  it('asks when what came before is not known', () => {
    expect(benefits(null, 1).missing).toContain('not known');
    expect(benefits(null, 0)).toMatchObject({ overCentavos: 0, missing: null });
    expect(benefits(0, 1, '2027-01-15').missing).toContain('Nobody has checked');
  });
  it('small benefits: rice, 2,500 a month from January 6, 2026', () => {
    const rice = (nowCentavos: number, paidOn = '2026-12-15') => deMinimisPart({ key: 'RICE', paidOn, earlierCentavos: P(1_000), nowCentavos });
    expect(rice(P(2_000))).toMatchObject({ freeCentavos: P(1_500), overCentavos: P(500) });
    expect(rice(P(2_000), '2026-01-06').missing).toBeNull();
    expect(rice(P(2_000), '2026-01-05').missing).toContain('Nobody has checked');
    expect(deMinimisPart({ key: 'UNUSED_LEAVE', paidOn: '2026-12-15', earlierCentavos: 0, nowCentavos: 1 }).missing).toContain('12 days a year');
  });
});

describe('the end of the year', () => {
  it('adds benefits over 90,000, of two employers together, once', () => {
    expect(year({ taxableCentavos: P(300_000), thirteenthAndOtherCentavos: P(100_000) }).taxableCentavos).toBe(P(310_000));
    const other = (benefits: number, taxable: number) => ({ taxableCentavos: P(taxable), withheldCentavos: 0, benefitsCentavos: P(benefits) });
    expect(year({ thirteenthAndOtherCentavos: P(50_000), otherEmployer: other(60_000, 100_000) }).taxableCentavos).toBe(P(120_000));
    // The 10,000 over the limit there is in their 100,000 already
    expect(year({ thirteenthAndOtherCentavos: P(50_000), otherEmployer: other(100_000, 100_000) }).taxableCentavos).toBe(P(150_000));
  });
  it('says when to give it back, and never a tax below zero', () => {
    const back = { taxableCentavos: P(-5), withheldCentavos: P(100) };
    expect(year(back)).toMatchObject({ dueCentavos: 0, differenceCentavos: P(-100) });
    expect(year(back).how.join()).toContain('by January 25, 2027');
    expect(year({ ...back, leaves: true }).how.join()).toContain('with the last pay');
  });
  it.each([
    [{ monthsMissing: ['2026-01', '2026-02'] }, 'January 2026, February 2026'],
    [{ otherEmployer: 'UNKNOWN' }, 'Form 2316'],
    [{ year: 2027 }, 'Nobody has checked'],
    [{ taxableCentavos: NaN }, 'not right'],
  ] as [Partial<YearEndInput>, string][])('asks: %j', (input, why) => {
    expect(year(input)).toMatchObject({ dueCentavos: null, differenceCentavos: null, missing: expect.stringContaining(why) });
  });
});

describe('dates and odd input', () => {
  it('2023 to 2026 is one table, and past it nothing is guessed', () => {
    expect(taxOf('MONTHLY', 30_000, { paidOn: '2022-12-31' })).toBe(P(1_833.4));
    expect(taxOf('MONTHLY', 30_000, { paidOn: '2023-01-01' })).toBe(P(1_375.05));
    expect(taxOf('MONTHLY', 30_000, { paidOn: '2026-12-31' })).toBe(P(1_375.05));
    expect(payday({ paidOn: '2027-01-01', regularCentavos: P(30_000) })).toMatchObject({ centavos: null, missing: expect.stringContaining('Jan 1, 2027') });
    expect(taxRuleOn('2017-12-31')).toBeNull();
  });
  it.each([NaN, -1, 0.5, Infinity, 1e15])('never throws: %d', (regularCentavos) => {
    expect(payday({ regularCentavos })).toMatchObject({ centavos: null, missing: expect.stringContaining('not right') });
  });
  it('every rule has a source, and each bracket follows from the one before', () => {
    for (const r of [...TAX_RULES, ...DE_MINIMIS_RULES]) expect(r.sources.every((s) => TAX_SOURCES[s])).toBe(true);
    const now = taxRuleOn('2026-12-31')!;
    for (const table of [...Object.values(now.tables), now.yearly])
      table.slice(1).forEach((b, i) => expect(b.base).toBe(table[i].base + ((b.over - table[i].over) * table[i].percent) / 100));
  });
});
