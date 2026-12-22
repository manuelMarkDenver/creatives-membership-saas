import { readFileSync } from 'fs';
import { join } from 'path';
import { PLACE_TYPES } from '../place-types/place-types';
import { codeFor, startDateOf, topNumber } from './employee-codes';

describe('employee codes', () => {
  it('count on from the highest of our own codes, whatever else is used', () => {
    expect(topNumber([])).toBe(0);
    expect(topNumber(['E-002', 'E-010', null, 'M-99', 'E-7b', '500', 'e-11', 'E-999999999999'])).toBe(11);
    expect([1, 42, 999, 1000].map(codeFor)).toEqual(['E-001', 'E-042', 'E-999', 'E-1000']);
  });

  it('a start date is that day in Manila, and must be a real one', () => {
    expect(startDateOf('2026-02-28').toISOString()).toBe('2026-02-28T00:00:00.000Z');
    for (const bad of ['2026-02-30', '28/02/2026', '', null, 5]) expect(() => startDateOf(bad)).toThrow('Start date must be a date');
  });

  it('the migration that gave the first codes covers every time-clock place', () => {
    const sql = readFileSync(
      join(__dirname, '../../../prisma/migrations/20261224010000_people_employee_codes/migration.sql'), 'utf8');
    const keys = PLACE_TYPES.filter((t) => t.group === 'time-clock').map((t) => `'${t.key}'`);
    expect(sql).toContain(`IN (${keys.join(', ')})`);
  });
});
