import { buildHoursDays } from './hours-report';
import { maybeStillIn, shiftDays, stillIn, worksShifts } from './shift-days';

/** Manila time, December 2026: "22 19:00". */
const at = (t: string) => new Date(`2026-12-${t.replace(' ', 'T')}:00+08:00`);
const taps = (...times: string[]) => times.map((t) => ({ at: at(t) }));
const days = (...times: string[]) =>
  Object.fromEntries([...shiftDays(taps(...times)).days].map(([d, list]) => [d.slice(8), list.length]));

describe('shifts past midnight', () => {
  it('a normal day is as before', () => {
    expect(days('21 08:00', '21 12:00', '21 13:00', '21 17:00', '22 08:00')).toEqual({ 21: 4, 22: 1 });
  });
  it('the tap out the next morning belongs to the evening before', () => {
    expect(days('21 19:00', '22 07:10', '22 19:00', '23 07:00')).toEqual({ 21: 2, 22: 2 });
  });
  it('a meal at night stays in the same shift', () => {
    expect(days('21 22:00', '22 02:00', '22 03:00', '22 06:00')).toEqual({ 21: 4 });
    expect(days('21 22:00', '21 23:50', '22 00:30', '22 06:00')).toEqual({ 21: 4 });
  });
  it('a forgotten tap out stays forgotten', () => {
    expect(days('21 08:00', '22 08:00', '22 17:00')).toEqual({ 21: 1, 22: 2 });
    expect(days('21 13:00', '22 08:00')).toEqual({ 21: 1, 22: 1 });
  });
  it('knows who is still in', () => {
    const state = (...t: string[]) => shiftDays(taps(...t)).state;
    expect(stillIn(state('21 22:00'), at('22 03:00'))).toBe(true);
    expect(stillIn(state('21 22:00', '22 06:00'), at('22 07:00'))).toBe(false);
    expect(stillIn(state('21 08:00'), at('22 08:00'))).toBe(false);
    expect(stillIn(state(), at('22 08:00'))).toBe(false);
  });
  it('without shifts, someone is in until midnight', () => {
    expect([maybeStillIn(at('21 08:00'), at('21 23:59'), false), maybeStillIn(at('21 22:00'), at('22 00:00'), false)]).toEqual([true, false]);
    expect([maybeStillIn(at('21 22:00'), at('22 11:00'), true), maybeStillIn(at('21 22:00'), at('22 11:01'), true)]).toEqual([true, false]);
  });
  it('is for staff and time-clock places, not for homes or members', () => {
    expect([worksShifts('gym', true), worksShifts('office', false)]).toEqual([true, true]);
    expect([worksShifts('gym', false), worksShifts('home', false), worksShifts(null, false)]).toEqual([false, false, false]);
  });
});

describe('hours with shifts', () => {
  const input = (memberId: string, ...times: string[]) => times.map((t) => ({ memberId, branchId: 'b', at: at(t) }));
  it('counts the whole night on one day, activities too; others keep plain days', () => {
    const act = (t: string, action: 'START' | 'END') => ({ memberId: 'guard', at: at(t), activityId: 'a', activityName: 'Round', action });
    const rows = buildHoursDays(
      [...input('guard', '21 22:00', '22 06:00'), ...input('mom', '21 22:00', '22 06:00')],
      [act('22 01:00', 'START'), act('22 01:30', 'END')],
      (id) => id === 'guard',
    );
    expect(rows.map((r) => [r.memberId, r.date.slice(8), r.totalSeconds / 3600, r.missingTapOut])).toEqual([
      ['mom', '22', 0, true],
      ['guard', '21', 8, false],
      ['mom', '21', 0, true],
    ]);
    expect(rows[1].activities).toEqual([{ activityId: 'a', name: 'Round', seconds: 1800 }]);
  });
});
