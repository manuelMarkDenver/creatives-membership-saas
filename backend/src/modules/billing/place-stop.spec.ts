import { isPlaceStopped, placeBilling, stopsOn } from './place-stop';
import { newBillingRecord } from './billing-records';
import { toDbDate } from './billing-rules';

/** Paid through 30 April: 1 May is the first unpaid day, 7 May the last working one. */
const record = (over: object = {}) => ({
  ...newBillingRecord('office', { now: new Date('2027-03-01T04:00:00Z') }),
  tenantId: 't1',
  cycle: 'MONTHLY',
  complimentary: false,
  carryBlocks: null,
  blocks: 2,
  periodStart: toDbDate('2027-04-01'),
  periodEnd: toDbDate('2027-05-01'),
  trialEndsOn: null,
  ...over,
});

const db = (billing: object | null, people = 3) =>
  ({
    tenantBilling: { findUnique: jest.fn().mockResolvedValue(billing) },
    tenant: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ placeType: 'office', featureOverrides: null }),
    },
    user: { count: jest.fn().mockResolvedValue(people) },
  }) as any;

const stoppedAt = (at: string, over?: object) =>
  isPlaceStopped(db(record(over)), 't1', new Date(at));

describe('a place that does not pay', () => {
  it('works to the last second of grace, Manila time, and stops the second after', async () => {
    expect(stopsOn('2027-05-01')).toBe('2027-05-08');
    expect(await stoppedAt('2027-05-07T23:59:59.999+08:00')).toBe(false);
    expect(await stoppedAt('2027-05-08T00:00:00.000+08:00')).toBe(true);
    // Already the 8th in Manila while it is still the 7th in UTC.
    expect(await stoppedAt('2027-05-07T16:00:00.000Z')).toBe(true);
  });

  it('is not stopped before its period ends', async () => {
    expect(await stoppedAt('2027-04-30T23:59:59+08:00')).toBe(false);
    expect(await stoppedAt('2027-05-01T00:00:00+08:00')).toBe(false);
  });

  it('a trial ends the same way', async () => {
    const trial = { trialEndsOn: toDbDate('2027-05-01') };
    expect(await stoppedAt('2027-05-07T23:59:59+08:00', trial)).toBe(false);
    expect(await stoppedAt('2027-05-08T00:00:00+08:00', trial)).toBe(true);
  });

  it('free places never stop, nor does one with no record yet', async () => {
    expect(await stoppedAt('2030-01-01T00:00:00Z', { complimentary: true })).toBe(false);
    expect(await isPlaceStopped(db(null), 't1')).toBe(false);
  });
});

describe('placeBilling, for tablets', () => {
  it('sends Manila midnights, and the limit and count of now', async () => {
    const now = new Date('2027-04-20T04:00:00Z');
    expect(await placeBilling(db(record()), 't1', now)).toEqual({
      periodEndsAt: Date.parse('2027-05-01T00:00:00+08:00'),
      stopsAt: Date.parse('2027-05-08T00:00:00+08:00'),
      peopleLimit: 20,
      peopleCount: 3,
    });
  });

  it('stopsAt is the same moment the server stops', async () => {
    const { stopsAt } = (await placeBilling(db(record()), 't1'))!;
    const stopped = (ms: number) => isPlaceStopped(db(record()), 't1', new Date(ms));
    expect([await stopped(stopsAt - 1), await stopped(stopsAt)]).toEqual([false, true]);
  });

  it('uses the blocks in use now when the next period was paid early', async () => {
    const early = record({ carryBlocks: 4 });
    const limitOn = async (at: string) =>
      (await placeBilling(db(early), 't1', new Date(at)))!.peopleLimit;
    expect(await limitOn('2027-03-31T23:59:59+08:00')).toBe(40);
    expect(await limitOn('2027-04-01T00:00:00+08:00')).toBe(20);
  });

  it('is null for a free place', async () => {
    expect(await placeBilling(db(record({ complimentary: true })), 't1')).toBeNull();
  });
});
