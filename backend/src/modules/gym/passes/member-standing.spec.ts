import { Period, standingsOf } from './member-standing';
import { VOIDED_AT_FRONT_DESK } from './pass-changes';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const now = new Date('2026-12-22T10:00:00+08:00');
let n = 0;
const period = (
  startDate: string,
  endDate: string,
  extra: Partial<Period> = {},
): Period => ({
  id: String(++n),
  memberId: 'm1',
  branchId: 'b1',
  status: 'ACTIVE',
  startDate: d(startDate),
  endDate: d(endDate),
  createdAt: new Date(d('2026-01-01').getTime() + n * 1000),
  cancellationReason: null,
  ...extra,
});
const one = (...p: Period[]) => {
  const all = standingsOf(p, now);
  expect(all).toHaveLength(1);
  return all[0];
};

describe('member standing', () => {
  it('counts a person once and follows the pass that ends last', () => {
    const s = one(
      period('2026-11-22', '2026-12-22'),
      period('2026-12-22', '2027-01-21'),
    );
    expect(s.standing).toBe('ACTIVE');
    expect(s.period.endDate).toEqual(d('2027-01-21'));
    expect(s.since).toEqual(d('2026-11-22'));
  });

  it('is expired once the date passes, even if the row still says ACTIVE', () => {
    expect(one(period('2026-11-21', '2026-12-21')).standing).toBe('EXPIRED');
    expect(one(period('2026-11-22', '2026-12-22')).standing).toBe('ACTIVE');
  });

  it('is active after cancelling a long pass and buying a short one', () => {
    const s = one(
      period('2026-06-01', '2027-06-01', { status: 'CANCELLED' }),
      period('2026-12-20', '2027-01-19'),
    );
    expect(s.standing).toBe('ACTIVE');
    expect(s.period.endDate).toEqual(d('2027-01-19'));
  });

  it('is cancelled when the last thing that happened was a cancel', () => {
    const s = one(
      period('2026-10-01', '2026-10-31'),
      period('2026-12-01', '2026-12-31', { status: 'CANCELLED' }),
    );
    expect(s.standing).toBe('CANCELLED');
  });

  it('leaves out a sale voided at the front desk', () => {
    const voided = period('2026-12-01', '2026-12-31', {
      status: 'CANCELLED',
      cancellationReason: VOIDED_AT_FRONT_DESK,
    });
    expect(standingsOf([voided], now)).toEqual([]);
    expect(one(period('2026-10-01', '2026-10-31'), voided).standing).toBe(
      'EXPIRED',
    );
  });
});
