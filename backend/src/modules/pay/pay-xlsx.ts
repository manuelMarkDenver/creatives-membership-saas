import { safeText } from './pay-csv';
import { amountsTable, Cell, daysTable, footer, hasPremiums, peopleTable, premiumsTable, Table } from './pay-tables';
import { dayNumber } from './pay-periods';
import type { PeriodView } from './pay.service';

/**
 * A plain .xlsx, written here instead of with a package. It needs only text, numbers, dates and a bold first
 * row, which is a zip of a few small XML files. The well-known packages are either no longer kept up on npm
 * (xlsx, exceljs) or far more than this, and pay would then depend on them.
 * Amounts are real numbers with 2 decimals, dates real dates. Text is never a formula.
 */
const STYLE = { text: 0, head: 1, money: 2, hours: 3, date: 4 } as const;
/** Day 0 of a spreadsheet is Dec 30, 1899. */
const DAY_ZERO = dayNumber('1899-12-30');

const escaped = (text: string) =>
  text
    // Not allowed in XML at all
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** 0 → A, 27 → AB */
function column(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function cellXml(cell: Cell, at: string, style: number = STYLE.text): string {
  if (typeof cell === 'string')
    return cell === ''
      ? ''
      : `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escaped(safeText(cell))}</t></is></c>`;
  const number = (value: number | string, s: number) => `<c r="${at}" s="${s}"><v>${value}</v></c>`;
  if (typeof cell === 'number') return number(cell, STYLE.text);
  if ('centavos' in cell) return number((cell.centavos / 100).toFixed(2), STYLE.money);
  if ('seconds' in cell) return number(cell.seconds / 3600, STYLE.hours);
  return number(dayNumber(cell.date) - DAY_ZERO, STYLE.date);
}

const rowXml = (cells: Cell[], n: number, style?: number) =>
  `<row r="${n}">${cells.map((c, i) => cellXml(c, `${column(i)}${n}`, style)).join('')}</row>`;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const DOC = 'http://schemas.openxmlformats.org/officeDocument/2006';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';

function sheetXml(table: Table, lines: string[]): string {
  const rows = [
    rowXml(table.head, 1, STYLE.head),
    ...table.rows.map((r, i) => rowXml(r, i + 2)),
    ...lines.map((line, i) => rowXml([line], table.rows.length + 3 + i)),
  ];
  const widths = table.head.map((h, i) => {
    const longest = Math.max(
      h.length,
      ...table.rows.map((r) => (typeof r[i] === 'string' ? r[i].length : 11)),
    );
    return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(longest + 2, 60)}" customWidth="1"/>`;
  });
  return `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.join('')}</cols><sheetData>${rows.join('')}</sheetData></worksheet>`;
}

const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export const periodXlsx = (view: PeriodView): Buffer =>
  toXlsx([
    peopleTable(view),
    daysTable(view),
    ...(hasPremiums(view) ? [premiumsTable(view)] : []),
    ...(view.people.some((p) => p.items.length) ? [amountsTable(view)] : []),
  ], footer(view));

/** A sheet per table, each with the same lines under it. */
export function toXlsx(tables: Table[], lines: string[]): Buffer {
  const each = (part: (n: number, t: Table) => string) => tables.map((t, i) => part(i + 1, t)).join('');
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${each((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}</Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${DOC}/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    // Sheet names: at most 31 characters
    ['xl/workbook.xml', `${XML}<workbook xmlns="${MAIN}" xmlns:r="${DOC}/relationships"><sheets>${each((n, t) => `<sheet name="${escaped(t.name.slice(0, 31))}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${PACKAGE}/relationships">${each((n) => `<Relationship Id="rId${n}" Type="${DOC}/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`)}<Relationship Id="rId${tables.length + 1}" Type="${DOC}/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...tables.map((t, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(t, lines)]),
  ]);
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = (data: Buffer) => {
  let c = 0xffffffff;
  for (const byte of data) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A zip without compression: a header and the bytes for each file, then the list of them all. */
function zip(files: [name: string, content: string][]): Buffer {
  const body: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content, 'utf8');
    const file = Buffer.from(name, 'utf8');
    // What both headers have: version, flags (UTF-8 names), no compression, time and date (Jan 1, 1980)
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(0x0800, 2);
    shared.writeUInt16LE(0x21, 8);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(file.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), shared, file, data]);
    const entry = Buffer.alloc(14);
    entry.writeUInt32LE(offset, 10);
    list.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), shared, entry, file]));
    body.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, directory, end]);
}
