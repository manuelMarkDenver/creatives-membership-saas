/**
 * Web renewal (POST /gym/members/:id/renew-membership): extends from the current expiry (or today when
 * lapsed), creates a new subscription period and records the payment; dashboard revenue counts it.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';

const DAY = 24 * 60 * 60 * 1000;
const utcDay = (offset: number) => {
  const d = new Date(Date.now() + offset * DAY + 8 * 60 * 60 * 1000); // the Manila calendar date
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

describe('Web renewal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let planId: string;
  const ownerEmail = `owner-${randomUUID()}@example.test`;
  const asOwner = () => ({ 'x-bypass-auth': 'true', 'x-bypass-user': ownerEmail });

  async function member(endOffset: number) {
    const user = await prisma.user.create({ data: { firstName: 'Mem', lastName: 'Ber', role: 'CLIENT', tenantId } });
    await prisma.gymMemberProfile.create({
      data: { userId: user.id, tenantId, role: 'GYM_MEMBER', status: endOffset > 0 ? 'ACTIVE' : 'EXPIRED', primaryBranchId: branchId },
    });
    await prisma.gymMemberSubscription.create({
      data: {
        tenantId, branchId, memberId: user.id, gymMembershipPlanId: planId,
        status: endOffset > 0 ? 'ACTIVE' : 'EXPIRED', startDate: utcDay(endOffset - 30), endDate: utcDay(endOffset), price: 1200,
      },
    });
    return user.id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    tenantId = (await prisma.tenant.create({ data: { name: 'Renew Gym', slug: `renew-${randomUUID()}`, category: 'GYM' } })).id;
    branchId = (await prisma.branch.create({ data: { tenantId, name: 'Main', isMainBranch: true } })).id;
    const owner = await prisma.user.create({ data: { firstName: 'O', lastName: 'W', email: ownerEmail, role: 'OWNER', tenantId } });
    await prisma.gymUserBranch.create({ data: { userId: owner.id, branchId, tenantId, accessLevel: 'FULL_ACCESS', isPrimary: true } });
    planId = (await prisma.gymMembershipPlan.create({ data: { tenantId, name: 'Monthly', price: 1200, duration: 30, type: 'MONTHLY' } })).id;
  });

  afterAll(async () => {
    await app?.close();
  });

  const renew = (id: string, body: any) =>
    request(app.getHttpServer()).post(`/api/v1/gym/members/${id}/renew-membership`).set(asOwner()).set('x-tenant-id', tenantId).send(body);

  it('extends an active member from their current expiry and records the payment', async () => {
    const id = await member(5); // 5 days left
    const res = await renew(id, { days: 30, amount: 1500 }).expect(201);
    expect(new Date(res.body.newEndDate).getTime()).toBe(utcDay(35).getTime()); // 5 + 30, not today + 30

    const subs = await prisma.gymMemberSubscription.findMany({ where: { memberId: id }, orderBy: { endDate: 'asc' } });
    expect(subs).toHaveLength(2); // the old period is kept, a new one is added
    expect(subs[1]).toMatchObject({ status: 'ACTIVE' });
    expect(Number(subs[1].price)).toBe(1500);
    const tx = await prisma.customerTransaction.findFirstOrThrow({ where: { gymMemberSubscriptionId: subs[1].id } });
    expect(tx.status).toBe('COMPLETED');
    expect(Number(tx.amount)).toBe(1500);
  });

  it('renews a lapsed member from today and reactivates them; amount defaults to the plan price', async () => {
    const id = await member(-10);
    const res = await renew(id, { days: 30 }).expect(201);
    expect(new Date(res.body.newEndDate).getTime()).toBe(utcDay(30).getTime());
    expect(res.body.amount).toBe(1200);
    expect((await prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId: id } })).status).toBe('ACTIVE');
  });

  it('rejects bad input', async () => {
    const id = await member(3);
    await renew(id, { days: 0 }).expect(400);
    await renew(id, { days: 30, amount: -5 }).expect(400);
  });

  it('counts renewals in this month\'s revenue', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/gym/analytics/revenue-metrics')
      .query({ period: 'this_month' })
      .set(asOwner())
      .set('x-tenant-id', tenantId);
    expect(res.status).toBe(200);
    const total = res.body.totalRevenue ?? res.body.data?.totalRevenue;
    expect(total).toBeGreaterThanOrEqual(1500 + 1200);
  });
});
