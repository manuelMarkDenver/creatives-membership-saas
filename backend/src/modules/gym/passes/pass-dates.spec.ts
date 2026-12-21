import {
  daysLeft,
  endOfPassDate,
  isPassCurrent,
  nextPassStart,
  passDate,
} from './pass-dates';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const manila = (s: string) => new Date(`${s}+08:00`);

describe('pass dates (Manila)', () => {
  it('uses the Manila date, also before 8 am when UTC is still on yesterday', () => {
    expect(passDate(manila('2026-12-22T05:10:00'))).toEqual(d('2026-12-22'));
    expect(passDate(manila('2026-12-22T23:59:00'))).toEqual(d('2026-12-22'));
  });

  it('keeps a pass good until midnight on its end date', () => {
    const end = d('2026-12-22');
    expect(isPassCurrent(end, manila('2026-12-22T08:01:00'))).toBe(true);
    expect(isPassCurrent(end, manila('2026-12-22T23:59:59'))).toBe(true);
    expect(isPassCurrent(end, manila('2026-12-23T00:00:00'))).toBe(false);
    expect(endOfPassDate(end)).toEqual(manila('2026-12-22T23:59:59'));
  });

  it('counts days left by date', () => {
    const at = manila('2026-12-22T06:00:00');
    expect(daysLeft(d('2026-12-22'), at)).toBe(0);
    expect(daysLeft(d('2026-12-25'), at)).toBe(3);
    expect(daysLeft(d('2026-12-21'), at)).toBe(-1);
  });

  it('starts a renewal where the pass ends, or today once it is over', () => {
    const at = manila('2026-12-22T21:00:00');
    expect(nextPassStart(d('2026-12-30'), at)).toEqual(d('2026-12-30'));
    expect(nextPassStart(d('2026-12-22'), at)).toEqual(d('2026-12-22'));
    expect(nextPassStart(d('2026-12-21'), at)).toEqual(d('2026-12-22'));
    expect(nextPassStart(null, at)).toEqual(d('2026-12-22'));
  });
});
