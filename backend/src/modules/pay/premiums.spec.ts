import type { HolidayKind } from '@prisma/client';
import { estimate, Rate } from './pay-money';
import { percentageProblem, percentagesOn, salaryCovers, SOURCES, WORKING_DAYS_PER_YEAR } from './premium-rates';
import { NO_PREMIUMS, PremiumDay, PremiumInput, PremiumLine, PremiumRules, premiums, Stretch } from './premiums';

const ALL: PremiumRules = {
  overtime: true, night: true, restDay: true, specialDay: true, regularHoliday: true,
  holidayNotWorked: true, paidLeave: true, late: true, absent: true,
};
const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`).toISOString();
const shift = (date: string, start: string, end: string, endDate = date): Stretch => ({
  date, startsAt: at(date, start), endsAt: at(endDate, end),
});
const schedule = (date: string, start = '08:00', end = '17:00', endDate = date, breakMinutes = 60) => ({
  startsAt: at(date, start), endsAt: at(endDate, end), breakMinutes, graceMinutes: 5,
  workMinutes: (Date.parse(at(endDate, end)) - Date.parse(at(date, start))) / 60_000 - breakMinutes,
});
const day = (date: string, more: Partial<PremiumDay> = {}): PremiumDay => ({
  date, schedule: null, restDay: false, holidays: [], leave: null, lateMinutes: 0, leftEarlyMinutes: 0, absent: false, ...more,
});
const off = (kind: HolidayKind, name = 'Rizal Day') => ({ name, kind });
const REGULAR = [off('REGULAR')];
const SPECIAL = [off('SPECIAL', 'Christmas Eve')];
const TWO_SPECIAL = [...SPECIAL, off('SPECIAL', 'City fiesta')];
const TWO = [off('REGULAR', 'Araw ng Kagitingan'), off('REGULAR', 'Good Friday')];
const perHour = (centavos: number): Rate => ({ unit: 'HOUR', centavos, startsOn: '2026-01-01' });
const perDay = (centavos: number): Rate => ({ unit: 'DAY', centavos, startsOn: '2026-01-01' });
const perMonth = (centavos: number): Rate => ({ unit: 'MONTH', centavos, startsOn: '2026-01-01' });

const run = (more: Partial<PremiumInput>) =>
  premiums({
    from: '2026-12-01', to: '2026-12-31', work: [], days: [], rates: [perDay(537_00)], startsOn: null, endsOn: null,
    flexible: false, rules: ALL, overtime: 'ALL', daysPerYear: null, salaryCentavos: null, ...more,
  });
const lines = (more: Partial<PremiumInput>) => run(more).lines.map((l) => [l.kind, l.percent, l.centavos]);
const sum = (all: PremiumLine[]) => all.reduce((n, l) => n + (l.centavos ?? NaN), 0);

/** The pay of a whole day: basic pay as pay-money.ts has it, and the lines. */
const allOf = (rate: Rate, work: Stretch[], days: PremiumDay[], more: Partial<PremiumInput> = {}) => {
  const seconds = work.reduce((n, w) => n + (Date.parse(w.endsAt) - Date.parse(w.startsAt)) / 1000, 0);
  const basic = estimate([{ date: work[0].date, paidSeconds: seconds, missingTapOut: false }], [rate]).grossCentavos!;
  return basic + sum(run({ rates: [rate], work, days, ...more }).lines);
};

/** The 2022 edition is the last one with amounts in pesos; the percentages are the same in 2024. */
describe('the examples in the DOLE handbook, with 537.00 and 500.00 a day', () => {
  const D = '2026-12-30';
  const eight = [shift(D, '08:00', '16:00')];
  const nine = [shift(D, '08:00', '17:00')];

  // Printed on pages 13 and 18
  it.each([
    ['a regular holiday, 200%', { holidays: REGULAR }, 537_00, 1_074_00],
    ['a rest day, 130%', { restDay: true }, 537_00, 698_10],
    ['a rest day, 130%', { restDay: true }, 500_00, 650_00],
    ['a special day, 130%', { holidays: SPECIAL }, 537_00, 698_10],
    ['a special day, 130%', { holidays: SPECIAL }, 500_00, 650_00],
    ['a special day on a rest day, 150%', { holidays: SPECIAL, restDay: true }, 537_00, 805_50],
    ['a special day on a rest day, 150%', { holidays: SPECIAL, restDay: true }, 500_00, 750_00],
    ['a regular holiday on a rest day, 260%', { holidays: REGULAR, restDay: true }, 537_00, 1_396_20],
  ])('8 hours on %s', (_, facts, rate, printed) => {
    expect(allOf(perDay(rate), eight, [day(D, facts)])).toBe(printed);
    // Hourly pay of an eighth comes to the same: 67.125 can't be a rate, 62.50 can
    if (rate === 500_00) expect(allOf(perHour(62_50), eight, [day(D, facts)])).toBe(printed);
  });

  // Pages 19 and 20 give the formula without the answer. One hour, by hand:
  // 537 / 8 = 67.125. x 1.25 = 83.90625. x 1.69 = 113.44125. x 1.95 = 130.89375. x 2.6 = 174.525. x 3.38 = 226.8825
  // 500 / 8 = 62.50.  x 1.25 = 78.125.   x 1.69 = 105.625.   x 1.95 = 121.875
  it.each([
    ['an ordinary day', {}, 125, 83_91, 78_13],
    ['a rest day', { restDay: true }, 169, 113_44, 105_63],
    ['a special day', { holidays: SPECIAL }, 169, 113_44, 105_63],
    ['a special day on a rest day', { holidays: SPECIAL, restDay: true }, 195, 130_89, 121_88],
    ['a regular holiday', { holidays: REGULAR }, 260, 174_53, null],
    ['a regular holiday on a rest day', { holidays: REGULAR, restDay: true }, 338, 226_88, null],
  ])('1 hour of overtime on %s', (_, facts, percent, of537, of500) => {
    const overtime = (rate: number) =>
      run({ rates: [perDay(rate)], work: nine, days: [day(D, facts)] }).lines.find((l) => l.kind === 'OVERTIME');
    expect(overtime(537_00)).toMatchObject({ percent, centavos: of537, minutes: 60 });
    if (of500) expect(overtime(500_00)).toMatchObject({ percent, centavos: of500 });
  });

  // The table on pages 2 and 3 of the 2024 edition, all 40 rows. 100.00 an hour, so the percentage is the amount of one hour
  const FACTS: [string, Partial<PremiumDay>, number, number, number, number][] = [
    // day, facts, first 8 hours, at night, overtime, overtime at night
    ['ordinary', {}, 100, 110, 125, 137.5],
    ['rest day', { restDay: true }, 130, 143, 169, 185.9],
    ['special day', { holidays: SPECIAL }, 130, 143, 169, 185.9],
    ['special day, rest day', { holidays: SPECIAL, restDay: true }, 150, 165, 195, 214.5],
    ['double special day', { holidays: TWO_SPECIAL }, 150, 165, 195, 214.5],
    ['double special day, rest day', { holidays: TWO_SPECIAL, restDay: true }, 195, 214.5, 253.5, 278.85],
    ['regular holiday', { holidays: REGULAR }, 200, 220, 260, 286],
    ['regular holiday, rest day', { holidays: REGULAR, restDay: true }, 260, 286, 338, 371.8],
    ['double holiday', { holidays: TWO }, 300, 330, 390, 429],
    ['double holiday, rest day', { holidays: TWO, restDay: true }, 390, 429, 507, 557.7],
  ];
  it.each(FACTS)('the table: %s', (_, facts, plain, night, overtime, both) => {
    const days = [day(D, facts)];
    const noTopUp = { ...ALL, holidayNotWorked: false };
    const hour = (start: string, end: string) =>
      allOf(perHour(100_00), [shift(D, start, end)], days, { rules: noTopUp }) / 100;
    expect(hour('08:00', '09:00')).toBe(plain);
    expect(hour('22:00', '23:00')).toBe(night);
    // 9 hours less 8 = the overtime hour
    expect(hour('08:00', '17:00') - 8 * plain).toBeCloseTo(overtime, 6);
    // 14:00 to 23:00: 8 plain hours, then 22:00 to 23:00 is overtime at night
    expect(hour('14:00', '23:00') - 8 * plain).toBeCloseTo(both, 6);
  });

  it('two regular holidays on one day pay 200% without work (page 18, and G.R. No. 144664)', () => {
    const days = [day('2026-12-29', { leave: { name: 'Vacation', paid: true, share: 1 } }), day(D, { holidays: TWO })];
    expect(lines({ from: D, work: [], days })).toEqual([['HOLIDAY_NOT_WORKED', 200, 1_074_00]]);
  });
});

describe('nothing is paid twice', () => {
  const D = '2026-12-30';
  const days = [day(D, { holidays: REGULAR })];
  const ten = [shift(D, '08:00', '18:00')];

  it('hourly, daily and monthly pay each get what basic pay lacks', () => {
    // 80.00 an hour, 10 hours on a regular holiday. In all: 8 x 160.00 + 2 x 208.00 = 1,696.00. Basic has 800.00
    expect(lines({ rates: [perHour(80_00)], work: ten, days })).toEqual([
      ['REGULAR_HOLIDAY', 100, 640_00],
      ['OVERTIME', 160, 256_00],
    ]);
    // 640.00 a day is the same 80.00. Basic has one day, 640.00: no overtime in it
    expect(lines({ rates: [perDay(640_00)], work: ten, days })).toEqual([
      ['REGULAR_HOLIDAY', 100, 640_00],
      ['OVERTIME', 260, 416_00],
    ]);
    // 13,920.00 a month with 261 days: x 12 / 261 = 640.00 a day. The holiday is in the salary
    expect(lines({ rates: [perMonth(13_920_00)], daysPerYear: 261, work: ten, days })).toEqual([
      ['REGULAR_HOLIDAY', 100, 640_00],
      ['OVERTIME', 260, 416_00],
    ]);
  });

  it('a rest day: 130% on a salary that does not pay for it, 30% on one that pays every day', () => {
    const rest = [day('2026-12-06', { restDay: true })];
    const work = [shift('2026-12-06', '08:00', '16:00')];
    // 13,920.00 x 12 / 261 = 640.00: x 130% = 832.00
    expect(lines({ rates: [perMonth(13_920_00)], daysPerYear: 261, work, days: rest })).toEqual([['REST_DAY', 130, 832_00]]);
    // 18,250.00 x 12 / 365 = 600.00: x 30% = 180.00
    expect(lines({ rates: [perMonth(18_250_00)], daysPerYear: 365, work, days: rest })).toEqual([['REST_DAY', 30, 180_00]]);
  });

  it('a salary with holidays in it gets nothing for one without work, daily and hourly pay get a day', () => {
    const before = day('2026-12-29', { schedule: schedule('2026-12-29') });
    const holiday = day(D, { holidays: REGULAR, schedule: schedule(D) });
    const work = [shift('2026-12-29', '08:00', '12:00'), shift('2026-12-29', '13:00', '17:00')];
    const given = { work, days: [before, holiday] };
    expect(lines({ ...given, rates: [perMonth(13_920_00)], daysPerYear: 261 })).toEqual([]);
    expect(lines({ ...given, rates: [perDay(640_00)] })).toEqual([['HOLIDAY_NOT_WORKED', 100, 640_00]]);
    expect(lines({ ...given, rates: [perHour(80_00)] })).toEqual([['HOLIDAY_NOT_WORKED', 100, 640_00]]);
  });

  it('a special day without work pays nothing: no work, no pay', () => {
    expect(lines({ days: [day('2026-12-24', { holidays: SPECIAL, schedule: schedule('2026-12-24') })] })).toEqual([]);
  });

  it('a special working day is an ordinary day', () => {
    const working = [day(D, { holidays: [off('SPECIAL_WORKING')] })];
    expect(lines({ work: [shift(D, '08:00', '16:00')], days: working })).toEqual([]);
  });

  it('paid leave: a day for daily and hourly pay, nothing on a salary or on a day already paid whole', () => {
    const leave = (share: 1 | 0.5) => [day('2026-12-10', { schedule: schedule('2026-12-10'), leave: { name: 'Sick leave', paid: true, share } })];
    const morning = [shift('2026-12-10', '08:00', '12:00')];
    expect(lines({ days: leave(1) })).toEqual([['PAID_LEAVE', 100, 537_00]]);
    expect(lines({ days: leave(0.5), work: morning })).toEqual([]);
    expect(lines({ rates: [perHour(80_00)], days: leave(0.5), work: morning })).toEqual([['PAID_LEAVE', 100, 320_00]]);
    // 6 hours worked and half a day of leave are one day of 8 hours, not 10
    expect(lines({ rates: [perHour(80_00)], days: leave(0.5), work: [shift('2026-12-10', '08:00', '14:00')] })).toEqual([['PAID_LEAVE', 100, 160_00]]);
    expect(lines({ rates: [perMonth(13_920_00)], daysPerYear: 261, days: leave(1) })).toEqual([]);
  });

  it('paid leave on a holiday or rest day pays the holiday, or nothing', () => {
    const vacation = { name: 'Vacation', paid: true, share: 1 as const };
    const days2 = [day('2026-12-29', { leave: vacation, restDay: true }), day(D, { leave: vacation, holidays: REGULAR })];
    expect(lines({ days: days2 })).toEqual([['HOLIDAY_NOT_WORKED', 100, 537_00]]);
  });
});

describe('shifts past midnight', () => {
  it('hours after midnight count for the day they are in, with the rate and overtime of the shift', () => {
    // 80.00 an hour, Dec 24 18:00 to Dec 25 05:00 = 11 hours. Special day until midnight, then a regular holiday.
    //  18-24  6 h special                       30%  = 144.00   night 13% of 2 h (22-24) = 20.80
    //  00-02  2 h holiday (hours 7 and 8)      100%  = 160.00   night 20%  = 32.00
    //  02-05  3 h holiday, overtime            160%  = 384.00   night 26%  = 62.40
    const days = [day('2026-12-24', { holidays: SPECIAL }), day('2026-12-25', { holidays: [off('REGULAR', 'Christmas Day')] })];
    const work = [shift('2026-12-24', '18:00', '05:00', '2026-12-25')];
    const { lines: all } = run({ rates: [perHour(80_00)], work, days, to: '2026-12-24' });
    expect(all.map((l) => [l.kind, l.clockDate.slice(8), l.minutes, l.percent, l.centavos])).toEqual([
      ['SPECIAL_DAY', '24', 360, 30, 144_00],
      ['NIGHT', '24', 120, 13, 20_80],
      ['REGULAR_HOLIDAY', '25', 120, 100, 160_00],
      ['NIGHT', '25', 120, 20, 32_00],
      ['OVERTIME', '25', 180, 160, 384_00],
      ['NIGHT', '25', 180, 26, 62_40],
    ]);
    expect(all.every((l) => l.date === '2026-12-24')).toBe(true);
  });

  it('a break inside the night is not night work', () => {
    // 22:00 to 06:00 without 01:00 to 02:00: 7 hours x 80.00 x 10%
    const work = [shift('2026-12-10', '22:00', '01:00', '2026-12-11'), { date: '2026-12-10', startsAt: at('2026-12-11', '02:00'), endsAt: at('2026-12-11', '06:00') }];
    const { lines: all } = run({ rates: [perHour(80_00)], work, days: [day('2026-12-10'), day('2026-12-11')] });
    expect(all.map((l) => l.minutes)).toEqual([120, 300]);
    expect(sum(all)).toBe(56_00);
  });

  it('one second at the edge: night starts at 22:00 and ends at 06:00', () => {
    const work = [shift('2026-12-10', '06:00', '14:00')];
    expect(lines({ work, days: [day('2026-12-10')] })).toEqual([]);
    expect(lines({ work: [shift('2026-12-10', '14:00', '22:00')], days: [day('2026-12-10')] })).toEqual([]);
  });

  it('the day after is not given: it asks, and does not take it as ordinary', () => {
    const all = run({ work: [shift('2026-12-31', '22:00', '06:00', '2027-01-01')], days: [day('2026-12-31')] }).lines;
    expect(all.filter((l) => l.clockDate === '2027-01-01').map((l) => [l.kind, l.centavos])).toEqual([['REST_DAY', null], ['NIGHT', null]]);
  });
});

describe('overtime', () => {
  const D = '2026-12-10';
  const days = [day(D, { schedule: schedule(D) })];
  const work = [shift(D, '08:00', '12:00'), shift(D, '13:00', '18:30')];

  it('counts only when ticked, and is shown either way', () => {
    expect(run({ work, days, overtime: [] })).toEqual({ lines: [], possibleOvertime: [{ date: D, minutes: 90, seconds: 5400, counted: false }], notes: [] });
    // 537 / 8 x 1.25 x 1.5 = 125.859375
    expect(lines({ work, days, overtime: [D] })).toEqual([['OVERTIME', 125, 125_86]]);
  });

  it('time before the schedule counts from 8 hours, time after its end always', () => {
    const possible = (w: Stretch[]) => run({ work: w, days }).possibleOvertime.map((o) => o.minutes);
    expect(possible([shift(D, '07:00', '12:00'), shift(D, '13:00', '17:00')])).toEqual([60]);
    expect(possible([shift(D, '09:00', '12:00'), shift(D, '13:00', '18:00')])).toEqual([60]);
    expect(possible([shift(D, '08:00', '12:00'), shift(D, '13:00', '17:00')])).toEqual([]);
  });

  it('not counted on a holiday: a daily rate gets the holiday for 8 hours, an hourly one for all of them', () => {
    const holiday = [day('2026-12-30', { holidays: REGULAR })];
    const ten = [shift('2026-12-30', '08:00', '18:00')];
    expect(lines({ work: ten, days: holiday, overtime: [], rates: [perDay(640_00)] })).toEqual([['REGULAR_HOLIDAY', 100, 640_00]]);
    expect(lines({ work: ten, days: holiday, overtime: [], rates: [perHour(80_00)] })).toEqual([['REGULAR_HOLIDAY', 100, 800_00]]);
  });
});

describe('a regular holiday without work: the working day before', () => {
  const H = '2026-12-25';
  const holiday = day(H, { holidays: [off('REGULAR', 'Christmas Day')], schedule: schedule(H) });
  const paid = (before: PremiumDay[], work: Stretch[] = [], more: Partial<PremiumInput> = {}) => {
    const { lines: all, notes } = run({ days: [...before, holiday], work, from: H, to: H, ...more });
    return all.length ? all[0].centavos : notes;
  };
  const wed = '2026-12-23';
  const worked = [shift(wed, '08:00', '17:00')];
  const special = day('2026-12-24', { holidays: SPECIAL, schedule: schedule('2026-12-24') });

  it('worked or on paid leave: paid. Absent or on unpaid leave: not, and it says so', () => {
    const thu = '2026-12-24';
    expect(paid([day(thu, { schedule: schedule(thu) })], [shift(thu, '08:00', '17:00')])).toBe(537_00);
    expect(paid([day(thu, { leave: { name: 'Sick', paid: true, share: 1 } })])).toBe(537_00);
    expect(paid([day(thu, { schedule: schedule(thu), absent: true })])).toEqual([
      'Christmas Day, a regular holiday (Dec 25) is not paid: absent on Dec 24',
    ]);
    expect(paid([day(thu, { leave: { name: 'Own time', paid: false, share: 1 } })])).toEqual([
      'Christmas Day, a regular holiday (Dec 25) is not paid: on leave without pay on Dec 24',
    ]);
    expect(paid([day(thu, { absent: true })], [], { needsDayBefore: false })).toBe(537_00);
  });

  it('looks through rest days and special days', () => {
    expect(paid([day(wed), special], worked)).toBe(537_00);
    expect(paid([day(wed), day('2026-12-24', { restDay: true })], worked)).toBe(537_00);
    expect(paid([day(wed, { absent: true }), special])).toHaveLength(1);
  });

  it('two holidays in a row: absent before the first loses both, working on the first keeps the second', () => {
    const [w, t, f] = ['2026-04-01', '2026-04-02', '2026-04-03'];
    const days = [
      day(w, { absent: true }),
      day(t, { holidays: [off('REGULAR', 'Maundy Thursday')] }),
      day(f, { holidays: [off('REGULAR', 'Good Friday')] }),
    ];
    const april = { from: w, to: f, days, rates: [perDay(537_00)] };
    expect(run(april)).toMatchObject({ lines: [], notes: [{}, {}].map(() => expect.stringContaining('absent on Apr 1')) });
    expect(lines({ ...april, work: [shift(t, '08:00', '16:00')] })).toEqual([
      ['REGULAR_HOLIDAY', 100, 537_00],
      ['HOLIDAY_NOT_WORKED', 100, 537_00],
    ]);
  });

  it('not known, no schedule, or just started: it asks for the amount', () => {
    expect(paid([])).toBeNull();
    expect(paid([day('2026-12-24')])).toBeNull();
    expect(paid([day('2026-12-24', { schedule: schedule('2026-12-24') })], [], { startsOn: H })).toBeNull();
  });

  it('not employed yet, or no longer: nothing', () => {
    expect(paid([special], [], { startsOn: '2026-12-26' })).toEqual([]);
    expect(paid([special], [], { endsOn: '2026-12-24' })).toEqual([]);
  });

  it('a few hours by hourly pay never pay less than the day without work', () => {
    // 80.00 an hour, 2 of 8 hours: 2 x 160.00 = 320.00, the day is 640.00
    const few = [shift(H, '08:00', '10:00')];
    expect(lines({ rates: [perHour(80_00)], days: [holiday], work: few })).toEqual([
      ['REGULAR_HOLIDAY', 100, 160_00],
      ['HOLIDAY_NOT_WORKED', 100, 320_00],
    ]);
    // Half the day at 200% is the whole day
    expect(lines({ rates: [perHour(80_00)], days: [holiday], work: [shift(H, '08:00', '12:00')] })).toEqual([['REGULAR_HOLIDAY', 100, 320_00]]);
  });

  it('a day worked at a daily rate is paid whole, also when not all days are as long', () => {
    const short = day('2026-12-28', { schedule: schedule('2026-12-28', '08:00', '12:00', '2026-12-28', 0) });
    const rest = day(H, { holidays: holiday.holidays, restDay: true });
    const all = run({ days: [short, special, rest], work: [shift(H, '08:00', '12:00')], from: H, to: H }).lines;
    expect(all.map((l) => l.kind)).toEqual(['REGULAR_HOLIDAY']);
  });

  it("a day's pay without work doesn't depend on how long the day would have been", () => {
    const short = day('2026-12-28', { schedule: schedule('2026-12-28', '08:00', '12:00', '2026-12-28', 0) });
    const rest = day(H, { holidays: holiday.holidays, restDay: true });
    const given = { days: [short, day(wed, { schedule: schedule(wed) }), special, rest], work: worked, from: H, to: H };
    expect(lines(given)).toEqual([['HOLIDAY_NOT_WORKED', 100, 537_00]]);
    expect(lines({ ...given, rates: [perHour(80_00)] })).toEqual([['HOLIDAY_NOT_WORKED', null, null]]);
  });

  it('a night shift that only touches the holiday asks', () => {
    const all = run({ days: [holiday, day('2026-12-26')], work: [shift(H, '22:00', '06:00', '2026-12-26')] }).lines;
    expect(all.find((l) => l.kind === 'HOLIDAY_NOT_WORKED')).toMatchObject({ centavos: null, how: expect.stringContaining('past midnight') });
  });
});

describe('late, left early and absent', () => {
  const D = '2026-12-10';
  const on = (more: Partial<PremiumDay>) => [day(D, { schedule: schedule(D), ...more })];
  const salary = { rates: [perMonth(13_920_00)], daysPerYear: 261 };

  it('daily and monthly pay lose the minutes, hourly pay already has only the time worked', () => {
    // 640.00 a day, 30 of 480 minutes = 40.00
    const work = [shift(D, '08:30', '12:00'), shift(D, '13:00', '17:00')];
    const days = on({ lateMinutes: 30 });
    expect(lines({ rates: [perDay(640_00)], work, days })).toEqual([['LATE', null, -40_00]]);
    expect(lines({ ...salary, work, days })).toEqual([['LATE', null, -40_00]]);
    expect(lines({ rates: [perHour(80_00)], work, days })).toEqual([]);
  });

  it('paid overtime does not make up for it, time that is not paid as overtime does', () => {
    // Came at 9, stayed until 18: 8 hours in all
    const work = [shift(D, '09:00', '12:00'), shift(D, '13:00', '18:00')];
    const given = { rates: [perDay(640_00)], work, days: on({ lateMinutes: 60 }) };
    expect(lines({ ...given, overtime: [D] })).toEqual([['OVERTIME', 125, 100_00], ['LATE', null, -80_00]]);
    expect(lines({ ...given, overtime: [] })).toEqual([]);
  });

  it('overtime on one day never makes up for another (Labor Code art. 88)', () => {
    const next = '2026-12-11';
    const work = [shift(D, '10:00', '12:00'), shift(D, '13:00', '17:00'), shift(next, '08:00', '12:00'), shift(next, '13:00', '19:00')];
    const days = [...on({ lateMinutes: 120 }), day(next, { schedule: schedule(next) })];
    expect(lines({ rates: [perDay(640_00)], work, days })).toEqual([['LATE', null, -160_00], ['OVERTIME', 125, 200_00]]);
  });

  it('worked, but only outside the schedule: it asks, and the whole time is not overtime', () => {
    // The day's marks say late for all 8 hours
    const work = [shift(D, '18:00', '22:00')];
    for (const rate of [{ rates: [perDay(640_00)] }, salary])
      expect(run({ ...rate, work, days: on({ lateMinutes: 480 }) })).toMatchObject({
        lines: [{ kind: 'LATE', centavos: null, how: expect.stringContaining('not during their schedule') }],
        possibleOvertime: [],
      });
    expect(lines({ rates: [perHour(80_00)], work, days: on({ lateMinutes: 480 }) })).toEqual([]);
  });

  it('absent takes a day off a salary only, and never on a holiday, rest day or paid leave', () => {
    expect(lines({ ...salary, days: on({ absent: true }) })).toEqual([['ABSENT', null, -640_00]]);
    expect(lines({ days: on({ absent: true }) })).toEqual([]);
    for (const facts of [{ holidays: REGULAR }, { holidays: SPECIAL }, { restDay: true }, { leave: { name: 'Sick', paid: true, share: 1 as const } }])
      expect(lines({ ...salary, days: on({ absent: true, ...facts }) })).toEqual([]);
  });

  it('leave without pay takes its share off, once', () => {
    const half = { name: 'Own time', paid: false, share: 0.5 as const };
    const morning = [shift(D, '08:00', '12:00')];
    expect(lines({ ...salary, days: on({ leave: { ...half, share: 1 }, absent: true }) })).toEqual([['UNPAID_LEAVE', null, -640_00]]);
    expect(lines({ ...salary, work: morning, days: on({ leave: half, leftEarlyMinutes: 240 }) })).toEqual([['UNPAID_LEAVE', null, -320_00]]);
    expect(lines({ rates: [perDay(640_00)], work: morning, days: on({ leave: half }) })).toEqual([['UNPAID_LEAVE', null, -320_00]]);
  });

  it('never takes more than the salary of the period', () => {
    // 23 days off x 640.00 = 14,720.00, the month is 13,920.00
    const days = Array.from({ length: 23 }, (_, i) => day(`2026-12-${String(i + 1).padStart(2, '0')}`, { schedule: schedule(D), absent: true }));
    const { lines: all } = run({ ...salary, salaryCentavos: 13_920_00, days });
    expect(all.at(-1)).toMatchObject({ kind: 'TAKEN_OFF_LIMIT', centavos: 800_00 });
    expect(sum(all)).toBe(-13_920_00);
  });
});

describe('what is not known asks for an amount, with a reason', () => {
  const D = '2026-12-30';
  const work = [shift(D, '08:00', '16:00')];
  const why = (more: Partial<PremiumInput>) => run({ work, days: [day(D, { holidays: REGULAR })], ...more }).lines.map((l) => [l.kind, l.centavos, l.how]);

  it.each<[string, Partial<PremiumInput>, string]>([
    ['no rate', { rates: [] }, 'No rate on Dec 30'],
    ['no working days per year', { rates: [perMonth(20_000_00)] }, 'Pick the working days per year'],
    ['its own number of days', { rates: [perMonth(20_000_00)], daysPerYear: 300 }, 'Whether the salary already pays for this day is not known'],
    ['a holiday on a rest day with 261', { rates: [perMonth(20_000_00)], daysPerYear: 261, days: [day(D, { holidays: REGULAR, restDay: true })] }, '260% in all'],
    ['two holidays on a salary', { rates: [perMonth(20_000_00)], daysPerYear: 365, days: [day(D, { holidays: TWO })] }, '300% in all'],
    ['before the first day, on a salary', { rates: [perMonth(20_000_00)], daysPerYear: 261, startsOn: '2026-12-31' }, 'before the start date'],
    ['a missing tap out', { work: [], days: [day(D, { holidays: REGULAR, missingTapOut: true })] }, 'a tap out is missing'],
  ])('%s', (_, more, text) => {
    expect(why(more)).toEqual([['REGULAR_HOLIDAY', null, expect.stringContaining(text)]]);
  });

  it('a year nobody checked', () => {
    const D28 = '2028-01-01';
    const all = run({ from: D28, to: D28, work: [shift(D28, '08:00', '16:00')], days: [day(D28, { holidays: REGULAR })] }).lines;
    expect(all).toEqual([expect.objectContaining({ kind: 'REGULAR_HOLIDAY', centavos: null, how: expect.stringContaining('2028') })]);
  });

  it('a place that says what its own number covers gets the amount', () => {
    // 20,000.00 x 12 / 300 = 800.00
    const covers = { restDays: false, specialDays: true, regularHolidays: true };
    expect(why({ rates: [perMonth(20_000_00)], daysPerYear: 300, covers })).toEqual([['REGULAR_HOLIDAY', 800_00, expect.any(String)]]);
  });
});

describe('switches and percentages', () => {
  const days = [
    day('2026-12-23', { schedule: schedule('2026-12-23'), lateMinutes: 60 }),
    day('2026-12-24', { holidays: SPECIAL, restDay: true }),
    day('2026-12-25', { holidays: REGULAR }),
    day('2026-12-26', { schedule: schedule('2026-12-26'), absent: true }),
    day('2026-12-27', { schedule: schedule('2026-12-27'), leave: { name: 'Sick', paid: true, share: 1 } }),
    day('2026-12-30', { holidays: REGULAR }),
  ];
  const work = [
    shift('2026-12-23', '09:00', '16:00'),
    shift('2026-12-24', '14:00', '02:00', '2026-12-25'),
  ];

  it('with everything off there are no lines, whatever happened', () => {
    for (const rate of [perHour(80_00), perDay(640_00), perMonth(20_000_00)])
      expect(run({ rates: [rate], daysPerYear: 261, days, work, rules: NO_PREMIUMS })).toEqual({ lines: [], possibleOvertime: [], notes: [] });
  });

  it('each switch gives only its own lines', () => {
    const kinds = (rule: keyof PremiumRules, rate: Rate) =>
      [...new Set(run({ rates: [rate], daysPerYear: 261, days, work, rules: { ...NO_PREMIUMS, [rule]: true } }).lines.map((l) => l.kind))].sort();
    const daily = perDay(640_00);
    expect(kinds('overtime', daily)).toEqual(['OVERTIME']);
    expect(kinds('night', daily)).toEqual(['NIGHT']);
    expect(kinds('restDay', daily)).toEqual(['REST_DAY']);
    expect(kinds('specialDay', daily)).toEqual(['SPECIAL_DAY']);
    // Those holiday hours are past the first 8, which only hourly pay has in it
    expect(kinds('regularHoliday', perHour(80_00))).toEqual(['REGULAR_HOLIDAY']);
    expect(kinds('regularHoliday', daily)).toEqual([]);
    expect(kinds('holidayNotWorked', daily)).toEqual(['HOLIDAY_NOT_WORKED']);
    expect(kinds('paidLeave', daily)).toEqual(['PAID_LEAVE']);
    expect(kinds('late', daily)).toEqual(['LATE']);
    expect(kinds('absent', daily)).toEqual([]);
    expect(kinds('absent', perMonth(20_000_00))).toEqual(['ABSENT']);
  });

  it('night pay without overtime: also past 8 hours, and then holiday pay stays at 8', () => {
    // 640.00 a day. 14:00 to 02:00: the night from 22:00 is hours 9 to 12
    const given = { rates: [perDay(640_00)], work: [shift('2026-12-10', '14:00', '02:00', '2026-12-11')] };
    const rules = { ...NO_PREMIUMS, night: true, restDay: true };
    const two = [day('2026-12-10'), day('2026-12-11')];
    expect(lines({ ...given, days: two, rules })).toEqual([['NIGHT', 10, 16_00], ['NIGHT', 10, 16_00]]);
    const rest = [day('2026-12-10', { restDay: true }), day('2026-12-11')];
    expect(run({ ...given, days: two.map((d) => ({ ...d, restDay: true })), rules }).notes).toEqual([
      '2h 00m past 8 hours on a rest day (Dec 10): overtime is off, so nothing is added for it',
      '2h 00m past 8 hours on a rest day (Dec 11): overtime is off, so nothing is added for it',
    ]);
    expect(lines({ ...given, days: rest, rules })).toEqual([['REST_DAY', 30, 192_00], ['NIGHT', 13, 20_80], ['NIGHT', 10, 16_00]]);
    // Overtime on but not ticked: that time doesn't count at all
    expect(lines({ ...given, days: two, rules: { ...rules, overtime: true }, overtime: [] })).toEqual([]);
  });

  it('flexible hours: nothing', () => {
    expect(run({ days, work, flexible: true })).toEqual({ lines: [], possibleOvertime: [], notes: [] });
  });

  it('three special days on one day: no rule, so it asks', () => {
    const three = [day('2026-12-24', { holidays: [...TWO_SPECIAL, off('SPECIAL', 'One more')] })];
    expect(lines({ work: [shift('2026-12-24', '08:00', '16:00')], days: three })).toEqual([['SPECIAL_DAY', null, null]]);
  });

  it('a place can go higher, never lower', () => {
    const night = [shift('2026-12-10', '22:00', '23:00')];
    const given = { rates: [perHour(100_00)], work: night, days: [day('2026-12-10')] };
    expect(lines({ ...given, percentages: { night: 15_00 } })).toEqual([['NIGHT', 15, 15_00]]);
    expect(lines({ ...given, percentages: { night: 5_00 } })).toEqual([['NIGHT', 10, 10_00]]);
    expect(percentageProblem('night', 5_00, '2026-12-10')).toBe('The least by law is 10%');
    expect(percentageProblem('night', 15_00, '2026-12-10')).toBeNull();
    expect(percentagesOn('2028-01-01')).toBeNull();
  });

  it('a rate that starts inside the period: each day has its own', () => {
    const rates = [perHour(80_00), { ...perHour(100_00), startsOn: '2026-12-11' }];
    const rest = ['2026-12-10', '2026-12-11'].map((d) => day(d, { restDay: true }));
    const both = [shift('2026-12-10', '08:00', '16:00'), shift('2026-12-11', '08:00', '16:00')];
    expect(lines({ rates, days: rest, work: both })).toEqual([['REST_DAY', 30, 192_00], ['REST_DAY', 30, 240_00]]);
  });

  it('time given twice counts once', () => {
    const rest = [day('2026-12-10', { restDay: true })];
    const one = [shift('2026-12-10', '08:00', '12:00')];
    expect(lines({ days: rest, work: [...one, shift('2026-12-10', '10:00', '12:00'), ...one] })).toEqual(lines({ days: rest, work: one }));
  });

  it('every line says how', () => {
    const all = run({ days: [day('2026-12-30', { holidays: REGULAR })], work: [shift('2026-12-30', '08:00', '17:00')] }).lines;
    expect(all.map((l) => l.how)).toEqual([
      '8h 00m x ₱67.13 x 100%. Work on Rizal Day, a regular holiday: 200%, and 100% is in the basic pay. An hour is ₱537.00 a day / 8 hours',
      '1h 00m x ₱67.13 x 260%. Overtime on Rizal Day, a regular holiday: 260%. An hour is ₱537.00 a day / 8 hours',
    ]);
  });
});

it('working days per year: what each number pays for', () => {
  // The handbook (2024), pages 10 and 11: 293 ordinary days + 12 holidays + 8 special days = 313, with 241 = 261
  expect([241 + 12 + 8, 293 + 12 + 8, 293 + 52 + 12 + 8, 241 + 12, 293 + 12]).toEqual([261, 313, 365, 253, 305]);
  // Every day worked: 67.6 rest days (52 x 1.3) + 24 holidays (12 x 2) + 10.4 special days (8 x 1.3)
  expect(293 + 67.6 + 24 + 10.4).toBeCloseTo(395, 6);
  expect(salaryCovers(365)).toEqual({ restDays: true, specialDays: true, regularHolidays: true });
  expect(salaryCovers(305)).toEqual({ restDays: false, specialDays: false, regularHolidays: true });
  // Not on the list, so it has to be said: 395, and the numbers of the 2022 edition
  for (const days of [307, 255, 394.4]) expect(salaryCovers(days).specialDays).toBeNull();
  expect(salaryCovers(395)).toEqual({ restDays: null, specialDays: null, regularHolidays: null });
  expect(WORKING_DAYS_PER_YEAR.map((f) => f.days)).toEqual([261, 313, 365, 253, 305]);
  for (const s of Object.values(SOURCES)) expect(s.url).toMatch(/^https:/);
});
