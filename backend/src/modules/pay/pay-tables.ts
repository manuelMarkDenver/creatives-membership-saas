import type { PayItem } from './pay-benefits';
import { Rate, rateOn } from './pay-money';
import { monthName, rateText } from './pay-text';
import type { PeriodView } from './pay.service';

/** What a period exports, once for CSV and Excel (pay-csv.ts, pay-xlsx.ts). */
export type Cell =
  | string
  | number
  | { centavos: number }
  | { seconds: number }
  /** YYYY-MM-DD */
  | { date: string };

export interface Table {
  name: string;
  head: string[];
  rows: Cell[][];
}

/** On the page and on everything that leaves it. */
export const PREPARED = 'Prepared from tapped hours. Please check before paying.';

/** Under every table. */
export const footer = (view: PeriodView): string[] => [
  PREPARED,
  ...(view.hasFinalPay ? [`Net pay. ${view.notIncluded}`] : []),
];

const time = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  hour: 'numeric',
  minute: '2-digit',
});
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' });

const statusOf = (view: PeriodView) =>
  view.record
    ? `${view.record.status === 'APPROVED' ? 'Locked' : 'Reopened'}, version ${view.record.version}`
    : 'Not locked';

const ratesText = (rates: Rate[]) =>
  rates
    .map((r, i) => (i ? `${rateText(r)} from ${r.startsOn}` : rateText(r)))
    .join('; ');

/** Not known stays empty: a 0 would look like an amount. */
const amount = (centavos: number | null | undefined): Cell =>
  centavos === null || centavos === undefined ? '' : { centavos };
const date = (value: string | null): Cell => (value ? { date: value } : '');

/** Every benefit anyone in the period has, in the order they are on the payslip. */
function benefitsIn(view: PeriodView): (PayItem & { hasEmployer: boolean })[] {
  const items = view.people.flatMap((p) => p.items);
  const first = items.filter(
    (i, n) => items.findIndex((x) => x.benefitId === i.benefitId) === n,
  );
  return [
    ...first.filter((i) => i.direction === 'ADD'),
    ...first.filter((i) => i.direction === 'TAKE'),
  ].map((i) => ({
    ...i,
    hasEmployer: items.some((x) => x.benefitId === i.benefitId && x.employerCentavos !== 0),
  }));
}

/** The first ten columns are those of before there was final pay; the others come after them. */
export function peopleTable(view: PeriodView): Table {
  const benefits = benefitsIn(view);
  const more = view.hasFinalPay
    ? [
        'Employee code', 'Start date', 'Last day', 'Pay by the rate (PHP)', 'Days without taps', 'Taken off for them (PHP)',
        ...benefits.flatMap((b) => [
          `${b.name}, ${b.direction === 'ADD' ? 'added' : 'taken'} (PHP)`,
          ...(b.hasEmployer ? [`${b.name}, employer (PHP)`] : []),
        ]),
        'Additions (PHP)', 'Deductions (PHP)', 'Net pay (PHP)', 'Employer share (PHP)', 'Still to type', 'Typed by hand',
      ]
    : [];
  return {
    name: 'Per person',
    head: [
      'Name', 'Nickname', 'From', 'To', 'Days', 'Paid hours', 'Rate', 'Estimated gross (PHP)', 'Days without a rate', 'Status',
      ...more,
    ],
    rows: view.people.map((p) => [
      p.name,
      p.nickname ?? '',
      { date: view.from },
      { date: view.to },
      p.daysWorked,
      { seconds: p.paidSeconds },
      ratesText(p.rates),
      amount(p.grossCentavos),
      p.daysWithoutRate,
      statusOf(view),
      ...(view.hasFinalPay
        ? [
            p.employeeCode ?? '',
            date(p.startsOn),
            date(p.endsOn),
            amount(p.basicCentavos),
            p.missed ? p.missed.days.length : '',
            amount(p.missed?.centavos),
            ...benefits.flatMap((b) => {
              const own = p.items.find((i) => i.benefitId === b.benefitId);
              return [
                amount(own?.employeeCentavos),
                ...(b.hasEmployer ? [amount(own?.employerCentavos)] : []),
              ];
            }),
            { centavos: p.additionsCentavos },
            { centavos: p.deductionsCentavos },
            amount(p.netCentavos),
            { centavos: p.employerCentavos },
            p.items.filter((i) => i.missing.length).map((i) => i.name).join(', '),
            [
              ...(p.missed?.by ? [`Days without taps by ${p.missed.by}`] : []),
              ...p.items.flatMap((i) => (i.typed ? [`${i.name} by ${i.typed.by}`] : [])),
            ].join(', '),
          ]
        : []),
    ]),
  };
}

/** Without amounts: pay is rounded once per person, so rounded days would not add up to it. */
export function daysTable(view: PeriodView): Table {
  return {
    name: 'Per day',
    head: [
      'Name', 'Nickname', 'Date', 'First in', 'Last out', 'Paid hours', 'Rate', 'Missing tap out', 'Status',
    ],
    rows: view.people.flatMap((p) =>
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
          { date: d.date },
          at(d.taps[0]?.at),
          at(d.taps.filter((t) => t.direction === 'OUT').at(-1)?.at),
          { seconds: d.paidSeconds },
          rate ? rateText(rate) : '',
          d.inNow ? 'in now' : d.missingTapOut ? missing : 'no',
          statusOf(view),
        ];
      }),
    ),
  };
}

/** How each amount was worked out: one row per person and benefit. */
export function amountsTable(view: PeriodView): Table {
  return {
    name: 'How amounts were worked out',
    head: [
      'Name', 'Employee code', 'Benefit', 'Added or taken', 'Employee (PHP)', 'Employer (PHP)', 'Calculated (PHP)',
      'Typed by hand by', 'Typed on', 'How', 'Rate from', 'Official paper', 'Source', 'Source checked on',
    ],
    rows: view.people.flatMap((p) =>
      p.items.map((i) => [
        p.name,
        p.employeeCode ?? '',
        i.name,
        i.direction === 'ADD' ? 'Added' : 'Taken',
        amount(i.employeeCentavos),
        amount(i.employerCentavos),
        i.typed ? amount(i.calculated.employee) : '',
        i.typed?.by ?? '',
        i.typed ? { date: day.format(new Date(i.typed.at)) } : '',
        i.note ?? i.how.join('. '),
        i.rule ? monthName(i.rule.from) : '',
        i.rule?.issuance ?? '',
        i.rule?.source ?? '',
        date(i.rule?.checkedOn ?? null),
      ]),
    ),
  };
}
