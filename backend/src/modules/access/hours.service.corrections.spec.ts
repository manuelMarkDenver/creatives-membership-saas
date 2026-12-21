import { Role } from '@prisma/client';
import { HoursService } from './hours.service';
import { HoursCorrectionsService } from './hours-corrections.service';
import { fakeHoursPrisma, FakeEvent } from './hours-corrections.fake';

const manila = (local: string) => new Date(`${local}:00+08:00`);
const iso = (local: string) => manila(local).toISOString();
const H = 3600;

const owner = { id: 'owner', role: Role.OWNER, tenantId: 't1' };
const query = { from: '2026-12-20', to: '2026-12-20' };

let n = 0;
const ev = (
  type: string,
  local: string,
  meta?: Record<string, unknown>,
): FakeEvent => ({
  id: `ev${++n}`,
  gymId: 'b1',
  tenantId: 't1',
  type,
  memberId: 'ana',
  createdAt: manila(local),
  meta,
});

function setup(events: FakeEvent[]) {
  const fake = fakeHoursPrisma({
    branches: [{ id: 'b1', name: 'Main', tenantId: 't1' }],
    members: { ana: 't1' },
    users: {
      ana: { firstName: 'Test', lastName: 'Person' },
      owner: { firstName: 'The', lastName: 'Owner' },
    },
    events,
    activities: [{ id: 'lunch', tenantId: 't1', code: 'lunch', name: 'Lunch' }],
  });
  const hours = new HoursService(fake.prisma);
  const corrections = new HoursCorrectionsService(fake.prisma);
  const correct = (items: any[], reason = 'Fix') => {
    jest.advanceTimersByTime(1000);
    return corrections.create(owner, {
      memberId: 'ana',
      date: '2026-12-20',
      reason,
      items,
    });
  };
  const row = async () => (await hours.getHours(owner, query)).rows[0];
  return { ...fake, hours, correct, row };
}

describe('HoursService with corrections', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: manila('2026-12-21T12:00'),
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
    });
  });
  afterEach(() => jest.useRealTimers());

  it('a day without corrections is not edited and has refs on its taps', async () => {
    const tapIn = ev('ACCESS_ALLOW', '2026-12-20T09:00');
    const { row } = setup([tapIn]);
    const r = await row();
    expect(r).toMatchObject({
      edited: false,
      corrections: [],
      cancelled: [],
      missingTapOut: true,
    });
    expect(r.taps[0]).toEqual({
      at: iso('2026-12-20T09:00'),
      direction: 'IN',
      branchId: 'b1',
      ref: `e:${tapIn.id}`,
    });
  });

  it('adding the missing tap out closes the day, marks it edited, and lists who / when / why', async () => {
    const { correct, row, hours } = setup([
      ev('ACCESS_ALLOW', '2026-12-20T09:00'),
    ]);
    const [add] = await correct(
      [
        {
          action: 'ADD',
          kind: 'TAP',
          branchId: 'b1',
          at: iso('2026-12-20T17:00'),
        },
      ],
      'Forgot',
    );
    const r = await row();
    expect(r).toMatchObject({
      edited: true,
      missingTapOut: false,
      totalSeconds: 8 * H,
      lastOut: iso('2026-12-20T17:00'),
    });
    expect(r.taps[1]).toMatchObject({
      direction: 'OUT',
      ref: add.ref,
      edited: true,
      originalAt: null,
    });
    expect(r.corrections).toEqual([
      {
        id: add.id,
        action: 'ADD',
        kind: 'TAP',
        ref: add.ref,
        activityName: null,
        oldAt: null,
        newAt: iso('2026-12-20T17:00'),
        reason: 'Forgot',
        createdAt: add.createdAt,
        createdBy: { id: 'owner', name: 'The Owner' },
      },
    ]);
    expect((await hours.getHours(owner, query)).utcOffset).toBe('+08:00');
  });

  it('a changed tap counts at its new time and shows its real one', async () => {
    const tapIn = ev('ACCESS_ALLOW', '2026-12-20T09:00');
    const { correct, row } = setup([
      tapIn,
      ev('ACCESS_ALLOW', '2026-12-20T17:00'),
    ]);
    await correct([
      {
        action: 'CHANGE',
        target: `e:${tapIn.id}`,
        at: iso('2026-12-20T08:00'),
      },
    ]);
    const r = await row();
    expect(r.totalSeconds).toBe(9 * H);
    expect(r.firstIn).toBe(iso('2026-12-20T08:00'));
    expect(r.taps[0]).toMatchObject({
      edited: true,
      originalAt: iso('2026-12-20T09:00'),
    });
    expect(r.corrections[0]).toMatchObject({
      action: 'CHANGE',
      oldAt: iso('2026-12-20T09:00'),
      newAt: iso('2026-12-20T08:00'),
    });
  });

  it('a cancelled stray tap re-pairs the day and is listed as cancelled', async () => {
    const stray = ev('ACCESS_ALLOW', '2026-12-20T09:01');
    const { correct, row } = setup([
      ev('ACCESS_ALLOW', '2026-12-20T09:00'),
      stray,
      ev('ACCESS_ALLOW', '2026-12-20T17:00'),
    ]);
    expect((await row()).missingTapOut).toBe(true);
    await correct(
      [{ action: 'CANCEL', target: `e:${stray.id}` }],
      'Double tap',
    );
    const r = await row();
    expect(r).toMatchObject({
      missingTapOut: false,
      totalSeconds: 8 * H,
      tapCount: 2,
    });
    expect(r.cancelled).toEqual([
      {
        ref: `e:${stray.id}`,
        kind: 'TAP',
        at: iso('2026-12-20T09:01'),
        branchId: 'b1',
        activityName: null,
      },
    ]);
  });

  it('a day whose only tap is cancelled keeps its row and history', async () => {
    const only = ev('ACCESS_ALLOW', '2026-12-20T09:00');
    const { correct, row } = setup([only]);
    await correct([{ action: 'CANCEL', target: `e:${only.id}` }]);
    const r = await row();
    expect(r).toMatchObject({
      tapCount: 0,
      totalSeconds: 0,
      edited: true,
      name: 'Test Person',
    });
    expect(r.cancelled).toHaveLength(1);
  });

  it('activities: add a missing end, change a start, cancel a period', async () => {
    const start = ev('ACTIVITY_START', '2026-12-20T12:00', {
      activityId: 'lunch',
      activityName: 'Lunch',
    });
    const { correct, row } = setup([
      ev('ACCESS_ALLOW', '2026-12-20T09:00'),
      start,
      ev('ACCESS_ALLOW', '2026-12-20T17:00'),
    ]);
    // Without an end, lunch runs to the tap out.
    expect((await row()).activityPeriods[0]).toMatchObject({
      startRef: `e:${start.id}`,
      seconds: 5 * H,
    });

    const [end] = await correct([
      {
        action: 'ADD',
        kind: 'ACTIVITY_END',
        activityId: 'lunch',
        branchId: 'b1',
        at: iso('2026-12-20T13:00'),
      },
    ]);
    let r = await row();
    expect(r.activityPeriods[0]).toMatchObject({
      endRef: end.ref,
      seconds: H,
      edited: true,
    });
    expect(r.corrections[0].activityName).toBe('Lunch');

    await correct([
      {
        action: 'CHANGE',
        target: `e:${start.id}`,
        at: iso('2026-12-20T12:30'),
      },
    ]);
    r = await row();
    expect(r.activities).toEqual([
      { activityId: 'lunch', name: 'Lunch', seconds: H / 2 },
    ]);

    await correct([
      { action: 'CANCEL', target: `e:${start.id}` },
      { action: 'CANCEL', target: end.ref },
    ]);
    r = await row();
    expect(r.activityPeriods).toEqual([]);
    expect(r.totalSeconds).toBe(8 * H);
    expect(r.cancelled.map((c) => c.kind).sort()).toEqual([
      'ACTIVITY_END',
      'ACTIVITY_START',
    ]);
    expect(r.corrections).toHaveLength(4);
  });
});
