/**
 * What of a page is compared from week to week. Pages change on every load without saying anything new,
 * so these are left out:
 * - everything that isn't text a person reads: scripts, styles, comments, and all tags with their codes
 *   (security tokens, session ids, picture addresses)
 * - clock times, and lines that are only a date with its weekday ("Tuesday, December 22, 2026")
 * - lines without a letter, such as a visitor counter
 * - the order, and lines that are there twice (rotating banners)
 * - lines that differ between two readings a moment apart (rate-pages.service.ts)
 * Addresses of PDF files are kept, without what follows a "?": a new circular under an old title still shows.
 */
const MAX_LINES = 3_000;
const MAX_LENGTH = 300;

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'",
};
const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-f]{1,6}|[a-z]{2,8});/gi, (all, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? all;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
  });

const DAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const ONLY_A_DATE = new RegExp(`^(?:today is )?${DAY},? [a-z]+\\.? \\d{1,2},? \\d{4},?$|^${DAY},? \\d{1,2} [a-z]+ \\d{4},?$`, 'i');

const tidy = (line: string) =>
  line
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?(\s?[ap]\.?m\b\.?)?/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LENGTH);

/** Their insides are not text a person reads. */
const UNSEEN = new Set(['script', 'style', 'noscript', 'template', 'svg']);
/** Inside a line, so they don't cut it in two. */
const INLINE = new Set(['b', 'i', 'u', 'em', 'strong', 'span', 'a', 'small', 'sup', 'sub', 'font']);

/**
 * The text and the PDF addresses. Goes through the page once with indexOf and never back: patterns like
 * <[^>]*> take minutes on a page made to be slow, and that would stop the whole server.
 */
function take(html: string) {
  const lower = html.toLowerCase();
  const text: string[] = [];
  const files: string[] = [];
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) {
      text.push(html.slice(at));
      break;
    }
    text.push(html.slice(at, open));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const end = html.indexOf('>', open);
    if (end < 0) break;
    const tag = html.slice(open + 1, end);
    at = end + 1;
    const name = /^\/?([a-z0-9]{1,12})/i.exec(tag)?.[1].toLowerCase() ?? '';
    if (UNSEEN.has(name) && tag[0] !== '/') {
      const close = lower.indexOf(`</${name}`, at);
      if (close < 0) break;
      at = close;
      continue;
    }
    if (!INLINE.has(name)) text.push('\n');
    if (name === 'a' && tag.length < 3_000) {
      const href = /\shref\s{0,5}=\s{0,5}(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i.exec(tag);
      const file = (href?.[1] ?? href?.[2] ?? href?.[3] ?? '').split(/[?#]/)[0].trim();
      if (/\.pdf$/i.test(file)) files.push(`File: ${decode(file)}`);
    }
  }
  return { text: text.join(''), files };
}

export function linesOf(html: string): string[] {
  const { text, files } = take(html);
  const lines = [...decode(text).split('\n').map((l) => l.slice(0, 5_000)), ...files]
    .map(tidy)
    .filter((l) => /\p{L}/u.test(l) && !ONLY_A_DATE.test(l));
  return [...new Set(lines)].sort().slice(0, MAX_LINES);
}

/** What a piece of a page says, on one line. */
export const wordsOf = (html: string) =>
  decode(take(html).text).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();

/** Lines in both, for leaving out what differs between two readings. */
export const inBoth = (a: string[], b: string[]) => {
  const other = new Set(b);
  return a.filter((l) => other.has(l));
};

export function differences(before: string[], after: string[]) {
  const [old, now] = [new Set(before), new Set(after)];
  return { added: after.filter((l) => !old.has(l)), removed: before.filter((l) => !now.has(l)) };
}

/** A page that only asks whether you are human, with a normal answer code. */
export const isRobotCheck = (html: string, lines: string[]) =>
  lines.join('').length < 3_000 &&
  /captcha|are you (a )?(human|robot)|not a robot|just a moment|checking your browser|verify you are|incapsula|imperva|access denied|request unsuccessful|cf-chl|unusual traffic/i.test(html);
