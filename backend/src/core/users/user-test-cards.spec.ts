import { UsersService } from './user.service';

const TENANT = '11111111-1111-4111-8111-111111111111';

it('says who has one of our test cards at this place, without sending the card itself', async () => {
  const person = (id: string, testCards: { uid: string }[]) => ({ id, role: 'CLIENT', gymMemberSubscriptions: [], testCards });
  const findMany = jest.fn(async (_: any) => [person('ana', [{ uid: '9900099001' }]), person('ben', [])]);
  const prisma = {
    tenant: { findUnique: async () => ({ id: TENANT, name: 'Place', placeType: 'gym' }) },
    user: { findMany },
  };
  const service: any = Object.create(UsersService.prototype);
  Object.assign(service, {
    prisma,
    logger: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
    withFreshPhoto: async (u: unknown) => u,
    fillMissingCodes: async () => undefined,
  });
  const list = JSON.parse(JSON.stringify(await service.getUsersByTenant(TENANT, {})));
  expect(list.map((u: any) => [u.id, u.hasTestCard ?? false, 'testCards' in u])).toEqual([
    ['ana', true, false],
    ['ben', false, false],
  ]);
  expect(findMany.mock.calls[0][0].include.testCards.where).toEqual({ tenantId: TENANT });
});
