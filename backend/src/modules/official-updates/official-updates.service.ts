import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { addMonths, monthName, today } from '../official-rates/months';
import { KEYS, missingFrom, OfficialRatesService, type Admin, type OfficialKey } from '../official-rates/official-rates.service';
import { RatePagesService } from '../official-rates/rate-pages.service';
import type { HolidayDay } from '../work-days/holidays';
import { HolidaysService } from '../work-days/holidays.service';
import { aroundMonth, missingEids } from './eid';
import { checkHolidays, shortDay, type Check } from './holiday-checks';
import { TAX_RULES, TAX_SOURCES } from '../pay/tax-tables';
import { HolidayWatchService } from './holiday-watch.service';

export interface UpdateItem {
  /** What the buttons work on, together with `id`. */
  kind: 'HOLIDAYS' | 'RATES' | 'STILL_VALID' | 'PROCLAMATION' | 'PROCLAMATION_LIST' | 'RATE_PAGE' | 'NO_HOLIDAYS' | 'EID' | 'TAX_TABLE';
  id: string;
  title: string;
  lines: string[];
  checks: Check[];
  source: { name: string; link: string } | null;
  /** The code to approve with. Null: not with one button, only on the full page. */
  seen: string | null;
}

type RatePageView = Awaited<ReturnType<RatePagesService['view']>>;

const DAY = 24 * 3600e3;
/** A week between two looks, and some days for a server that slept. */
const FRESH = 10 * DAY;
const code = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const passes = (checks: Check[]) => checks.every((c) => c.state !== 'WARN');
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

const CHANGED = () => new ConflictException('Something changed since you opened this. Look at it again.');
const NEEDS_LOOK = () => new BadRequestException('A check did not pass. Open the full page and compare it there.');

/** The tax table is in the code, so this can only be looked at: after this day places type the tax themselves. */
function taxItems(day: string): UpdateItem[] {
  const last = TAX_RULES[TAX_RULES.length - 1];
  const year = Number(last.through.slice(0, 4)) + 1;
  if (day.slice(0, 7) < `${year - 1}-11`) return [];
  const bill = TAX_SOURCES.bill10345;
  return [
    {
      kind: 'TAX_TABLE', id: String(year), title: `Tax table of ${year}`,
      lines: [
        `Not confirmed yet. Pay that is paid from January ${year} on has no tax amount, and places type it themselves.`,
        ...(year === 2027 ? ['A bill would make the first ₱350,000 a year free of tax from 2027. Look if it became a law, or if the table stays the same.'] : []),
        'Tap1k has to change this in the app, so there is nothing to approve here.',
      ],
      checks: [], source: year === 2027 ? { name: bill.name, link: bill.url } : null, seen: null,
    },
  ];
}

/**
 * Only what waits for a decision, with what we could check ourselves. Approving goes through the same confirm
 * as the full pages, with its lock, its `seen` code and its record of who and when.
 */
@Injectable()
export class OfficialUpdatesService {
  constructor(
    private holidays: HolidaysService,
    private rates: OfficialRatesService,
    private pages: RatePagesService,
    private watch: HolidayWatchService,
  ) {}

  async overview(now = new Date()) {
    const [holidays, rates, pages, watch] = await Promise.all([
      this.holidayItems(now),
      this.rateItems(now),
      Promise.all(KEYS.map((k) => this.pages.view(k, now))),
      this.watch.view(now),
    ]);
    const items: UpdateItem[] = [...holidays.items, ...rates, ...taxItems(today(now))];
    for (const p of watch.news) {
      items.push({
        kind: 'PROCLAMATION', id: p.id, title: `New proclamation found: ${p.title}`,
        lines: ['Open it. If it changes a day, change the list of holidays. Nothing was changed yet.'],
        checks: [], source: { name: `Proclamation No. ${p.id.slice(5)}, ${shortDay(p.signedOn)}, ${p.signedOn.slice(0, 4)}`, link: p.link }, seen: null,
      });
    }
    if (watch.problem) {
      items.push({
        kind: 'PROCLAMATION_LIST', id: 'lawphil', title: 'We could not read the list of proclamations',
        lines: [`${watch.problem}. Please look there yourself for new holidays.`],
        checks: [], source: { name: 'List of proclamations', link: watch.link }, seen: null,
      });
    }
    for (const page of pages) {
      // Said already, as a check of the same item
      if (!page.needsLook || rates.some((r) => r.kind === 'STILL_VALID' && r.id === page.key)) continue;
      items.push({
        kind: 'RATE_PAGE', id: page.key,
        title: page.needsLook === 'CHANGED' ? `${page.name}: the official page changed` : `${page.name}: we could not read the official page`,
        lines: [page.needsLook === 'CHANGED' ? 'Look if the rates did too.' : 'Please check it yourself.'],
        checks: [], source: { name: 'Official page', link: page.link }, seen: null,
      });
    }
    const tries = [...pages.map((p) => p.triedAt), watch.triedAt];
    return {
      items,
      /** The day every page was looked at, at the latest. Null: not all of them yet. */
      checkedAt: tries.some((t) => !t) ? null : new Date(Math.min(...tries.map(Number))),
      /** Holidays without a day yet, on lists that are in use. */
      toCome: holidays.toCome,
      proclamations: { link: watch.link, readAt: watch.readAt, newestOn: watch.newestOn, localCount: watch.localCount },
    };
  }

  async approveHolidays(admin: Admin, id: string, seen: string, now = new Date()) {
    const comparison = await this.holidays.compare(id);
    // The code covers every day on the list, and confirm checks it again under the lock. So what passes here
    // is what gets confirmed.
    if (comparison.seen !== seen) throw CHANGED();
    const { list } = comparison;
    if (!passes(checkHolidays(list.year, list.days, list.issuance, today(now)))) throw NEEDS_LOOK();
    return this.holidays.confirm(admin, id, seen, now, { onChecks: true });
  }

  async approveRates(admin: Admin, id: string, seen: string, now = new Date()) {
    const comparison = await this.rates.compare(id, now);
    if (comparison.seen !== seen) throw CHANGED();
    if (!passes(this.draftChecks(comparison))) throw NEEDS_LOOK();
    return this.rates.confirm(admin, id, seen, now, { onChecks: true });
  }

  async approveStillValid(admin: Admin, key: OfficialKey, seen: string, now = new Date()) {
    const found = (await this.stillValid(now)).find((s) => s.item.id === key);
    if (!found || found.code !== seen) throw CHANGED();
    if (!found.item.seen) throw NEEDS_LOOK();
    return this.rates.stillValid(admin, key, found.rateId, found.until, now, true);
  }

  // ---- Holidays

  private async holidayItems(now: Date) {
    const day = today(now);
    const { years } = await this.holidays.overview(day);
    const [thisYear, month] = day.split('-').map(Number);
    const items: UpdateItem[] = [];
    const toCome: string[] = [];
    for (const { year, current, drafts } of years) {
      if (year < thisYear && !drafts.length) continue;
      if (year >= thisYear) {
        const lists = [...(current ? [current] : []), ...drafts];
        const missing = missingEids(year, current?.days ?? [], day);
        // A draft that has it waits for approval on this page already. Without any list, that is what is said
        const waiting = missing.filter((e) => lists.length && !drafts.some((d) => !missingEids(year, d.days, day).some((m) => m.expected === e.expected)));
        items.push(...waiting.filter((e) => e.isSoon).map((e) => eidItem(year, e)));
        if (current) toCome.push(...missing.filter((e) => !e.isSoon).map((e) => `${e.name} ${year}`));
      }
      for (const draft of drafts) {
        const comparison = await this.holidays.compare(draft.id).catch(() => null);
        if (!comparison) continue; // approved or removed meanwhile
        const checks = checkHolidays(year, comparison.list.days, comparison.list.issuance, day);
        items.push({
          kind: 'HOLIDAYS', id: draft.id, title: current ? `Holidays of ${year} change` : `Holidays of ${year}`,
          lines: [comparison.blocked ?? (current ? changes(comparison.rows) : counts(comparison.list.days)), ...comparison.warnings],
          checks: comparison.blocked ? [] : checks,
          source: { name: comparison.list.issuance, link: comparison.list.source },
          seen: !comparison.blocked && passes(checks) ? comparison.seen : null,
        });
      }
      if (!current && !drafts.length && (year === thisYear || (year === thisYear + 1 && month >= 11))) {
        items.push({
          kind: 'NO_HOLIDAYS', id: String(year), title: `Holidays of ${year}`,
          lines: ['There is no list yet, so no place has these holidays.'], checks: [], source: null, seen: null,
        });
      }
    }
    return { items, toCome };
  }

  // ---- SSS, PhilHealth and Pag-IBIG

  private async rateItems(now: Date): Promise<UpdateItem[]> {
    const { benefits } = await this.rates.overview(now);
    const drafts: UpdateItem[] = [];
    for (const b of benefits) {
      for (const d of b.drafts) {
        const comparison = await this.rates.compare(d.id, now).catch(() => null);
        if (!comparison) continue;
        const checks = this.draftChecks(comparison);
        const changed = comparison.lines.filter((l) => l.changed || l.before === null);
        drafts.push({
          kind: 'RATES', id: d.id, title: `${b.name}: new rates from ${monthName(d.from)}`,
          lines: comparison.blocked
            ? [comparison.blocked]
            : [
                // All of them: nobody approves a number that isn't on the screen
                ...changed.map((l) => (l.before === null ? `${l.name}: ${l.after}` : `${l.name}: ${l.before} becomes ${l.after}`)),
                ...(changed.length ? [] : ['The same numbers as now.']),
                // The others are the checks below, in more words
                ...comparison.warnings.filter((w) => w.startsWith('It ')),
                'We can not read these numbers in the paper ourselves. Open it and compare them.',
              ],
          checks: comparison.blocked ? [] : checks,
          source: { name: d.issuance, link: d.source },
          seen: !comparison.blocked && passes(checks) ? comparison.seen : null,
        });
      }
    }
    return [...drafts, ...(await this.stillValid(now)).map((s) => s.item)];
  }

  private draftChecks({ before, after, examples }: Awaited<ReturnType<OfficialRatesService['compare']>>): Check[] {
    const isOfficial = new URL(after.source).hostname.endsWith('.gov.ph');
    const isJoined = !!before && addMonths(before.through, 1) >= after.from;
    return [
      examples.some((e) => e.big)
        ? { state: 'WARN', text: 'Some amounts change by more than a quarter' }
        : { state: 'OK', text: 'No amount changes by more than a quarter' },
      isJoined ? { state: 'OK', text: 'No month is left without rates' } : { state: 'WARN', text: 'Some months before it have no rates' },
      isOfficial ? { state: 'OK', text: 'The link is a government website' } : { state: 'WARN', text: 'The link is not a government website' },
    ];
  }

  /** Rates that run out, when no draft takes over: the same numbers can go on if the official page has nothing new. */
  private async stillValid(now: Date) {
    const month = today(now).slice(0, 7);
    const [{ benefits }, covered] = await Promise.all([this.rates.overview(now), this.rates.coveredThrough(now)]);
    const found: { item: UpdateItem; code: string; rateId: string; until: string }[] = [];
    for (const [i, b] of benefits.entries()) {
      const { through } = covered[i];
      if (!missingFrom(through, month)) continue;
      const first = through ? addMonths(through, 1) : month;
      if (b.drafts.some((d) => d.from <= first && d.through >= first)) continue;
      // New rates are often signed in the last days of a year. So before it starts only its January can be
      // taken over, and in January, once more has shown, the rest of the year.
      const isNextYear = first.slice(0, 4) > month.slice(0, 4);
      const until = isNextYear ? first : `${first.slice(0, 4)}-12`;
      const latest = [...b.past, ...(b.current ? [b.current] : []), ...b.upcoming].find((r) => r.id === b.latestId);
      const page = await this.pages.view(b.key, now);
      // Rates that start later can't fill the months before them
      const fits = !!latest && latest.from <= first && latest.through < until;
      const checks: Check[] = [
        pageCheck(page, now),
        ...(fits ? [] : [{ state: 'WARN', text: 'There are no rates to go on with' } as const]),
      ];
      const state = code({ key: b.key, latest, until, reading: page.reading, lookedAt: page.lookedAt, checks });
      found.push({
        code: state, rateId: latest?.id ?? '', until,
        item: {
          kind: 'STILL_VALID', id: b.key, title: `${b.name} rates for ${first.slice(0, 4)}`,
          lines: [
            `${through ? `Confirmed only through ${monthName(through)}` : `None are confirmed for ${monthName(month)}`}. The same numbers can go on through ${monthName(until)}.`,
            ...(isNextYear ? ['New rates can still come, so we ask again in January for the rest of the year.'] : []),
            ...(latest?.note ? [`Still open: ${latest.note}`] : []),
          ],
          checks,
          source: { name: 'Official page', link: page.link },
          seen: passes(checks) ? state : null,
        },
      });
    }
    return found;
  }
}

/** Whether we, or a person, looked at the official page lately and found nothing new. */
function pageCheck(page: RatePageView, now: Date): Check {
  if (page.needsLook === 'CHANGED') return { state: 'WARN', text: 'The official page changed. Look if the rates did too' };
  if (page.needsLook === 'BY_HAND') return { state: 'WARN', text: 'We could not read the official page. Look at it yourself' };
  if (page.problem) return { state: 'OK', text: `${page.lookedBy} looked at the official page` };
  if (!page.readAt || now.getTime() - page.readAt.getTime() > FRESH) {
    return { state: 'WARN', text: 'The official page was not read lately' };
  }
  return { state: 'OK', text: 'Nothing new on the official page' };
}

/** Around when, never a day: only the proclamation says which day it is. */
function eidItem(year: number, eid: ReturnType<typeof missingEids>[number]): UpdateItem {
  const [name, month] = [`${eid.name} ${year}`, aroundMonth(eid.expected!)];
  return {
    kind: 'EID', id: `${eid.key}-${eid.expected!.slice(0, 7)}`, checks: [], seen: null,
    title: eid.isPast ? `${name} is missing from the holidays` : `${name} should be announced soon, around ${month}`,
    lines: [
      eid.isPast
        ? `It should have been around ${month}. Find the proclamation and add the day. Until then no place has it.`
        : 'Add it when the proclamation is out.',
    ],
    source: { name: 'Official Gazette', link: 'https://www.officialgazette.gov.ph/' },
  };
}

const counts = (days: HolidayDay[]) => {
  const n = (kind: HolidayDay['kind']) => days.filter((d) => d.kind === kind).length;
  const parts = [many(n('REGULAR'), 'regular holiday'), many(n('SPECIAL'), 'special day')];
  if (n('SPECIAL_WORKING')) parts.push(`${n('SPECIAL_WORKING')} with work`);
  return `${many(days.length, 'day')}: ${parts.join(', ')}.`;
};

/** "New: Eid'l Fitr (Mar 10). Taken off: ..." */
function changes(rows: Awaited<ReturnType<HolidaysService['compare']>>['rows']) {
  const say = (word: string, some: typeof rows) =>
    some.length ? `${word}: ${some.slice(0, 4).map((r) => `${r.name} (${shortDay(r.date)})`).join(', ')}${some.length > 4 ? ` and ${some.length - 4} more` : ''}.` : '';
  const changed = rows.filter((r) => r.changed);
  return [
    say('New', changed.filter((r) => !r.before)),
    say('Taken off', changed.filter((r) => !r.after)),
    say('Another kind of day', changed.filter((r) => r.before && r.after)),
  ].filter(Boolean).join(' ');
}
