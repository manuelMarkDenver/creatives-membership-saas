import { wordsOf } from '../official-rates/page-text';

export interface Proclamation {
  /** Year and number: "2026-1427". */
  id: string;
  number: number;
  title: string;
  /** YYYY-MM-DD */
  signedOn: string;
  link: string;
  /** About holidays or special days, and for whom. Null: about something else. */
  about: 'COUNTRY' | 'LOCAL' | null;
}

const BASE = 'https://lawphil.net/executive/proc';
export const listAddress = (year: number) => `${BASE}/proc${year}/proc${year}.html`;

const MAX_TITLE = 300;
const MAX_ROWS = 2_000;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** "September 8, 2026" to 2026-09-08. */
function dayFrom(words: string): string | null {
  const found = /\b([a-z]{3,9})\.? (\d{1,2}), ?(20\d{2})\b/i.exec(words);
  const month = found ? MONTHS.indexOf(found[1].toLowerCase()) + 1 : 0;
  if (!found || !month) return null;
  return `${found[3]}-${String(month).padStart(2, '0')}-${found[2].padStart(2, '0')}`;
}

/**
 * For everyone, or only for one city, province or region. In doubt it is for everyone: then a person looks.
 * "a Special (Non-Working) Day in the City of Baguio" is local, "Day in Observance of" is not.
 */
export function aboutOf(title: string): Proclamation['about'] {
  if (!/\bholidays?\b|non-? ?working|\bspecial \(?working|\beid|special days?\b/i.test(title)) return null;
  if (/throughout|country|nationwide|philippines|regular holidays? and special/i.test(title)) return 'COUNTRY';
  return /\b(?:holidays?|days?),? (?:in|within|for)(?! ?(?:observance|commemoration|celebration|honou?r|view|connection|the year))/i.test(title)
    ? 'LOCAL'
    : 'COUNTRY';
}

/**
 * The rows of one year's list. Everything in them is text from outside: only words are taken, cut to size, and
 * the link is built from the number, never copied. Splits instead of matching, so no page can make it slow.
 */
export function readProclamations(html: string, year: number): { found: Proclamation[]; unread: number } {
  const found = new Map<string, Proclamation>();
  let unread = 0;
  for (const row of html.split(/<tr\b/i).slice(1, MAX_ROWS)) {
    const [, first = '', second = ''] = row.split(/<td\b[^>]{0,200}>/i);
    const head = wordsOf(first).slice(0, 200);
    const number = Number(/^Proclamation No\. ?(\d{1,5})\b/i.exec(head)?.[1]);
    if (!number) continue;
    // The President's name follows the subject on older rows
    const tenure = second.search(/<a class="?tenure/i);
    const title = wordsOf(tenure < 0 ? second : second.slice(0, tenure)).slice(0, MAX_TITLE);
    const signedOn = dayFrom(head);
    if (!title || !signedOn) {
      unread++;
      continue;
    }
    const id = `${year}-${number}`;
    const about = aboutOf(title);
    // The list has mistakes: one number twice, for two different things. Then the one for everyone counts
    if (found.has(id) && (about !== 'COUNTRY' || found.get(id)!.about === 'COUNTRY')) continue;
    // The newest ones have no text of their own there yet: then the list itself
    const hasPage = first.includes(` href="proc_${number}_${year}.html"`);
    found.set(id, {
      id, number, title, signedOn, about,
      link: hasPage ? `${BASE}/proc${year}/proc_${number}_${year}.html` : listAddress(year),
    });
  }
  return { found: [...found.values()], unread };
}
