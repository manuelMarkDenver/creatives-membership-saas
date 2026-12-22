import { EVENT_TYPES, eventPayload, noticeFor } from './event-payload';

const invoice = {
  id: 'inv-1',
  number: 3,
  type: 'RENEWAL' as const,
  amount: 1497,
  currency: 'PHP',
  cycle: 'MONTHLY' as const,
  previousBlocks: 3,
  blocks: 3,
  branches: 1,
  periodStart: new Date('2026-12-30'),
  periodEnd: new Date('2027-01-30'),
  paidAt: new Date('2026-12-22T17:00:00Z'), // the 23rd in Manila
  paymentMethod: 'GCash',
  payToken: 'abc',
};
const payload = (type: any, over: any = {}) =>
  eventPayload({
    id: 'e1',
    type,
    occurredAt: new Date('2026-12-23T00:00:00Z'),
    place: { id: 't1', name: 'Sample Gym' },
    owner: { email: 'owner@example.com', firstName: 'Sam', lastName: 'Sample' },
    facts: {
      periodEnd: '2026-12-30',
      daysLeft: 7,
      onTrial: false,
      howToPay: 'GCash: Sample\r\n\n Bank: Sample ',
      invoice,
      ...over,
    },
  });

describe('billing event payload', () => {
  beforeAll(() => {
    process.env.FRONTEND_URL = 'https://app.example.com/';
  });

  it('has exactly the agreed names, always text, on every type', () => {
    for (const type of EVENT_TYPES) {
      for (const over of [{}, { invoice: null, howToPay: '' }]) {
        const event = payload(type, over);
        expect(Object.keys(event.contact)).toEqual([
          'email',
          'firstName',
          'lastName',
          'ownerName',
          'placeName',
          'tenantId',
        ]);
        expect(Object.keys(event.data)).toEqual([
          'invoiceNumber',
          'amountText',
          'whatForText',
          'payUrl',
          'qrImageUrl',
          'billingUrl',
          'howToPayText',
          'paidOnText',
          'paidWithText',
          'lastDayText',
          'renewByText',
          'stopsOnText',
          'daysLeftText',
        ]);
        for (const value of Object.values(event.data)) {
          expect(typeof value).toBe('string');
        }
        expect(event.data.payUrl).not.toBe('');
        expect(JSON.stringify(event)).not.toContain('null');
      }
    }
  });

  it('is ready to print', () => {
    expect(payload('tap1k.period.ending').data).toEqual({
      invoiceNumber: '3',
      amountText: '₱1,497',
      whatForText: 'One month, 3 blocks',
      payUrl: 'https://app.example.com/pay/abc',
      qrImageUrl: 'https://app.example.com/pay/abc/qr.png',
      billingUrl: 'https://app.example.com/billing',
      howToPayText: 'GCash: Sample, Bank: Sample',
      paidOnText: '',
      paidWithText: '',
      lastDayText: 'December 29, 2026',
      renewByText: 'January 5, 2027',
      stopsOnText: 'January 6, 2027',
      daysLeftText: '7 days',
    });
    expect(payload('tap1k.invoice.paid').data).toMatchObject({
      paidOnText: 'December 23, 2026',
      paidWithText: 'GCash',
      howToPayText: '',
      qrImageUrl: '',
    });
    expect(
      payload('tap1k.period.ending', { invoice: null, daysLeft: 1 }).data,
    ).toMatchObject({
      payUrl: 'https://app.example.com/billing',
      qrImageUrl: '',
      daysLeftText: '1 day',
    });
  });

  it('one notice at most, by the days left', () => {
    const stages = [9, 8, 7, 2, 1, 0, -5, -6, -7, -30].map(
      (d) => noticeFor(d)?.stage ?? null,
    );
    expect(stages).toEqual([
      null,
      null,
      '7-days',
      '7-days',
      '1-day',
      'ended',
      'ended',
      'stopping',
      null,
      null,
    ]);
  });
});
