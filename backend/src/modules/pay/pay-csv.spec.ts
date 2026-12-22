import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { csvCell, daysCsv, peopleCsv } from './pay-csv';
import { periodXlsx } from './pay-xlsx';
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
    from: '2026-12-01', to: '2026-12-15', record: null, hasFinalPay: false,
    people: [{
      memberId: 'a', items: [], name: '=Ana', nickname: null, daysWorked: 2, paidSeconds: 16.5 * 3600, grossCentavos: 1234_05, daysWithoutRate: 0,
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
      "'=Ana,,2026-12-01,2026-12-15,2,16.50,\"80.00 per hour; 700.00 per day from 2026-12-02\",1234.05,0,Not locked",
    );
  });

  it('one row per day, Manila time, with the date when the tap out is on the next one', () => {
    expect(daysCsv(view).split('\r\n').slice(1, 3)).toEqual([
      "'=Ana,,2026-12-01,10:00 PM,2026-12-02 6:30 AM,8.50,80.00 per hour,no,Not locked",
      "'=Ana,,2026-12-02,9:00 AM,,0.00,700.00 per day,accepted,Not locked",
    ]);
  });

  it('an amount below zero stays a number', () => expect(csvCell({ centavos: -250_05 })).toBe('-250.05'));

  it('Excel: a whole zip with numbers as numbers, dates as dates, and text that is never a formula', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'pay-')), 'pay.xlsx');
    writeFileSync(file, periodXlsx(view));
    // Python's zipfile checks every checksum
    const read = `import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(z.read('xl/worksheets/sheet1.xml').decode())`;
    const xml = execFileSync('python3', ['-I', '-c', read, file]).toString();
    expect(xml).toContain('<c r="A2" s="0" t="inlineStr"><is><t xml:space="preserve">\'=Ana</t></is></c>');
    expect(xml).toContain('<c r="F2" s="3"><v>16.5</v></c>');
    expect(xml).toContain('<c r="H2" s="2"><v>1234.05</v></c>');
    expect(xml).toContain('<c r="C2" s="4"><v>46357</v></c>'); // Dec 1, 2026
    expect(xml).not.toContain('<f>');
    expect(xml).toContain('Prepared from tapped hours. Please check before paying.');
  });
});
