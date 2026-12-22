import type { HolidayDay } from '../work-days/holidays';
import { philippineHolidays } from '../work-days/philippine-holidays';
import { checkHolidays, easter, lastMondayOfAugust, missingEid } from './holiday-checks';

const days = (year = 2027): HolidayDay[] => philippineHolidays(year)!.map(({ date, name, kind }) => ({ date, name, kind }));
const issued = (year = 2027) => [...new Set(philippineHolidays(year)!.map((h) => h.issuance))].join('; ');
const wrong = (list: HolidayDay[], year = 2027, issuance = issued(year)) =>
  checkHolidays(year, list, issuance).filter((c) => c.state === 'WARN').map((c) => c.text);
const but = (name: string, change: Partial<HolidayDay>) => days().map((d) => (d.name === name ? { ...d, ...change } : d));

describe('Dates that can be worked out', () => {
  it('Easter, also in the years where simple rules go wrong', () => {
    expect([1954, 1981, 2000, 2024, 2025, 2026, 2027, 2038, 2049, 2076].map(easter)).toEqual([
      '1954-04-18', '1981-04-19', '2000-04-23', '2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25', '2049-04-18', '2076-04-19',
    ]);
  });
  it('the last Monday of August, also on the 31st and the 25th', () => {
    expect([2025, 2026, 2027, 2028].map(lastMondayOfAugust)).toEqual(['2025-08-25', '2026-08-31', '2027-08-30', '2028-08-28']);
  });
});

describe('Checks of a list of holidays', () => {
  it('the lists of 2026 and 2027 pass; Eid without a day is to come, not wrong', () => {
    expect(wrong(days(2026), 2026)).toEqual([]);
    expect(wrong(days())).toEqual([]);
    expect(checkHolidays(2026, days(2026), issued(2026)).every((c) => c.state === 'OK')).toBe(true);
    expect(checkHolidays(2027, days(), issued()).filter((c) => c.state === 'TO_COME')).toEqual([
      { state: 'TO_COME', text: "Still to be announced: Eid'l Fitr, Eid'l Adha" },
    ]);
    expect(missingEid(days(2026))).toEqual([]);
  });

  it('fails when one of the 10 regular holidays is missing or of another kind', () => {
    const law = ["New Year's Day", 'Maundy Thursday', 'Good Friday', 'Araw ng Kagitingan', 'Labor Day', 'Independence Day',
      'National Heroes Day', 'Bonifacio Day', 'Christmas Day', 'Rizal Day'];
    for (const name of law) {
      const text = `Missing, or not a regular holiday: ${name}`;
      expect(wrong(days().filter((d) => d.name !== name))).toContain(text);
      expect(wrong(but(name, { kind: 'SPECIAL' }))).toContain(text);
    }
  });

  it('fails when a day is on the wrong date', () => {
    expect(wrong(but('Rizal Day', { date: '2027-12-29' }))).toContain('Not on the usual date: Rizal Day should be Dec 30');
    expect(wrong(but('National Heroes Day', { date: '2027-08-23' }))).toContain('Wrong day: National Heroes Day should be Aug 30');
    expect(wrong(but('Good Friday', { date: '2027-04-02' }))).toContain('Holy Week does not fit Easter: Good Friday should be Mar 26');
    expect(wrong(but('Black Saturday', { date: '2027-04-03' }))).toContain('Holy Week does not fit Easter: Black Saturday should be Mar 27');
  });

  it("fails on last year's dates under this year", () => {
    const old = days(2026).map((d) => ({ ...d, date: d.date.replace('2026', '2027') }));
    expect(wrong(old).join()).toMatch(/National Heroes Day should be Aug 30.*Holy Week does not fit/);
  });

  it('fails on a day that is there twice or in another year', () => {
    expect(wrong([...days(), { date: '2027-12-26', name: 'Christmas Day', kind: 'REGULAR' }]).join()).toContain('Christmas Day twice');
    expect(wrong(but('Rizal Day', { date: '2026-12-30' })).join()).toContain('Rizal Day is not in 2027');
  });

  it('fails on a day without a proclamation, one left out, and a proclamation that is not named', () => {
    const extra = { date: '2027-07-01', name: 'Made-up Day', kind: 'SPECIAL' as const };
    expect(wrong([...days(), extra])).toEqual(['Different from the proclamations we read: Made-up Day']);
    expect(wrong(days().filter((d) => d.name !== 'Christmas Eve'))).toEqual([
      'Different from the proclamations we read: Christmas Eve (Dec 24) is missing',
    ]);
    expect(wrong(but('Chinese New Year', { kind: 'SPECIAL_WORKING' })).join()).toContain('Chinese New Year');
    expect(wrong(days(), 2027, 'Proclamation No. 1').join()).toContain('Different from the proclamations we read');
    expect(wrong([]).length).toBeGreaterThan(1);
  });

  it('fails for a year whose proclamations nobody read, and for Eid as another kind of day', () => {
    const next = days().map((d) => ({ ...d, date: d.date.replace('2027', '2028') }));
    expect(wrong(next, 2028, issued()).join()).toContain('We have not read the proclamations of 2028');
    expect(wrong([...days(), { date: '2027-03-10', name: 'Eid’l Fitr', kind: 'SPECIAL' }]).join()).toContain('Missing, or not a regular holiday: Eid’l Fitr');
  });
});
