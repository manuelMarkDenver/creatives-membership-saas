/** Cells of one line of a CSV file, with "quoted, cells" kept whole. */
export function csvCells(line: string): string[] {
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (ch === ',' && !quoted) {
      cells.push(cell.trim())
      cell = ''
    } else cell += ch
  }
  return [...cells, cell.trim()]
}

/** The first line as lower-case column names, and the rest as rows. Empty lines are left out. */
export function readCsv(text: string): { columns: string[]; rows: string[][] } {
  // Excel starts its files with an invisible mark
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim())
  const [first = '', ...rest] = lines
  return { columns: csvCells(first).map((name) => name.toLowerCase()), rows: rest.map(csvCells) }
}
