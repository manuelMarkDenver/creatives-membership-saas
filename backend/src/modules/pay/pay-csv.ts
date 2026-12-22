import { Cell, daysTable, footer, peopleTable, premiumsTable, Table } from './pay-tables';
import { money } from './pay-text';
import type { PeriodView } from './pay.service';

/**
 * Names are typed by people, and a spreadsheet runs a cell that starts with = + - or @ as a formula, so
 * those get a ' in front.
 */
export const safeText = (text: string): string =>
  /^[\s\u0000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(text) || /^[\t\r\n]/.test(text)
    ? `'${text}`
    : text;

const quoted = (text: string) =>
  /[",;\r\n\t]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

/** Only text can be a formula: an amount below zero is a number. */
export function csvCell(cell: Cell): string {
  if (typeof cell === 'string') return quoted(safeText(cell));
  if (typeof cell === 'number') return String(cell);
  if ('centavos' in cell) return money(cell.centavos);
  if ('seconds' in cell) return (cell.seconds / 3600).toFixed(2);
  return cell.date;
}

/** The mark in front tells Excel it is UTF-8 (names with ñ). */
export function toCsv(table: Table, lines: string[]): string {
  const rows = [table.head, ...table.rows, [], ...lines.map((line) => [line])];
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export const peopleCsv = (view: PeriodView) => toCsv(peopleTable(view), footer(view));
export const premiumsCsv = (view: PeriodView) => toCsv(premiumsTable(view), footer(view));
export const daysCsv = (view: PeriodView) => toCsv(daysTable(view), footer(view));
