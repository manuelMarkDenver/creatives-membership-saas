import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { HoursCorrectionsService } from './hours-corrections.service';
import { fakeHoursPrisma } from './hours-corrections.fake';

const manila = (local: string) => new Date(`${local}:00+08:00`);
const iso = (local: string) => manila(local).toISOString();

const owner = { id: 'owner', role: Role.OWNER, tenantId: 't1' };
const manager = { id: 'mgr', role: Role.MANAGER, tenantId: 't1' };

function setup() {
  const fake = fakeHoursPrisma({
    branches: [
      { id: 'b1', name: 'Main', tenantId: 't1', managers: ['mgr'] },
      { id: 'b2', name: 'Annex', tenantId: 't1' },
      { id: 'x1', name: 'Other place', tenantId: 't2' },
    ],
    members: { ana: 't1', ben: 't1', zed: 't2' },
    events: [
      {
        id: 'in1',
        gymId: 'b1',
        tenantId: 't1',
        type: 'ACCESS_ALLOW',
        memberId: 'ana',
        createdAt: manila('2026-12-20T09:00'),
      },
      {
        id: 'b2in',
        gymId: 'b2',
        tenantId: 't1',
        type: 'ACCESS_ALLOW',
        memberId: 'ana',
        createdAt: manila('2026-12-20T09:30'),
      },
      {
        id: 'deny',
        gymId: 'b1',
        tenantId: 't1',
        type: 'ACCESS_DENY',
        memberId: 'ana',
        createdAt: manila('2026-12-20T09:01'),
      },
      {
        id: 'act1',
        gymId: 'b1',
        tenantId: 't1',
        type: 'ACTIVITY_START',
        memberId: 'ana',
        createdAt: manila('2026-12-20T10:00'),
        meta: { activityId: 'lunch' },
      },
      {
        id: 'other',
        gymId: 'x1',
        tenantId: 't2',
        type: 'ACCESS_ALLOW',
        memberId: 'zed',
        createdAt: manila('2026-12-20T09:00'),
      },
    ],
    activities: [
      { id: 'lunch', tenantId: 't1', code: 'lunch', name: 'Lunch' },
      { id: 'foreign', tenantId: 't2', code: 'f', name: 'Foreign' },
    ],
  });
  return { ...fake, svc: new HoursCorrectionsService(fake.prisma) };
}

const body = (items: any[], extra: Record<string, unknown> = {}) => ({
  memberId: 'ana',
  date: '2026-12-20',
  reason: 'Forgot to tap out',
  items,
  ...extra,
});

describe('HoursCorrectionsService', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: manila('2026-12-21T12:00'),
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
    });
  });
  afterEach(() => jest.useRealTimers());

  it('adds a missing tap out, recording who, when, why; the original is untouched', async () => {
    const { svc, corrections, prisma } = setup();
    const [c] = await svc.create(
      owner,
      body([
        {
          action: 'ADD',
          kind: 'TAP',
          branchId: 'b1',
          at: iso('2026-12-20T17:00'),
        },
      ]),
    );
    expect(c).toMatchObject({
      action: 'ADD',
      kind: 'TAP',
      ref: `c:${c.id}`,
      oldAt: null,
      newAt: iso('2026-12-20T17:00'),
    });
    expect(corrections[0]).toMatchObject({
      tenantId: 't1',
      branchId: 'b1',
      memberId: 'ana',
      date: '2026-12-20',
      createdById: 'owner',
      reason: 'Forgot to tap out',
      targetEventId: null,
    });
    expect(prisma.event.update).toBeUndefined(); // the fake has no way to change an event at all
  });

  it('rejects a time on another day, in the future, or invalid, with a clear 400', async () => {
    const { svc, corrections } = setup();
    const add = (at: string) =>
      svc.create(
        owner,
        body([{ action: 'ADD', kind: 'TAP', branchId: 'b1', at }]),
      );
    await expect(add(iso('2026-12-21T01:00'))).rejects.toThrow(
      /must be on 2026-12-20/,
    );
    // 23:30 on the 20th in UTC is already the 21st in Manila.
    await expect(add('2026-12-20T23:30:00Z')).rejects.toThrow(
      /must be on 2026-12-20/,
    );
    await expect(
      svc.create(
        owner,
        body(
          [
            {
              action: 'ADD',
              kind: 'TAP',
              branchId: 'b1',
              at: iso('2026-12-21T13:00'),
            },
          ],
          { date: '2026-12-21' },
        ),
      ),
    ).rejects.toThrow(/future/);
    await expect(add('not a time')).rejects.toBeInstanceOf(BadRequestException);
    expect(corrections).toHaveLength(0);
  });

  it('requires a reason', async () => {
    const { svc } = setup();
    await expect(
      svc.create(
        owner,
        body([{ action: 'CANCEL', target: 'e:in1' }], { reason: '   ' }),
      ),
    ).rejects.toThrow('A reason is required');
  });

  it('changes a tap: oldAt is its current time, so a second change records the first one', async () => {
    const { svc } = setup();
    const [a] = await svc.create(
      owner,
      body([
        { action: 'CHANGE', target: 'e:in1', at: iso('2026-12-20T08:30') },
      ]),
    );
    expect(a).toMatchObject({
      kind: 'TAP',
      ref: 'e:in1',
      oldAt: iso('2026-12-20T09:00'),
      newAt: iso('2026-12-20T08:30'),
    });
    jest.advanceTimersByTime(1000);
    const [b] = await svc.create(
      owner,
      body([
        { action: 'CHANGE', target: 'e:in1', at: iso('2026-12-20T08:45') },
      ]),
    );
    expect(b.oldAt).toBe(iso('2026-12-20T08:30'));
    await expect(
      svc.create(
        owner,
        body([
          { action: 'CHANGE', target: 'e:in1', at: iso('2026-12-20T08:45') },
        ]),
      ),
    ).rejects.toThrow(/same as the current/);
  });

  it('cancels once; a change after a cancel brings it back (oldAt null)', async () => {
    const { svc } = setup();
    await svc.create(owner, body([{ action: 'CANCEL', target: 'e:in1' }]));
    jest.advanceTimersByTime(1000);
    await expect(
      svc.create(owner, body([{ action: 'CANCEL', target: 'e:in1' }])),
    ).rejects.toThrow(/already cancelled/);
    const [back] = await svc.create(
      owner,
      body([
        { action: 'CHANGE', target: 'e:in1', at: iso('2026-12-20T09:00') },
      ]),
    );
    expect(back).toMatchObject({ oldAt: null, newAt: iso('2026-12-20T09:00') });
  });

  it('undoes a wrong ADD by cancelling it (target c:<id>); a CHANGE / CANCEL itself is not a target', async () => {
    const { svc } = setup();
    const [add] = await svc.create(
      owner,
      body([
        {
          action: 'ADD',
          kind: 'TAP',
          branchId: 'b1',
          at: iso('2026-12-20T17:00'),
        },
      ]),
    );
    jest.advanceTimersByTime(1000);
    const [cancel] = await svc.create(
      owner,
      body([{ action: 'CANCEL', target: add.ref }]),
    );
    expect(cancel).toMatchObject({
      action: 'CANCEL',
      kind: 'TAP',
      ref: add.ref,
      oldAt: iso('2026-12-20T17:00'),
    });
    await expect(
      svc.create(owner, body([{ action: 'CANCEL', target: `c:${cancel.id}` }])),
    ).rejects.toThrow(/Only an added event/);
  });

  it('activity events: change / cancel a start; ADD needs an activity of this place', async () => {
    const { svc, corrections } = setup();
    const [c] = await svc.create(
      owner,
      body([
        { action: 'CHANGE', target: 'e:act1', at: iso('2026-12-20T10:15') },
      ]),
    );
    expect(c.kind).toBe('ACTIVITY_START');
    expect(corrections[0].activityId).toBe('lunch');
    const [end] = await svc.create(
      owner,
      body([
        {
          action: 'ADD',
          kind: 'ACTIVITY_END',
          activityId: 'lunch',
          branchId: 'b1',
          at: iso('2026-12-20T11:00'),
        },
      ]),
    );
    expect(end).toMatchObject({ kind: 'ACTIVITY_END', oldAt: null });
    await expect(
      svc.create(
        owner,
        body([
          {
            action: 'ADD',
            kind: 'ACTIVITY_END',
            activityId: 'foreign',
            branchId: 'b1',
            at: iso('2026-12-20T11:00'),
          },
        ]),
      ),
    ).rejects.toThrow('Activity is not in this place');
    await expect(
      svc.create(
        owner,
        body([
          {
            action: 'ADD',
            kind: 'ACTIVITY_END',
            branchId: 'b1',
            at: iso('2026-12-20T11:00'),
          },
        ]),
      ),
    ).rejects.toThrow('An activity is required');
  });

  it('saves several items together (e.g. cancel an activity start and its end)', async () => {
    const { svc, corrections } = setup();
    const out = await svc.create(
      owner,
      body([
        {
          action: 'ADD',
          kind: 'ACTIVITY_START',
          activityId: 'lunch',
          branchId: 'b1',
          at: iso('2026-12-20T12:00'),
        },
        {
          action: 'ADD',
          kind: 'ACTIVITY_END',
          activityId: 'lunch',
          branchId: 'b1',
          at: iso('2026-12-20T12:45'),
        },
      ]),
    );
    expect(out).toHaveLength(2);
    expect(corrections[1].createdAt.getTime()).toBeGreaterThan(
      corrections[0].createdAt.getTime(),
    );
    await expect(
      svc.create(
        owner,
        body([
          { action: 'CANCEL', target: 'e:in1' },
          { action: 'CANCEL', target: 'e:in1' },
        ]),
      ),
    ).rejects.toThrow(/once per save/);
  });

  describe('isolation', () => {
    it('an event of another tenant is not found', async () => {
      const { svc } = setup();
      await expect(
        svc.create(owner, body([{ action: 'CANCEL', target: 'e:other' }])),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('a person of another tenant is not found', async () => {
      const { svc } = setup();
      await expect(
        svc.create(
          owner,
          body(
            [
              {
                action: 'ADD',
                kind: 'TAP',
                branchId: 'b1',
                at: iso('2026-12-20T17:00'),
              },
            ],
            { memberId: 'zed' },
          ),
        ),
      ).rejects.toThrow('Person not found');
    });

    it('the event must be this person’s, on this day, and a tap or activity event', async () => {
      const { svc } = setup();
      await expect(
        svc.create(
          owner,
          body([{ action: 'CANCEL', target: 'e:in1' }], { memberId: 'ben' }),
        ),
      ).rejects.toThrow(/someone else/);
      await expect(
        svc.create(
          owner,
          body([{ action: 'CANCEL', target: 'e:in1' }], { date: '2026-12-19' }),
        ),
      ).rejects.toThrow(/not on 2026-12-19/);
      await expect(
        svc.create(owner, body([{ action: 'CANCEL', target: 'e:deny' }])),
      ).rejects.toThrow(/Only taps and activity/);
    });

    it('a manager only corrects in their own branches', async () => {
      const { svc } = setup();
      await expect(
        svc.create(manager, body([{ action: 'CANCEL', target: 'e:b2in' }])),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        svc.create(
          manager,
          body([
            {
              action: 'ADD',
              kind: 'TAP',
              branchId: 'b2',
              at: iso('2026-12-20T17:00'),
            },
          ]),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        svc.create(manager, body([{ action: 'CANCEL', target: 'e:in1' }])),
      ).resolves.toHaveLength(1);
    });

    it('a user without a tenant is refused', async () => {
      const { svc } = setup();
      await expect(
        svc.create(
          { ...owner, tenantId: null },
          body([{ action: 'CANCEL', target: 'e:in1' }]),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
