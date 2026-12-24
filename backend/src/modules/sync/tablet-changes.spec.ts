import { describeChanges, type Change } from './tablet-changes';

const many = (kind: Change['kind'], n: number): Change[] => Array.from({ length: n }, () => ({ kind, name: 'Ana' }));

describe('describeChanges', () => {
  it('names up to 3', () => {
    expect(describeChanges([{ kind: 'person', name: 'Marc' }, { kind: 'card', name: null }])).toBe("Marc's details, 1 card");
    expect(describeChanges([{ kind: 'person', name: 'Ana', isNew: true }, { kind: 'time', name: 'Ben' }, { kind: 'setting', name: 'plans' }])).toBe(
      "Ana (new), Ben's times, plans",
    );
  });
  it('counts from 4 on, in one line however many', () => {
    expect(describeChanges(many('person', 4))).toBe('4 people');
    expect(describeChanges([...many('card', 50), ...many('person', 950)])).toBe('950 people, 50 cards');
    expect(describeChanges([...many('person', 12_345), ...many('pass', 1)])).toBe('12,345 people, 1 pass');
  });
});
