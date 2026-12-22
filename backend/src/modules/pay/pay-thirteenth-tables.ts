import { amount, date, type Table } from './pay-tables';
import type { ThirteenthPerson } from './pay-thirteenth';

/** On the page and on everything that leaves it. */
export const PREPARED_YEAR = 'Prepared from locked pay periods. Please check before paying.';

/** The whole year as it is now, or one locked payment: a row per person. */
export function thirteenthTable(people: ThirteenthPerson[], year: number, payment: { paidOn: string; status: string } | null): Table {
  return {
    name: '13th month',
    head: [
      'Name', 'Employee code', 'Year', 'Start date', 'Last day', 'Basic pay before (PHP)', 'Basic pay from locked periods (PHP)', 'Basic pay (PHP)',
      '13th month (PHP)', 'Paid before (PHP)', payment ? 'This payment (PHP)' : 'To pay now (PHP)', 'Still to pay after (PHP)', 'Typed by hand by', 'How',
      'Paid on', 'Status',
    ],
    rows: people.map((p) => [
      p.name,
      p.employeeCode ?? '',
      year,
      date(p.startsOn),
      date(p.endsOn),
      amount(p.earlier?.centavos),
      amount(p.earned.reduce((n, e) => n + (e.basicCentavos ?? 0), 0)),
      amount(p.basicCentavos),
      amount(p.thirteenthCentavos),
      amount(p.paidCentavos),
      amount(p.now.centavos),
      amount(p.leftCentavos === null || p.now.centavos === null ? null : p.leftCentavos - p.now.centavos),
      p.now.typed?.by ?? '',
      p.missing ?? p.how.join('. '),
      date(payment?.paidOn ?? null),
      payment?.status ?? 'Not locked',
    ]),
  };
}

/** What each person's basic pay is made of: a row per pay period. */
export function basicPayTable(people: ThirteenthPerson[]): Table {
  return {
    name: 'Basic pay per period',
    head: ['Name', 'Employee code', 'From', 'To', 'Basic pay (PHP)', 'Typed by hand by'],
    rows: people.flatMap((p) => [
      ...(p.earlier && p.earlier.centavos !== null
        ? [[p.name, p.employeeCode ?? '', '', `before ${p.earlier.before}`, amount(p.earlier.centavos), p.earlier.typed?.by ?? '']]
        : []),
      ...p.earned.map((e) => [p.name, p.employeeCode ?? '', date(e.from), date(e.to), amount(e.basicCentavos), '']),
    ]),
  };
}
