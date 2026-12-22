import type { PeriodView } from './pay.service';
import type { Rate } from './pay-money';
import { rateOn } from './pay-money';

const time = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  hour: 'numeric',
  minute: '2-digit',
});
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' });

const money = (centavos: number) =>
  `${Math.floor(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;
const hours = (seconds: number) => (seconds / 3600).toFixed(2);
const rateText = (r: Rate) =>
  `${money(r.centavos)} per ${r.unit === 'HOUR' ? 'hour' : 'day'}`;

/**
 * One cell. Names are typed by people, and a spreadsheet runs a cell that starts with = + - or @ as a
 * formula, so those get a ' in front.
 */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[\s\u0000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return /[",;\r\n\t]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** On the page and on everything that leaves it. */
export const PREPARED =
  'Prepared from tapped hours. Please check before paying.';

/** The mark in front tells Excel it is UTF-8 (names with ñ). */
const toCsv = (rows: (string | number)[][]) =>
  `\uFEFF${[...rows, [], [PREPARED]].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

const statusOf = (view: PeriodView) =>
  view.record
    ? `${view.record.status === 'APPROVED' ? 'Locked' : 'Reopened'}, version ${view.record.version}`
    : 'Not locked';

export function peopleCsv(view: PeriodView): string {
  return toCsv([
    [
      'Name', 'Nickname', 'From', 'To', 'Days', 'Paid hours', 'Rate', 'Estimated gross (PHP)', 'Days without a rate', 'Status',
    ],
    ...view.people.map((p) => [
      p.name,
      p.nickname ?? '',
      view.from,
      view.to,
      p.daysWorked,
      hours(p.paidSeconds),
      p.rates
        .map((r, i) => (i ? `${rateText(r)} from ${r.startsOn}` : rateText(r)))
        .join('; '),
      p.grossCentavos === null ? '' : money(p.grossCentavos),
      p.daysWithoutRate,
      statusOf(view),
    ]),
  ]);
}

/** Without amounts: pay is rounded once per person, so rounded days would not add up to it. */
export function daysCsv(view: PeriodView): string {
  return toCsv([
    [
      'Name', 'Nickname', 'Date', 'First in', 'Last out', 'Paid hours', 'Rate', 'Missing tap out', 'Status',
    ],
    ...view.people.flatMap((p) =>
      p.days.map((d) => {
        const rate = rateOn(p.rates, d.date);
        const at = (iso: string | undefined) => {
          if (!iso) return '';
          const on = day.format(new Date(iso));
          const clock = time.format(new Date(iso)).replace(/\u202f/g, ' ');
          return on === d.date ? clock : `${on} ${clock}`;
        };
        const missing = d.accepted ? 'accepted' : 'yes';
        return [
          p.name,
          p.nickname ?? '',
          d.date,
          at(d.taps[0]?.at),
          at(d.taps.filter((t) => t.direction === 'OUT').at(-1)?.at),
          hours(d.paidSeconds),
          rate ? rateText(rate) : '',
          d.inNow ? 'in now' : d.missingTapOut ? missing : 'no',
          statusOf(view),
        ];
      }),
    ),
  ]);
}
