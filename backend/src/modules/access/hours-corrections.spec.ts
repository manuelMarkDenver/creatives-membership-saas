import {
  applyCorrections,
  CorrectionRecord,
  OriginalEvent,
  parseRef,
} from './hours-corrections';

const manila = (local: string) => new Date(`${local}:00+08:00`);
const tap = (id: string, local: string): OriginalEvent => ({
  id,
  kind: 'TAP',
  memberId: 'ana',
  branchId: 'b1',
  at: manila(local),
});
let made = 0;
const corr = (c: Partial<CorrectionRecord>): CorrectionRecord => ({
  id: `c${++made}`,
  action: 'CHANGE',
  kind: 'TAP',
  memberId: 'ana',
  branchId: 'b1',
  targetEventId: null,
  targetCorrectionId: null,
  activityId: null,
  newAt: null,
  createdAt: new Date(Date.parse('2026-12-21T00:00:00Z') + made * 1000),
  ...c,
});
const times = (events: { at: Date }[]) =>
  events.map((e) => e.at.toISOString()).sort();

describe('applyCorrections', () => {
  it('without corrections returns the originals unedited', () => {
    const { effective, cancelled } = applyCorrections(
      [tap('t1', '2026-12-20T09:00')],
      [],
    );
    expect(effective).toEqual([
      expect.objectContaining({
        ref: 'e:t1',
        edited: false,
        originalAt: manila('2026-12-20T09:00'),
      }),
    ]);
    expect(cancelled).toEqual([]);
  });

  it('ADD adds an event that is marked edited, with no original time', () => {
    const add = corr({ action: 'ADD', newAt: manila('2026-12-20T17:00') });
    const { effective } = applyCorrections(
      [tap('t1', '2026-12-20T09:00')],
      [add],
    );
    expect(times(effective)).toEqual(
      times([
        { at: manila('2026-12-20T09:00') },
        { at: manila('2026-12-20T17:00') },
      ]),
    );
    expect(effective.find((e) => e.ref === `c:${add.id}`)).toMatchObject({
      edited: true,
      originalAt: null,
    });
  });

  it('CHANGE moves an original and keeps its real time; the latest change wins', () => {
    const first = corr({
      targetEventId: 't1',
      newAt: manila('2026-12-20T08:00'),
    });
    const second = corr({
      targetEventId: 't1',
      newAt: manila('2026-12-20T08:30'),
    });
    // Order in does not matter: createdAt decides.
    const { effective } = applyCorrections(
      [tap('t1', '2026-12-20T09:00')],
      [second, first],
    );
    expect(effective[0]).toMatchObject({
      at: manila('2026-12-20T08:30'),
      edited: true,
      originalAt: manila('2026-12-20T09:00'),
    });
  });

  it('a CHANGE back to the original time is no longer edited', () => {
    const { effective } = applyCorrections(
      [tap('t1', '2026-12-20T09:00')],
      [
        corr({ targetEventId: 't1', newAt: manila('2026-12-20T08:00') }),
        corr({ targetEventId: 't1', newAt: manila('2026-12-20T09:00') }),
      ],
    );
    expect(effective[0].edited).toBe(false);
  });

  it('CANCEL drops it; a later CHANGE brings it back', () => {
    const cancel = corr({ action: 'CANCEL', targetEventId: 't1' });
    let out = applyCorrections([tap('t1', '2026-12-20T09:00')], [cancel]);
    expect(out.effective).toEqual([]);
    expect(out.cancelled).toEqual([
      expect.objectContaining({ ref: 'e:t1', at: manila('2026-12-20T09:00') }),
    ]);

    const restore = corr({
      targetEventId: 't1',
      newAt: manila('2026-12-20T09:05'),
    });
    out = applyCorrections([tap('t1', '2026-12-20T09:00')], [cancel, restore]);
    expect(out.cancelled).toEqual([]);
    expect(out.effective[0].at).toEqual(manila('2026-12-20T09:05'));
  });

  it('a wrong ADD is undone by cancelling it, and can be changed', () => {
    const add = corr({ action: 'ADD', newAt: manila('2026-12-20T17:00') });
    const change = corr({
      targetCorrectionId: add.id,
      newAt: manila('2026-12-20T18:00'),
    });
    expect(applyCorrections([], [add, change]).effective[0].at).toEqual(
      manila('2026-12-20T18:00'),
    );
    const cancel = corr({ action: 'CANCEL', targetCorrectionId: add.id });
    const out = applyCorrections([], [add, change, cancel]);
    expect(out.effective).toEqual([]);
    expect(out.cancelled[0]).toMatchObject({
      ref: `c:${add.id}`,
      at: manila('2026-12-20T18:00'),
    });
  });

  it('ignores a correction whose target is not loaded', () => {
    const { effective } = applyCorrections(
      [tap('t1', '2026-12-20T09:00')],
      [corr({ action: 'CANCEL', targetEventId: 'elsewhere' })],
    );
    expect(effective).toHaveLength(1);
  });

  it('parses refs', () => {
    expect(parseRef('e:abc')).toEqual({ eventId: 'abc' });
    expect(parseRef('c:abc')).toEqual({ correctionId: 'abc' });
    expect(parseRef('x:abc')).toBeNull();
    expect(parseRef('e:')).toBeNull();
  });
});
