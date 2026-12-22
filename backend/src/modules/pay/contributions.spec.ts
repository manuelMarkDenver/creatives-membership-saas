import { OFFICIAL_BENEFITS } from './contribution-tables';
import { Benefit, contributions, PercentRule } from './contributions';

type Official = keyof typeof OFFICIAL_BENEFITS;
const KEYS: Official[] = ['sss', 'philhealth', 'pagibig'];
const CALCULATED = { employeeCentavos: null, employerCentavos: null };

const official = (id: Official, more: Partial<Benefit> = {}): Benefit => ({
  id,
  ...OFFICIAL_BENEFITS[id],
  on: true,
  typed: CALCULATED,
  alreadyTakenCentavos: 0,
  ...more,
});
/** A benefit the place made up. */
const own = (more: Partial<Benefit> = {}): Benefit => ({
  id: 'own',
  name: 'Health card',
  on: true,
  rules: [],
  typed: CALCULATED,
  alreadyTakenCentavos: 0,
  ...more,
});
const percent = (more: Partial<PercentRule> = {}): PercentRule => ({
  kind: 'PERCENT',
  from: '2026-01',
  through: null,
  floorCentavos: null,
  capCentavos: null,
  employeeRate: 100,
  employerRate: 0,
  ...more,
});

const at = (
  pesos: number,
  benefits = KEYS.map((k) => official(k)),
  month = '2026-12',
) =>
  contributions({
    month,
    monthlyBasisCentavos: Math.round(pesos * 100),
    benefits,
  });
const one = (pesos: number, benefit: Benefit, month?: string) =>
  at(pesos, [benefit], month).items[0];

/** Employee and employer share in pesos. */
const shares = (id: Official, pesos: number) => {
  const c = one(pesos, official(id));
  return [c.employeeCentavos / 100, c.employerCentavos / 100];
};

/**
 * Typed over from the table on page 2 of SSS Circular 2024-006, in pesos, not worked out:
 * pay from | credit: regular, MPF | employer: regular, MPF, EC, total | employee: regular, MPF, total | both
 */
const SSS_CIRCULAR_2024_006 = `
0      5000  0     500  0    10 510   250  0   250   760
5250   5500  0     550  0    10 560   275  0   275   835
5750   6000  0     600  0    10 610   300  0   300   910
6250   6500  0     650  0    10 660   325  0   325   985
6750   7000  0     700  0    10 710   350  0   350   1060
7250   7500  0     750  0    10 760   375  0   375   1135
7750   8000  0     800  0    10 810   400  0   400   1210
8250   8500  0     850  0    10 860   425  0   425   1285
8750   9000  0     900  0    10 910   450  0   450   1360
9250   9500  0     950  0    10 960   475  0   475   1435
9750   10000 0     1000 0    10 1010  500  0   500   1510
10250  10500 0     1050 0    10 1060  525  0   525   1585
10750  11000 0     1100 0    10 1110  550  0   550   1660
11250  11500 0     1150 0    10 1160  575  0   575   1735
11750  12000 0     1200 0    10 1210  600  0   600   1810
12250  12500 0     1250 0    10 1260  625  0   625   1885
12750  13000 0     1300 0    10 1310  650  0   650   1960
13250  13500 0     1350 0    10 1360  675  0   675   2035
13750  14000 0     1400 0    10 1410  700  0   700   2110
14250  14500 0     1450 0    10 1460  725  0   725   2185
14750  15000 0     1500 0    30 1530  750  0   750   2280
15250  15500 0     1550 0    30 1580  775  0   775   2355
15750  16000 0     1600 0    30 1630  800  0   800   2430
16250  16500 0     1650 0    30 1680  825  0   825   2505
16750  17000 0     1700 0    30 1730  850  0   850   2580
17250  17500 0     1750 0    30 1780  875  0   875   2655
17750  18000 0     1800 0    30 1830  900  0   900   2730
18250  18500 0     1850 0    30 1880  925  0   925   2805
18750  19000 0     1900 0    30 1930  950  0   950   2880
19250  19500 0     1950 0    30 1980  975  0   975   2955
19750  20000 0     2000 0    30 2030  1000 0   1000  3030
20250  20000 500   2000 50   30 2080  1000 25  1025  3105
20750  20000 1000  2000 100  30 2130  1000 50  1050  3180
21250  20000 1500  2000 150  30 2180  1000 75  1075  3255
21750  20000 2000  2000 200  30 2230  1000 100 1100  3330
22250  20000 2500  2000 250  30 2280  1000 125 1125  3405
22750  20000 3000  2000 300  30 2330  1000 150 1150  3480
23250  20000 3500  2000 350  30 2380  1000 175 1175  3555
23750  20000 4000  2000 400  30 2430  1000 200 1200  3630
24250  20000 4500  2000 450  30 2480  1000 225 1225  3705
24750  20000 5000  2000 500  30 2530  1000 250 1250  3780
25250  20000 5500  2000 550  30 2580  1000 275 1275  3855
25750  20000 6000  2000 600  30 2630  1000 300 1300  3930
26250  20000 6500  2000 650  30 2680  1000 325 1325  4005
26750  20000 7000  2000 700  30 2730  1000 350 1350  4080
27250  20000 7500  2000 750  30 2780  1000 375 1375  4155
27750  20000 8000  2000 800  30 2830  1000 400 1400  4230
28250  20000 8500  2000 850  30 2880  1000 425 1425  4305
28750  20000 9000  2000 900  30 2930  1000 450 1450  4380
29250  20000 9500  2000 950  30 2980  1000 475 1475  4455
29750  20000 10000 2000 1000 30 3030  1000 500 1500  4530
30250  20000 10500 2000 1050 30 3080  1000 525 1525  4605
30750  20000 11000 2000 1100 30 3130  1000 550 1550  4680
31250  20000 11500 2000 1150 30 3180  1000 575 1575  4755
31750  20000 12000 2000 1200 30 3230  1000 600 1600  4830
32250  20000 12500 2000 1250 30 3280  1000 625 1625  4905
32750  20000 13000 2000 1300 30 3330  1000 650 1650  4980
33250  20000 13500 2000 1350 30 3380  1000 675 1675  5055
33750  20000 14000 2000 1400 30 3430  1000 700 1700  5130
34250  20000 14500 2000 1450 30 3480  1000 725 1725  5205
34750  20000 15000 2000 1500 30 3530  1000 750 1750  5280
`
  .trim()
  .split('\n')
  .map((row) => row.split(/\s+/).map(Number));

describe('SSS', () => {
  it('has the 61 brackets of the circular', () => {
    expect(SSS_CIRCULAR_2024_006).toHaveLength(61);
    expect(OFFICIAL_BENEFITS.sss.rules[0].brackets).toHaveLength(61);
  });

  it.each(SSS_CIRCULAR_2024_006.map((row, i) => ({ from: row[0], row, i })))(
    'pay from $from: first and last centavo of the bracket',
    ({ from, row, i }) => {
      const [erSs, erMpf, ec, er, eeSs, eeMpf, ee, both] = row.slice(3);
      const next = SSS_CIRCULAR_2024_006[i + 1]?.[0];
      // Nothing earned is no bracket, and the last one has no end
      for (const pesos of [from || 0.01, next ? next - 0.01 : 1_000_000]) {
        const c = one(pesos, official('sss'));
        expect(
          c.parts.map((p) => [
            p.employeeCentavos / 100,
            p.employerCentavos / 100,
          ]),
        ).toEqual([
          [eeSs, erSs],
          [eeMpf, erMpf],
          [0, ec],
        ]);
        expect(c.employeeCentavos).toBe(ee * 100);
        expect(c.employerCentavos).toBe(er * 100);
        expect(c.employeeCentavos + c.employerCentavos).toBe(both * 100);
      }
    },
  );
});

describe('PhilHealth', () => {
  // Advisories 2025-0002 and 2026-0042: 500 at 10,000, 1,500 at 30,000, 5,000 at 100,000; half each
  it.each([
    [10_000, 250],
    [30_000, 750],
    [100_000, 2500],
  ])('%d: the published premium, half each', (pesos, half) =>
    expect(shares('philhealth', pesos)).toEqual([half, half]),
  );

  it('below the floor pays as the floor, above the ceiling as the ceiling', () => {
    expect(shares('philhealth', 1)).toEqual([250, 250]);
    expect(shares('philhealth', 9_999.99)).toEqual([250, 250]);
    expect(shares('philhealth', 100_000.01)).toEqual([2500, 2500]);
    expect(shares('philhealth', 1_000_000)).toEqual([2500, 2500]);
  });

  it('just inside the limits it is a straight 2.5%', () => {
    expect(shares('philhealth', 10_000.4)).toEqual([250.01, 250.01]);
    expect(shares('philhealth', 99_999.6)).toEqual([2499.99, 2499.99]);
  });

  it('half a centavo goes up, less goes down, the same for both', () => {
    expect(shares('philhealth', 10_000.2)).toEqual([250.01, 250.01]);
    expect(shares('philhealth', 10_000.19)).toEqual([250, 250]);
  });

  it('a share the government pays: 0 typed for the employee, the employer still calculated', () => {
    const typed = { employeeCentavos: 0, employerCentavos: null };
    const { items, netCentavos } = at(20_000, [
      official('philhealth', { typed }),
    ]);
    expect(items[0]).toMatchObject({
      employeeCentavos: 0,
      employerCentavos: 500_00,
      typed: { employee: true, employer: false },
    });
    expect(netCentavos).toBe(20_000_00);
  });
});

describe('Pag-IBIG', () => {
  it.each([
    // Circular 460: 1% and 2% up to 1,500; 2% and 2% above; on 10,000 at most
    [1_000, 10, 20],
    [1_499.99, 15, 30],
    [1_500, 15, 30],
    [1_500.01, 30, 30],
    [5_000, 100, 100],
    [9_999, 199.98, 199.98],
    [9_999.99, 200, 200],
    [10_000, 200, 200],
    [10_000.01, 200, 200],
    [100_000, 200, 200],
  ])('%d', (pesos, employee, employer) =>
    expect(shares('pagibig', pesos)).toEqual([employee, employer]),
  );
});

describe('the three official ones together', () => {
  it.each([
    // pay | SSS, PhilHealth, Pag-IBIG of the employee | of the employer | net
    [5_000, [250, 250, 100], [510, 250, 100], 4_400],
    [10_000, [500, 250, 200], [1010, 250, 200], 9_050],
    [20_000, [1000, 500, 200], [2030, 500, 200], 18_300],
    [35_000, [1750, 875, 200], [3530, 875, 200], 32_175],
    [100_000, [1750, 2500, 200], [3530, 2500, 200], 95_550],
  ])('%d a month', (pesos, employee, employer, net) => {
    const { items, netCentavos } = at(pesos);
    expect(items.map((c) => c.name)).toEqual(['SSS', 'PhilHealth', 'Pag-IBIG']);
    expect(items.map((c) => c.employeeCentavos / 100)).toEqual(employee);
    expect(items.map((c) => c.employerCentavos / 100)).toEqual(employer);
    expect(netCentavos).toBe(net * 100);
  });

  it.each(KEYS)(
    '%s off: nothing owed by either side, the others stay',
    (off) => {
      const all = at(20_000);
      const some = at(
        20_000,
        KEYS.map((k) => official(k, { on: k !== off })),
      );
      some.items.forEach((c, i) => {
        if (c.id !== off) return expect(c).toEqual(all.items[i]);
        expect(c).toMatchObject({
          employeeCentavos: 0,
          employerCentavos: 0,
          overTakenCentavos: 0,
          tableFrom: null,
          parts: [],
        });
        expect(some.netCentavos).toBe(
          all.netCentavos + all.items[i].employeeCentavos,
        );
      });
    },
  );

  it('each can have its own basis', () => {
    // 22,000 earned with overtime on a basic salary of 20,000
    const { items, netCentavos } = at(22_000, [
      official('sss'),
      official('philhealth', { basisCentavos: 20_000_00 }),
    ]);
    expect(items.map((c) => c.employeeCentavos)).toEqual([1100_00, 500_00]);
    expect(netCentavos).toBe(20_400_00);
  });

  it('a fixed salary of 20,000 with only 17,000 earned: PhilHealth stays on the salary', () => {
    expect(OFFICIAL_BENEFITS.sss.basis).toBe('EARNED');
    expect(OFFICIAL_BENEFITS.philhealth.basis).toBe('BASIC_SALARY');
    const { items } = at(17_000, [
      official('sss'),
      official('philhealth', { basisCentavos: 20_000_00 }),
    ]);
    expect(items.map((c) => c.employeeCentavos)).toEqual([850_00, 500_00]);
  });

  it('net goes below zero when the minimums are more than the pay', () =>
    expect(at(400).netCentavos).toBe((400 - 250 - 250 - 4) * 100));
});

describe("a place's own benefits", () => {
  it('only typed: no rule needed, in any month, also without pay', () => {
    const typed = { employeeCentavos: 300_00, employerCentavos: 0 };
    expect(one(0, own({ typed }), '2040-01')).toMatchObject({
      name: 'Health card',
      employeeCentavos: 300_00,
      employerCentavos: 0,
      typed: { employee: true, employer: true },
      tableFrom: null,
    });
  });

  it('typed on one side without a rule for the other is an error, not 0', () => {
    const typed = { employeeCentavos: 300_00, employerCentavos: null };
    expect(() => one(20_000, own({ typed }))).toThrow(/No Health card rule/);
  });

  it('a percentage with a floor and a cap', () => {
    const benefit = own({
      rules: [
        percent({
          floorCentavos: 5_000_00,
          capCentavos: 30_000_00,
          employerRate: 300,
        }),
      ],
    });
    const both = (pesos: number) => {
      const c = one(pesos, benefit);
      return [c.employeeCentavos, c.employerCentavos];
    };
    expect(both(4_999.99)).toEqual([50_00, 150_00]);
    expect(both(20_000)).toEqual([200_00, 600_00]);
    expect(both(30_000.01)).toEqual([300_00, 900_00]);
  });

  it('a percentage of no pay is nothing when it has no floor', () =>
    expect(one(0, own({ rules: [percent()] })).employeeCentavos).toBe(0));

  it('brackets, and an error for pay below the first', () => {
    const bracket = (payFrom: number, employeeCentavos: number) => ({
      payFrom,
      parts: [{ name: 'All', employeeCentavos, employerCentavos: 1_00 }],
    });
    const rule = {
      kind: 'BRACKETS' as const,
      from: '2026-01',
      through: null,
      brackets: [bracket(1_000_00, 10_00), bracket(2_000_00, 25_00)],
    };
    const benefit = own({ rules: [rule] });
    expect(one(1_999.99, benefit).employeeCentavos).toBe(10_00);
    expect(one(2_000, benefit).employeeCentavos).toBe(25_00);
    expect(() => one(999.99, benefit)).toThrow(/no bracket/);
    const upsideDown = { ...rule, brackets: [...rule.brackets].reverse() };
    expect(() => one(2_000, own({ rules: [upsideDown] }))).toThrow(
      /low to high/,
    );
  });

  it('a typed amount replaces the calculated one, and the parts go', () => {
    const typed = { employeeCentavos: 1200_00, employerCentavos: null };
    expect(one(20_000, official('sss', { typed }))).toMatchObject({
      employeeCentavos: 1200_00,
      employerCentavos: 2030_00,
      tableFrom: '2025-01',
      parts: [],
    });
  });

  it('a new rate counts from its month, the old one before it', () => {
    const rules = [
      percent({ through: '2026-06' }),
      percent({ from: '2026-07', employeeRate: 200 }),
    ];
    expect(one(10_000, own({ rules }), '2026-06')).toMatchObject({
      employeeCentavos: 100_00,
      tableFrom: '2026-01',
    });
    expect(one(10_000, own({ rules }), '2026-07')).toMatchObject({
      employeeCentavos: 200_00,
      tableFrom: '2026-07',
    });
  });
});

describe('already taken this month', () => {
  it('leaves the rest; the employer share and net stay those of the month', () => {
    const { items, netCentavos } = at(20_000, [
      official('sss', { alreadyTakenCentavos: 400_00 }),
      official('philhealth', { alreadyTakenCentavos: 500_00 }),
      official('pagibig'),
    ]);
    expect(items.map((c) => c.employeeCentavos)).toEqual([600_00, 0, 200_00]);
    expect(items[0].employeeMonthCentavos).toBe(1000_00);
    expect(items[0].employerCentavos).toBe(2030_00);
    expect(netCentavos).toBe(at(20_000).netCentavos);
  });

  it('counts against a typed amount too', () => {
    const typed = { employeeCentavos: 300_00, employerCentavos: 0 };
    const c = one(20_000, own({ typed, alreadyTakenCentavos: 100_00 }));
    expect(c.employeeCentavos).toBe(200_00);
  });

  it('too much is reported, never a negative deduction', () => {
    const { items, netCentavos } = at(20_000, [
      official('sss', { alreadyTakenCentavos: 1000_01 }),
    ]);
    expect(items[0]).toMatchObject({
      employeeCentavos: 0,
      overTakenCentavos: 1,
    });
    expect(netCentavos).toBe(19_000_00 - 1);
  });

  it('taken and then switched off is all too much', () =>
    expect(
      one(20_000, official('sss', { on: false, alreadyTakenCentavos: 200_00 })),
    ).toMatchObject({ employeeCentavos: 0, overTakenCentavos: 200_00 }));
});

describe('months', () => {
  it.each([
    ['sss', '2024-12', '2025-01', /No SSS rule covers 2024-12/],
    ['philhealth', '2024-12', '2025-01', /No PhilHealth rule covers 2024-12/],
    ['pagibig', '2024-01', '2024-02', /No Pag-IBIG rule covers 2024-01/],
  ] as const)('%s begins after %s', (id, before, first, error) => {
    expect(() => one(20_000, official(id), before)).toThrow(error);
    expect(one(20_000, official(id), first).tableFrom).toBe(first);
  });

  it.each(KEYS)('%s stops after the last month checked', (id) => {
    expect(one(20_000, official(id), '2026-12').tableFrom).not.toBeNull();
    expect(() => one(20_000, official(id), '2027-01')).toThrow(
      /rule covers 2027-01/,
    );
  });

  it('one that is off needs no rule', () =>
    expect(
      at(20_000, [official('sss', { on: false })], '2030-01').netCentavos,
    ).toBe(20_000_00));

  it('official rules of one benefit never overlap', () => {
    for (const { rules } of Object.values(OFFICIAL_BENEFITS))
      rules.forEach((r, i) => {
        expect(r.from <= r.through).toBe(true);
        if (i > 0) expect(rules[i - 1].through < r.from).toBe(true);
      });
  });
});

describe('what it refuses', () => {
  it.each(['2026-13', '2026-1', '2026-12-01', ''])('month "%s"', (month) =>
    expect(() => at(20_000, [], month)).toThrow(/YYYY-MM/),
  );

  it.each([-1, 0.5, NaN, Infinity])('%d centavos', (bad) => {
    const refused = (benefit: Benefit) =>
      expect(() => one(20_000, benefit)).toThrow(/whole centavos/);
    expect(() =>
      contributions({
        month: '2026-12',
        monthlyBasisCentavos: bad,
        benefits: [],
      }),
    ).toThrow(/whole centavos/);
    refused(official('sss', { alreadyTakenCentavos: bad }));
    refused(official('sss', { basisCentavos: bad }));
    refused(own({ typed: { employeeCentavos: bad, employerCentavos: 0 } }));
  });

  it('a month without pay, where there is a minimum', () => {
    expect(() => one(0, official('sss'))).toThrow(/No pay in 2026-12/);
    expect(() => one(0, official('philhealth'))).toThrow(/No pay in 2026-12/);
    // A fixed salary that is owed even so
    const fixed = official('philhealth', { basisCentavos: 20_000_00 });
    expect(one(0, fixed).employeeCentavos).toBe(500_00);
  });

  it('rules that contradict themselves', () => {
    const refused = (rules: PercentRule[], error: RegExp) =>
      expect(() => one(20_000, own({ rules }))).toThrow(error);
    refused([percent(), percent({ from: '2026-06' })], /More than one/);
    refused([percent({ employeeRate: 2.5 })], /hundredths of a percent/);
    refused(
      [percent({ floorCentavos: 2_00, capCentavos: 1_00 })],
      /floor is above the cap/,
    );
  });

  it('the same benefit twice', () =>
    expect(() => at(20_000, [official('sss'), official('sss')])).toThrow(
      /twice/,
    ));
});
