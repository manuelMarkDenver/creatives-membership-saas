import { AccessService } from './access.service';

/** /access/check on a MONTHLY card whose pass ran out: denied at a gym, let in where nobody expires. */
function setup(placeType: string, featureOverrides: unknown = null) {
  const logEvent = jest.fn().mockResolvedValue(undefined);
  const prisma: any = {
    terminal: {
      findUnique: jest
        .fn()
        .mockResolvedValue({
          id: 'term',
          gymId: 'g1',
          gym: { tenantId: 't1' },
        }),
    },
    pendingMemberAssignment: { findUnique: jest.fn().mockResolvedValue(null) },
    card: {
      findUnique: jest.fn().mockResolvedValue({
        uid: '123456',
        type: 'MONTHLY',
        gymId: 'g1',
        active: true,
        memberId: 'm1',
        member: { firstName: 'Ana', lastName: 'Cruz' },
        gym: { tenantId: 't1' },
      }),
    },
    gymMemberProfile: {
      findUnique: jest.fn().mockResolvedValue({ deletedAt: null, status: 'ACTIVE' }),
    },
    gymMemberSubscription: {
      findFirst: jest.fn().mockResolvedValue({
        status: 'ACTIVE',
        endDate: new Date(Date.now() - 24 * 3600 * 1000),
      }),
    },
    tenantBilling: { findUnique: jest.fn().mockResolvedValue(null) },
    tenant: {
      findUnique: jest.fn().mockResolvedValue({ placeType, featureOverrides }),
    },
  };
  const service = new AccessService(
    prisma,
    {} as any,
    { logEvent } as any,
    {} as any,
    {
      isDuplicateAndRecordTap: jest
        .fn()
        .mockResolvedValue({ isDuplicate: false }),
    } as any,
    {} as any,
  );
  return { service, logEvent };
}

describe('AccessService.checkAccess and place types', () => {
  it('a gym denies an expired pass', async () => {
    const { service, logEvent } = setup('gym');
    const res = await service.checkAccess('term', '123456');
    expect(res.result).toBe('DENY_EXPIRED');
    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ACCESS_DENY_EXPIRED' }),
    );
  });

  it('a home (no money) ignores expiry and lets them in', async () => {
    const { service, logEvent } = setup('home');
    const res = await service.checkAccess('term', '123456');
    expect(res.result).toBe('ALLOW');
    expect((res as any).expiresAt).toBeUndefined();
    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ACCESS_ALLOW' }),
    );
  });

  it('a home stays expiry-free even if an override tries to switch expiry on', async () => {
    const { service } = setup('home', { expiry: true });
    expect((await service.checkAccess('term', '123456')).result).toBe('ALLOW');
  });

  it('a gym with expiry switched off lets them in', async () => {
    const { service } = setup('gym', { expiry: false });
    expect((await service.checkAccess('term', '123456')).result).toBe('ALLOW');
  });
});
