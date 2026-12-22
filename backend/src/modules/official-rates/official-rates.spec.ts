import type { OfficialRate } from '@prisma/client';
import { OFFICIAL_BENEFITS } from '../pay/contribution-tables';
import { addMonths } from './months';
import { counting } from './official-rates.service';
import { isPublicAddress, pageAddress } from './page-reader';
import { differences, inBoth, isRobotCheck, linesOf } from './page-text';
import { examples, FIRST_NUMBERS, readNumbers, ruleOf } from './rate-numbers';

describe('rate numbers', () => {
  it.each([['SSS', 'sss'], ['PHILHEALTH', 'philhealth'], ['PAGIBIG', 'pagibig']] as const)(
    'the first %s numbers make exactly the tested rule of contribution-tables.ts',
    (benefit, key) => {
      const made = ruleOf(benefit, readNumbers(benefit, FIRST_NUMBERS[benefit]));
      expect(OFFICIAL_BENEFITS[key].rules).toHaveLength(1);
      expect(OFFICIAL_BENEFITS[key].rules[0]).toMatchObject(made);
      expect(Object.keys(made).every((k) => k in OFFICIAL_BENEFITS[key].rules[0])).toBe(true);
    },
  );

  const pct = FIRST_NUMBERS.PHILHEALTH;
  const sss = FIRST_NUMBERS.SSS;
  it.each([
    ['a rate typed ten times too high', 'PHILHEALTH', { ...pct, employeeRate: 2500 }],
    ['a rate of nothing', 'PHILHEALTH', { ...pct, employeeRate: 0 }],
    ['a negative rate', 'PHILHEALTH', { ...pct, employerRate: -250 }],
    ['parts of a hundredth of a percent', 'PHILHEALTH', { ...pct, employeeRate: 2.5 }],
    ['text', 'PHILHEALTH', { ...pct, employeeRate: '250' }],
    ['not a number', 'PHILHEALTH', { ...pct, cap: NaN }],
    ['a floor above the cap', 'PHILHEALTH', { ...pct, floor: 200_000_00 }],
    ['a missing field', 'PHILHEALTH', { ...pct, cap: undefined }],
    ['an unknown field', 'PHILHEALTH', { ...pct, bonus: 1 }],
    ['low pay outside Pag-IBIG', 'PHILHEALTH', { ...pct, lowPayUpTo: 1_500_00, lowPayEmployeeRate: 100 }],
    ['half of low pay', 'PAGIBIG', { ...FIRST_NUMBERS.PAGIBIG, lowPayUpTo: null }],
    ['low pay above the normal rate', 'PAGIBIG', { ...FIRST_NUMBERS.PAGIBIG, lowPayEmployeeRate: 300 }],
    ['steps that miss the highest credit', 'SSS', { ...sss, highestCredit: 35_100_00 }],
    ['highest below lowest', 'SSS', { ...sss, highestCredit: 4_000_00 }],
    ['endless brackets', 'SSS', { ...sss, step: 2 }],
    ['parts of a centavo', 'SSS', { ...sss, employeeRate: 501, step: 500_10, highestCredit: 5_000_00 + 500_10 }],
    ['EC in pesos and centavos mixed up', 'SSS', { ...sss, ecHigh: 3_000_00 }],
    ['the numbers of another benefit', 'SSS', pct],
    ['a list', 'SSS', []],
    ['nothing', 'SSS', null],
  ] as const)('refuses %s', (_name, benefit, numbers) => {
    expect(() => readNumbers(benefit, numbers)).toThrow();
  });

  it('works out examples the way pay does', () => {
    const of = (b: 'SSS' | 'PHILHEALTH' | 'PAGIBIG') =>
      examples(ruleOf(b, FIRST_NUMBERS[b])).map((e) => [e.payCentavos, e.employeeCentavos, e.employerCentavos].map((c) => c / 100));
    expect(of('SSS')).toEqual([
      [1500, 250, 510], [8000, 400, 810], [15000, 750, 1530], [25000, 1250, 2530], [40000, 1750, 3530], [120000, 1750, 3530],
    ]);
    expect(of('PHILHEALTH')).toEqual([
      [1500, 250, 250], [8000, 250, 250], [15000, 375, 375], [25000, 625, 625], [40000, 1000, 1000], [120000, 2500, 2500],
    ]);
    expect(of('PAGIBIG')).toEqual([
      [1500, 15, 30], [8000, 160, 160], [15000, 200, 200], [25000, 200, 200], [40000, 200, 200], [120000, 200, 200],
    ]);
  });
});

describe('which confirmed rate counts', () => {
  const rate = (fromMonth: string, throughMonth: string, confirmedAt = 1) =>
    ({ id: `${fromMonth}/${confirmedAt}`, fromMonth, throughMonth, confirmedAt: new Date(confirmedAt) }) as OfficialRate;
  const spans = (rows: OfficialRate[]) => counting(rows).map((r) => [r.id, r.through]);

  it('an older one ends where a newer one starts, and never two for one month', () => {
    expect(spans([rate('2027-07', '2027-12'), rate('2025-01', '2027-12')])).toEqual([
      ['2025-01/1', '2027-06'], ['2027-07/1', '2027-12'],
    ]);
  });
  it('a gap stays a gap', () => {
    expect(spans([rate('2025-01', '2026-12'), rate('2027-03', '2027-12')])[0]).toEqual(['2025-01/1', '2026-12']);
  });
  it('with the same start only the one confirmed last counts', () => {
    expect(spans([rate('2027-01', '2027-12', 5), rate('2027-01', '2027-06', 9)])).toEqual([['2027-01/9', '2027-06']]);
  });
  it('counts months over the end of a year', () => {
    expect([addMonths('2026-12', 1), addMonths('2027-01', -1), addMonths('2026-05', 20)]).toEqual(['2027-01', '2026-12', '2028-01']);
  });
});

describe('what of a page is compared', () => {
  const page = (o: { nonce?: string; time?: string; count?: string; banner?: string[]; title?: string; file?: string; day?: string } = {}) => `
    <html><head><title>Circulars</title><script>var t="${o.nonce ?? 'a1'}"</script><style>.x{}</style></head><body>
    <!-- made ${o.time ?? '10:00'} --><p>Philippine Standard Time: ${o.time ?? '10:00:01 AM'}</p><p>${o.day ?? 'Tuesday, December 22, 2026'}</p>
    <div>${o.count ?? '1,234,567'}</div>${(o.banner ?? ['One', 'Two']).map((b) => `<img src="/${o.nonce}.png"><p>Banner ${b}</p>`).join('')}
    <input type="hidden" name="_token" value="${o.nonce ?? 'a1'}">
    <a href="/files/${o.file ?? 'CI-2024-006.pdf'}?v=${o.nonce ?? 1}">${o.title ?? 'Circular 2024-006 &ndash; <b>Contribution</b> schedule'}</a></body></html>`;

  it('is the same when only codes, times, dates of today, counters and the order of banners differ', () => {
    const later = page({ nonce: 'zz9', time: '11:59:59 PM', count: '1,300,000', banner: ['Two', 'One'], day: 'Monday, January 4, 2027' });
    expect(linesOf(later)).toEqual(linesOf(page()));
    expect(linesOf(page())).toContain('Circular 2024-006 - Contribution schedule');
  });
  it('shows a new title, and a new file under the old title', () => {
    expect(differences(linesOf(page()), linesOf(page({ title: 'Circular 2026-009' }))).added).toEqual(['Circular 2026-009']);
    expect(differences(linesOf(page()), linesOf(page({ file: 'CI-2026-009.pdf' }))).added).toEqual(['File: /files/CI-2026-009.pdf']);
  });
  it('keeps a date that belongs to a line, because that is news', () => {
    expect(linesOf('<p>Effective Friday, January 1, 2027</p>')).toEqual(['Effective Friday, January 1, 2027']);
  });
  it('leaves out what differs between two readings', () => {
    expect(inBoth(['a', 'Visitor 1', 'b'], ['a', 'Visitor 2', 'b'])).toEqual(['a', 'b']);
  });
  it('knows a robot check, and does not take a long page for one', () => {
    const check = '<html><title>Just a moment...</title><p>Verify you are human</p></html>';
    expect(isRobotCheck(check, linesOf(check))).toBe(true);
    const long = `<p>${Array.from({ length: 400 }, (_, i) => `Circular number ${i}</p><p>`).join('')}captcha</p>`;
    expect(isRobotCheck(long, linesOf(long))).toBe(false);
  });
  it('is quick on a page made to be slow', () => {
    const start = Date.now();
    for (const bad of ['<', '<!--', '<script', '<script>', '<a href="', '<a href=x>', '&#', '<b>', 'a ', '1:', ' ', '\n']) linesOf(bad.repeat(3_000_000 / bad.length));
    expect(Date.now() - start).toBeLessThan(5_000);
  }, 60_000);
});

describe('which addresses may be opened', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.7', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '255.255.255.255', '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd00:ec2::254', '::ffff:127.0.0.1', '::ffff:8.8.8.8',
    '64:ff9b::7f00:1', '2002:7f00:1::', '2001:0:7f00:1::', '2001:db8::1', 'ff02::1', 'nonsense', '',
  ])('not %s', (ip) => expect(isPublicAddress(ip)).toBe(false));
  it.each(['8.8.8.8', '172.32.0.1', '203.177.1.1', '2606:4700::1111'])('%s', (ip) => expect(isPublicAddress(ip)).toBe(true));

  it.each([
    'http://www.sss.gov.ph', 'ftp://www.sss.gov.ph', 'file:///etc/passwd', 'javascript:alert(1)', 'https://localhost', 'https://localhost./',
    'https://127.0.0.1', 'https://127.1', 'https://2130706433', 'https://0x7f.1', 'https://[::1]', 'https://[::ffff:7f00:1]', 'https://user:pw@www.sss.gov.ph',
    'https://www.sss.gov.ph:8443', 'https://db.internal', 'https://printer.local', 'https://postgres', 'https://', 'sss', '',
  ])('refuses %s', (url) => expect(() => pageAddress(url)).toThrow());
  it('fills in the year', () => {
    expect(pageAddress(' https://www.philhealth.gov.ph/circulars/{year}/archives.php ', 2027).href).toBe(
      'https://www.philhealth.gov.ph/circulars/2027/archives.php',
    );
  });
});
