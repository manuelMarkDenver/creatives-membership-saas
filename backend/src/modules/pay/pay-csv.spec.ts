import { csvCell, daysCsv, peopleCsv } from './pay-csv';
import type { PeriodView } from './pay.service';

describe('pay CSV', () => {
  it.each([
    ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
    ['+63 900', "'+63 900"],
    ['-cmd', "'-cmd"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['  =1+1', "'  =1+1"],
    ['\t=1', `"'\t=1"`],
    ['＝1+1', "'＝1+1"],
    ['Ana, "Annie"', '"Ana, ""Annie"""'],
    ['two\nlines', '"two\nlines"'],
    ['Peña', 'Peña'],
    ['Jean-Luc', 'Jean-Luc'],
    ['', ''],
  ])('%j becomes %j', (text, cell) => expect(csvCell(text)).toBe(cell));

  const view = {
    from: '2026-12-01', to: '2026-12-15', record: null,
    people: [{
      memberId: 'a', name: '=Ana', nickname: null, daysWorked: 2, paidSeconds: 16.5 * 3600, grossCentavos: 1234_05, daysWithoutRate: 0,
      rates: [{ unit: 'HOUR', centavos: 80_00, startsOn: '2026-01-01' }, { unit: 'DAY', centavos: 700_00, startsOn: '2026-12-02' }],
      days: [
        { date: '2026-12-01', paidSeconds: 8.5 * 3600, missingTapOut: false, inNow: false, worked: true, accepted: null,
          taps: [{ at: '2026-12-01T14:00:00.000Z', direction: 'IN' }, { at: '2026-12-01T22:30:00.000Z', direction: 'OUT' }] },
        { date: '2026-12-02', paidSeconds: 0, missingTapOut: true, inNow: false, worked: true, accepted: { by: 'x', at: 'y' },
          taps: [{ at: '2026-12-02T01:00:00.000Z', direction: 'IN' }] },
      ],
    }],
  } as unknown as PeriodView;

  it('one row per person', () => {
    expect(peopleCsv(view).split('\r\n')[1]).toBe(
      "'=Ana,,2026-12-01,2026-12-15,2,16.50,\"80.00 per hour; 700.00 per day from 2026-12-02\",1234.05,0,Not approved",
    );
  });

  it('one row per day, Manila time, with the date when the tap out is on the next one', () => {
    expect(daysCsv(view).split('\r\n').slice(1, 3)).toEqual([
      "'=Ana,,2026-12-01,10:00 PM,2026-12-02 6:30 AM,8.50,80.00 per hour,no,Not approved",
      "'=Ana,,2026-12-02,9:00 AM,,0.00,700.00 per day,accepted,Not approved",
    ]);
  });
});
