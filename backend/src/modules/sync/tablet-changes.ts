/** Words for what a tablet misses. Always one line: names for a few changes, numbers for more. */
export interface Change {
  kind: 'person' | 'card' | 'pass' | 'time' | 'staff' | 'setting';
  /** Whose, by first name; for a setting, which one. null = nobody's (a spare card). */
  name: string | null;
  isNew?: boolean;
}

const NAMED = 3;
const WORDS: Record<Change['kind'], [one: string, more: string]> = {
  person: ['person', 'people'],
  card: ['card', 'cards'],
  pass: ['pass', 'passes'],
  time: ['time correction', 'time corrections'],
  staff: ['staff PIN', 'staff PINs'],
  setting: ['setting', 'settings'],
};
const OWN: Record<Change['kind'], string> = { person: 'details', card: 'card', pass: 'pass', time: 'times', staff: 'staff PIN', setting: '' };

const count = (kind: Change['kind'], n: number) => `${n.toLocaleString('en-US')} ${WORDS[kind][n === 1 ? 0 : 1]}`;

/** "Marc's details, 1 card" or "950 people, 50 cards". */
export function describeChanges(changes: Change[]): string {
  const kinds = Object.keys(WORDS) as Change['kind'][];
  const of = (kind: Change['kind']) => changes.filter((c) => c.kind === kind);
  if (changes.length > NAMED) {
    return kinds.filter((k) => of(k).length).map((k) => count(k, of(k).length)).join(', ');
  }
  return kinds
    .flatMap((k) => {
      const spare = of(k).filter((c) => !c.name).length;
      return [
        ...of(k).filter((c) => c.name).map((c) => (k === 'setting' ? c.name! : c.isNew ? `${c.name} (new)` : `${c.name}'s ${OWN[k]}`)),
        ...(spare ? [count(k, spare)] : []),
      ];
    })
    .join(', ');
}
