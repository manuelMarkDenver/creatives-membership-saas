import { PRICE_GROUPS } from '../place-types/price-groups';
import {
  addBlocksCharge,
  addDays,
  addMonths,
  BillingTerms,
  blocksNeeded,
  blocksOn,
  lowestNextBlocks,
  manilaDay,
  monthlyPrice,
  nextPeriodEnd,
  periodPrice,
  periodState,
} from './billing-rules';

const { tens, bands, home } = PRICE_GROUPS;

const terms = (over: Partial<BillingTerms> = {}): BillingTerms => ({
  ...tens.prices,
  cycle: 'MONTHLY',
  blocks: 1,
  carryBlocks: null,
  nextBlocks: null,
  periodStart: '2027-04-01',
  periodEnd: '2027-05-01',
  trialEndsOn: null,
  ...over,
});

describe('blocks needed', () => {
  it.each([
    [0, 10, 1],
    [1, 10, 1],
    [10, 10, 1],
    [11, 10, 2],
    [20, 10, 2],
    [21, 10, 3],
    [100, 100, 1],
    [101, 100, 2],
    [200, 100, 2],
    [201, 100, 3],
  ])('%i people in blocks of %i need %i', (people, size, blocks) => {
    expect(blocksNeeded(people, size)).toBe(blocks);
  });
});

describe('prices', () => {
  it('tens: 499 for every 10 people', () => {
    const price = (people: number) =>
      monthlyPrice(tens.prices, blocksNeeded(people, 10), 1);
    expect(price(10)).toBe(499);
    expect(price(11)).toBe(998);
    expect(price(30)).toBe(1497);
  });

  it('bands: 999 for the first 100 members, 500 for each 100 after', () => {
    const price = (people: number) =>
      monthlyPrice(bands.prices, blocksNeeded(people, 100), 1);
    expect(price(100)).toBe(999);
    expect(price(101)).toBe(1499);
    expect(price(300)).toBe(1999);
  });

  it('home: 149 flat, also with more branches', () => {
    expect(monthlyPrice(home.prices, 1, 1)).toBe(149);
    expect(monthlyPrice(home.prices, 1, 3)).toBe(149);
  });

  it('each branch after the first is 299', () => {
    expect(monthlyPrice(bands.prices, 1, 0)).toBe(999);
    expect(monthlyPrice(bands.prices, 1, 2)).toBe(1298);
    expect(monthlyPrice(tens.prices, 2, 3)).toBe(998 + 598);
  });

  it('a year is 10 months, branches included', () => {
    expect(periodPrice(tens.prices, 'YEARLY', 1, 1)).toBe(4990);
    expect(periodPrice(bands.prices, 'YEARLY', 2, 2)).toBe(17980);
    expect(periodPrice(home.prices, 'YEARLY', 1, 1)).toBe(1490);
  });
});

describe('Manila days', () => {
  it('the day changes at 16:00 UTC', () => {
    expect(manilaDay(new Date('2027-04-18T15:59:59.999Z'))).toBe('2027-04-18');
    expect(manilaDay(new Date('2027-04-18T16:00:00.000Z'))).toBe('2027-04-19');
  });

  it('month ends keep the billing day', () => {
    expect(addMonths('2027-01-31', 1, 31)).toBe('2027-02-28');
    expect(addMonths('2027-02-28', 1, 31)).toBe('2027-03-31');
    expect(addMonths('2028-01-31', 1, 31)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 1, 15)).toBe('2027-01-15');
    expect(nextPeriodEnd('2028-02-29', 'YEARLY', 29)).toBe('2029-02-28');
  });
});

describe('charge for adding blocks', () => {
  it('12 of 30 days left on a 300 block is 120', () => {
    const t = terms({ firstBlockPrice: 300, extraBlockPrice: 300 });
    expect(addBlocksCharge(t, 2, '2027-04-19')).toEqual({
      amount: 120,
      daysLeft: 12,
      daysInPeriod: 30,
    });
  });

  it('uses the Manila day, not the UTC one', () => {
    const t = terms({ firstBlockPrice: 300, extraBlockPrice: 300 });
    const at = (iso: string) =>
      addBlocksCharge(t, 2, manilaDay(new Date(iso))).amount;
    expect(at('2027-04-18T15:59:59Z')).toBe(130); // still the 18th: 13 days
    expect(at('2027-04-18T16:00:00Z')).toBe(120); // the 19th in Manila
  });

  it('is the full price on the first day and one day on the last', () => {
    expect(addBlocksCharge(terms(), 2, '2027-04-01').amount).toBe(499);
    expect(addBlocksCharge(terms(), 2, '2027-04-30').amount).toBe(17); // 499/30
  });

  it.each([
    ['28 days', '2027-02-01', '2027-03-01', '2027-02-15', 14, 28, 250],
    ['29 days', '2028-02-01', '2028-03-01', '2028-02-15', 15, 29, 258],
    ['31 days', '2027-01-01', '2027-02-01', '2027-01-15', 17, 31, 274],
  ])(
    'a month of %s',
    (_n, periodStart, periodEnd, today, daysLeft, daysInPeriod, amount) => {
      expect(
        addBlocksCharge(terms({ periodStart, periodEnd }), 2, today),
      ).toEqual({ amount, daysLeft, daysInPeriod });
    },
  );

  it('several blocks at once, from the second-block price for gyms', () => {
    const t = terms({ ...bands.prices, blocks: 1 });
    expect(addBlocksCharge(t, 3, '2027-04-16').amount).toBe(500); // 1000 x 15/30
  });

  it('a yearly place pays the yearly difference over 365 days', () => {
    const t = terms({
      cycle: 'YEARLY',
      periodStart: '2027-01-01',
      periodEnd: '2028-01-01',
    });
    expect(addBlocksCharge(t, 2, '2027-07-02')).toEqual({
      amount: Math.round((4990 * 183) / 365),
      daysLeft: 183,
      daysInPeriod: 365,
    });
  });

  it('is free during the trial', () => {
    const t = terms({ trialEndsOn: '2027-05-01' });
    expect(addBlocksCharge(t, 5, '2027-04-10').amount).toBe(0);
  });

  it('paid during the trial: charges only the paid days', () => {
    const t = terms({
      trialEndsOn: '2027-05-01',
      periodStart: '2027-05-01',
      periodEnd: '2027-06-01',
    });
    expect(addBlocksCharge(t, 2, '2027-04-20').amount).toBe(499);
  });

  it('next period paid early: the rest of this period plus the whole next one', () => {
    const t = terms({ periodStart: '2027-05-01', periodEnd: '2027-05-31' });
    // 15 days left before 1 May + 30 days = 1.5 periods
    expect(addBlocksCharge(t, 2, '2027-04-16').amount).toBe(749);
  });

  it('next period paid early with fewer blocks: nothing is charged twice', () => {
    const t = terms({
      periodStart: '2027-05-01',
      periodEnd: '2027-05-31',
      blocks: 1,
      carryBlocks: 3,
    });
    expect(blocksOn(t, '2027-04-30')).toBe(3);
    expect(blocksOn(t, '2027-05-01')).toBe(1);
    // 3 -> 4 for the 15 days before, 1 -> 4 for the next period
    expect(addBlocksCharge(t, 4, '2027-04-16').amount).toBe(
      Math.round((499 * 15 + 1497 * 30) / 30),
    );
  });
});

describe('fewest blocks next period', () => {
  it('never below what people need, and never an automatic raise', () => {
    expect(lowestNextBlocks(5, 3)).toBe(3);
    expect(lowestNextBlocks(5, 1)).toBe(1);
    expect(lowestNextBlocks(2, 4)).toBe(2);
  });
});

describe('period state', () => {
  const end = '2027-05-01';
  it.each([
    [-8, 'active'],
    [-7, 'warning'],
    [-1, 'warning'],
    [0, 'grace'],
    [6, 'grace'],
    [7, 'ended'],
    [40, 'ended'],
  ])('%i days from the end: %s', (days, state) => {
    expect(
      periodState({ periodEnd: end, trialEndsOn: null }, addDays(end, days)),
    ).toBe(state);
  });

  it('is a trial until something is paid, with the same warning at the end', () => {
    const trial = { periodEnd: end, trialEndsOn: end };
    expect(periodState(trial, '2027-04-10')).toBe('trial');
    expect(periodState(trial, '2027-04-25')).toBe('warning');
    expect(
      periodState({ periodEnd: '2027-06-01', trialEndsOn: end }, '2027-05-02'),
    ).toBe('active');
  });
});
