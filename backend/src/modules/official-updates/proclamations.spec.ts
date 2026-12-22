import { textFrom } from '../official-rates/page-reader';
import { robotsAllow } from '../official-rates/robots';
import { aboutOf, readProclamations } from './proclamations';

/** Made up, in the two ways the real list writes its rows. */
const old = (n: number, date: string, title: string) => `<tr class="xy"><td>
<a href="proc_${n}_2031.html">Proclamation No. ${n}</a> <br /> ${date}
</td><td>
${title}
<a class=tenure>Some President</a>
</td><td>
<a href="pdf/proc_${n}_2031.pdf"><img src="p.png"></a>
</td></tr>`;
const fresh = (n: number, date: string, title: string) =>
  `<tr class="xy"><td><a class="nya" xref="proc_${n}_2031.html">Proclamation No. ${n}</a><br />${date}</td><td>${title}</td><td></td></tr>`;
const page = (...rows: string[]) => `<table><tr><th>PROCLAMATIONS</th><th>SUBJECT</th></tr>\r\n${rows.join('\r\n')}<tr><td>Library</td></tr></table>`;

describe('Reading the list of proclamations', () => {
  it('takes number, day, title and a link of our own making', () => {
    const { found, unread } = readProclamations(
      page(fresh(12, 'March 4, 2031', 'Declaring Friday a Regular Holiday Throughout the Country'), old(9, 'January 15, 2031', 'Naming  a\r\n Bridge &amp; Road')),
      2031,
    );
    expect(unread).toBe(0);
    expect(found).toEqual([
      {
        id: '2031-12', number: 12, signedOn: '2031-03-04', title: 'Declaring Friday a Regular Holiday Throughout the Country', about: 'COUNTRY',
        link: 'https://lawphil.net/executive/proc/proc2031/proc2031.html',
      },
      {
        id: '2031-9', number: 9, signedOn: '2031-01-15', title: 'Naming a Bridge & Road', about: null,
        link: 'https://lawphil.net/executive/proc/proc2031/proc_9_2031.html',
      },
    ]);
  });

  it('text from outside stays text, short, and never becomes the link', () => {
    const bad = `Holiday <script>alert(1)</script><img src=x onerror=alert(1)>&lt;b&gt;\u202e ${'x'.repeat(5000)}`;
    const [p] = readProclamations(page(old(1, 'May 1, 2031', bad)), 2031).found;
    expect(p.title).toMatch(/^Holiday <b> x+$/);
    expect(p.title).toHaveLength(300);
    const evil = old(2, 'May 1, 2031', 'Holiday').replace('proc_2_2031.html', 'https://evil.example.com/');
    expect(readProclamations(page(evil), 2031).found[0].link).toBe('https://lawphil.net/executive/proc/proc2031/proc2031.html');
  });

  it('a number that is there twice does not hide one for everyone', () => {
    const local = old(7, 'May 1, 2031', 'Declaring a Special (Non-Working) Day in the City of Example');
    const all = old(7, 'May 2, 2031', 'Declaring a Regular Holiday Throughout the Country');
    for (const rows of [[local, all], [all, local]]) {
      expect(readProclamations(page(...rows), 2031).found).toMatchObject([{ id: '2031-7', about: 'COUNTRY', signedOn: '2031-05-02' }]);
    }
  });

  it('reads the older way of writing accents too', () => {
    expect(textFrom(Buffer.from([0x45, 0x69, 0x64, 0x92, 0x6c, 0x20, 0xf1]))).toBe("Eid'l ñ");
    expect(textFrom(Buffer.from('Eid’l ñ'))).toBe('Eid’l ñ');
  });

  it('counts rows it can not read, finds nothing on another page, and is not slowed down', () => {
    expect(readProclamations(page(old(1, 'soon', 'Holiday')), 2031)).toEqual({ found: [], unread: 1 });
    expect(readProclamations('<p>Welcome to our new website</p>', 2031)).toEqual({ found: [], unread: 0 });
    const start = Date.now();
    readProclamations('<tr><td>'.repeat(200_000) + '<'.repeat(500_000), 2031);
    readProclamations(`<tr><td>Proclamation No. 1${' '.repeat(1_000_000)}<td${' '.repeat(1_000_000)}`, 2031);
    expect(Date.now() - start).toBeLessThan(3_000);
  });
});

describe('What a proclamation is about', () => {
  it.each([
    'Declaring the Regular Holidays and Special (Non-Working) Days for the Year 2031',
    'Declaring Friday, 7 March 2031, a Regular Holiday Throughout the Country, in Observance of the Eid’l Fitr',
    'Declaring Monday, 12 May 2031, a Special (Non-working) Holiday Throughout the Country',
    'Declaring Monday, 12 May 2031, a Special (Non-Working) Day',
    'Declaring Monday, 12 May 2031, a Special (Non-Working) Day in Observance of Something New',
    'Amending Proclamation No. 5 on Holidays',
  ])('for everyone: %s', (title) => expect(aboutOf(title)).toBe('COUNTRY'));

  it.each([
    'Declaring Friday, 2 October 2031, a Special (Non-Working) Day in the Municipality of Example, Province of Sample',
    'Declaring 16 - 18 November 2031 as Special (Non-Working) Days in the National Capital Region',
    'Declaring Friday, 09 January 2031, A Special (Non-working) Day in theCity of Example',
  ])('for one part of it: %s', (title) => expect(aboutOf(title)).toBe('LOCAL'));

  it.each([
    'Designating a Parcel of Land as a Special Economic Zone', 'Calling the Congress of the Philippines to a Special Session',
    'Declaring the Month of May as Sample Month',
  ])('something else: %s', (title) => expect(aboutOf(title)).toBeNull());
});

describe('robots.txt', () => {
  const path = '/executive/proc/proc2031/proc2031.html';
  it.each([
    ['', true],
    ['User-agent: *\nDisallow:', true],
    ['User-agent: *\nDisallow: /', false],
    ['User-agent: *\nDisallow: /executive/ # laws', false],
    ['User-agent: *\nDisallow: /executive/\nAllow: /executive/proc/', true],
    ['User-agent: OtherBot\nDisallow: /', true],
    ['User-agent: *\nDisallow: /\n\nUser-agent: OfficialRatesCheck\nDisallow: /private', true],
    ['User-agent: OtherBot\nUser-agent: officialratescheck\nDisallow: /executive', false],
    ['User-agent: *\nDisallow: /*.html$', false],
    ['User-agent: *\nDisallow: /*.pdf$', true],
  ])('%j', (text, may) => expect(robotsAllow(text, path)).toBe(may));
});
