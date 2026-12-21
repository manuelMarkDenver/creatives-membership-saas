/**
 * Offline-first sync API (/sync/pull, /sync/push, terminal ping, front-desk PIN).
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { PrismaModule } from '../src/core/prisma/prisma.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { AccessModule } from '../src/modules/access/access.module';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { TerminalPairingService } from '../src/modules/access/terminal-pairing.service';
import { SyncModule } from '../src/modules/sync/sync.module';
import { verifyKioskPin } from '../src/modules/sync/kiosk-pin';

describe('Sync API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let branchA: string;
  let branchB: string;
  let ownerId: string;
  let headers: Record<string, string>;
  const ownerEmail = `owner-${randomUUID()}@example.test`;
  const adminEmail = `admin-${randomUUID()}@example.test`;

  const ev = (type: string, entityId: string, payload: any, createdAt = Date.now()) => ({
    id: randomUUID(),
    type,
    entityId,
    createdAt,
    deviceCreatedAt: createdAt,
    payload,
  });
  const push = (events: any[]) => request(app.getHttpServer()).post('/api/v1/sync/push').set(headers).send({ events });
  const pull = (cursor?: string) =>
    request(app.getHttpServer())
      .get('/api/v1/sync/pull')
      .query(cursor ? { cursor } : {})
      .set(headers);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, AccessModule, SyncModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    const tenant = await prisma.tenant.create({
      data: { name: 'Sync Test Gym', slug: `sync-test-${randomUUID()}`, category: 'GYM' as any },
    });
    tenantId = tenant.id;
    branchA = (await prisma.branch.create({ data: { tenantId, name: 'Main', isMainBranch: true, dailyWalkInAmount: 150 } })).id;
    branchB = (await prisma.branch.create({ data: { tenantId, name: 'Second' } })).id;
    ownerId = (
      await prisma.user.create({
        data: { firstName: 'Olive', lastName: 'Owner', email: ownerEmail, role: 'OWNER', tenantId },
      })
    ).id;
    await prisma.user.create({ data: { firstName: 'Sam', lastName: 'Super', email: adminEmail, role: 'SUPER_ADMIN' } });
    await prisma.inventoryCard.createMany({
      data: [
        { uid: `A-${tenantId}-1`, allocatedGymId: branchA },
        { uid: `A-${tenantId}-2`, allocatedGymId: branchA },
        { uid: `B-${tenantId}-1`, allocatedGymId: branchB },
      ],
    });

    const terminal = await app.get(TerminalsService).createTerminal({ tenantId, branchId: branchA, name: 'Front desk' });
    headers = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    };
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rejects calls without terminal credentials', async () => {
    await request(app.getHttpServer()).get('/api/v1/sync/pull').expect(403);
  });

  it('ping returns tenantId and serverTime', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/access/terminals/ping').set(headers).expect(201);
    expect(res.body.tenantId).toBe(tenantId);
    expect(res.body.gymId).toBe(branchA);
    expect(Math.abs(res.body.serverTime - Date.now())).toBeLessThan(10_000);
  });

  it('owner sets a front-desk PIN in the agreed hash format', async () => {
    await request(app.getHttpServer())
      .put(`/api/v1/admin/staff/${ownerId}/kiosk-pin`)
      .set({ 'x-bypass-auth': 'true', 'x-bypass-user': ownerEmail })
      .send({ pin: '12a4' })
      .expect(400);
    await request(app.getHttpServer())
      .put(`/api/v1/admin/staff/${ownerId}/kiosk-pin`)
      .set({ 'x-bypass-auth': 'true', 'x-bypass-user': ownerEmail })
      .send({ pin: '2580' })
      .expect(200);
    const { kioskPinHash } = await prisma.user.findUniqueOrThrow({ where: { id: ownerId }, select: { kioskPinHash: true } });
    expect(kioskPinHash).toMatch(/^pbkdf2-sha256\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(verifyKioskPin('2580', kioskPinHash!)).toBe(true);
    expect(verifyKioskPin('0000', kioskPinHash!)).toBe(false);
  });

  let cursor: string;

  it('first pull is a full snapshot of the tenant', async () => {
    const res = await pull().expect(200);
    const { changes, policy, hasMore } = res.body;
    expect(hasMore).toBe(false);
    expect(policy).toEqual({ cooldownMs: 3000, maxOfflineMs: 72 * 3600 * 1000, crossBranchEnabled: false, ignoreExpiry: false });
    expect(changes.branches.map((b: any) => b.id).sort()).toEqual([branchA, branchB].sort());
    expect(changes.branches.find((b: any) => b.id === branchA).dailyWalkInAmountCents).toBe(15000);
    expect(changes.cards).toHaveLength(3);
    expect(changes.cards.every((c: any) => c.status === 'AVAILABLE' && c.memberId === null)).toBe(true);
    expect(changes.staff).toEqual([
      expect.objectContaining({ id: ownerId, role: 'OWNER', disabled: false, pinHash: expect.stringMatching(/^pbkdf2-sha256\$/) }),
    ]);
    cursor = res.body.nextCursor;
  });

  const memberId = randomUUID();
  const renewalId = randomUUID();

  it('applies an offline session: new member, renewal, card, taps, walk-in', async () => {
    const now = Date.now();
    const member = {
      id: memberId,
      tenantId,
      homeBranchId: branchA,
      name: 'Juan Dela Cruz',
      phone: '09171234567',
      accessScope: 'ALL',
      allowedBranchIds: [],
      disabled: false,
      createdAt: now,
      updatedAt: now,
    };
    const events = [
      ev('MEMBER_UPSERTED', memberId, member, now),
      ev('PAYMENT_RECORDED', renewalId, {
        id: renewalId, tenantId, memberId, branchId: branchA, deviceId: null, kind: 'RENEWAL',
        durationDays: 30, amountCents: 150000, paidAt: now, voidsPaymentId: null, createdBy: ownerId,
      }, now + 1),
      ev('CARD_ASSIGNED', `A-${tenantId}-1`, { cardUid: `A-${tenantId}-1`, memberId, branchId: branchA, staffId: ownerId }, now + 2),
      ev('TAP', 't1', {
        id: 't1', tenantId, branchId: branchA, deviceId: 'd', cardUid: `A-${tenantId}-1`, memberId,
        result: 'ALLOW', reason: 'OK', tappedAt: now + 3, deviceWallClockAt: now + 3,
      }, now + 3),
      ev('DAILY_ENTRY', 'walkin', { cardUid: 'DAILY-1', amountCents: 15000, branchId: branchA, tapEventId: 't2' }, now + 4),
    ];
    const res = await push(events).expect(200);
    expect(res.body.rejected).toEqual([]);
    expect(res.body.accepted).toEqual(events.map((e) => e.id));

    // Same batch again: idempotent, nothing applied twice.
    const again = await push(events).expect(200);
    expect(again.body.accepted).toEqual(events.map((e) => e.id));

    const profile = await prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId: memberId } });
    // The gym has no cross-branch add-on, so the device's 'ALL' is stored as home-branch only.
    expect(profile).toMatchObject({ tenantId, primaryBranchId: branchA, accessLevel: 'SINGLE_BRANCH', cardStatus: 'ACTIVE', totalVisits: 1 });
    const subs = await prisma.gymMemberSubscription.findMany({ where: { memberId } });
    expect(subs).toHaveLength(1);
    // The tablet renewal counts as money received, dated when it was paid.
    const payments = await prisma.customerTransaction.findMany({ where: { customerId: memberId } });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ status: 'COMPLETED', gymMemberSubscriptionId: subs[0].id });
    expect(Number(payments[0].amount)).toBe(1500);
    expect(subs[0].status).toBe('ACTIVE');
    expect(Math.round((subs[0].endDate.getTime() - subs[0].startDate.getTime()) / 86400000)).toBe(30);
    expect(await prisma.card.findUniqueOrThrow({ where: { uid: `A-${tenantId}-1` } })).toMatchObject({ memberId, active: true });
    expect(await prisma.inventoryCard.findUniqueOrThrow({ where: { uid: `A-${tenantId}-1` } })).toMatchObject({ status: 'ASSIGNED' });
    expect(await prisma.event.count({ where: { gymId: branchA, type: 'ACCESS_ALLOW', memberId } })).toBe(1);
    expect(await prisma.dailyEntry.findFirstOrThrow({ where: { gymId: branchA, cardUid: 'DAILY-1' } })).toMatchObject({ amount: 150 });
  });

  it('rejects business-rule violations with the agreed codes', async () => {
    const otherMember = randomUUID();
    const res = await push([
      ev('CARD_ASSIGNED', `B-${tenantId}-1`, { cardUid: `B-${tenantId}-1`, memberId, branchId: branchA, staffId: null }),
      ev('CARD_ASSIGNED', `A-${tenantId}-1`, { cardUid: `A-${tenantId}-1`, memberId: otherMember, branchId: branchA, staffId: null }),
      ev('PAYMENT_RECORDED', 'p', {
        id: randomUUID(), tenantId, memberId, branchId: branchA, deviceId: null, kind: 'VOID',
        durationDays: 0, amountCents: 0, paidAt: Date.now(), voidsPaymentId: randomUUID(), createdBy: null,
      }),
      ev('TAP', 'x', { nonsense: true }),
    ]).expect(200);
    expect(res.body.accepted).toEqual([]);
    expect(res.body.rejected.map((r: any) => r.code)).toEqual([
      'CARD_NOT_IN_BRANCH',
      'MEMBER_NOT_FOUND',
      'PAYMENT_NOT_FOUND',
      'INVALID_EVENT',
    ]);
  });

  it('incremental pull returns what changed, in the app shapes', async () => {
    const res = await pull(cursor).expect(200);
    const { changes, policy } = res.body;
    expect(policy).toEqual(expect.objectContaining({ crossBranchEnabled: false }));
    // Incremental pulls re-send the last few seconds (clock-skew overlap), so check inclusion.
    expect(changes.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: memberId, name: 'Juan Dela Cruz', homeBranchId: branchA, accessScope: 'HOME', disabled: false }),
    ]));
    expect(changes.cards).toEqual(expect.arrayContaining([
      expect.objectContaining({ uid: `A-${tenantId}-1`, memberId, status: 'ASSIGNED', type: 'MONTHLY', branchId: branchA }),
    ]));
    expect(changes.payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: renewalId, kind: 'RENEWAL', durationDays: 30, amountCents: 150000, memberId }),
    ]));
    cursor = res.body.nextCursor;
  });

  it('VOID cancels the subscription; CARD_DISABLED disables the card', async () => {
    const res = await push([
      ev('PAYMENT_RECORDED', 'void', {
        id: randomUUID(), tenantId, memberId, branchId: branchA, deviceId: null, kind: 'VOID',
        durationDays: 0, amountCents: 0, paidAt: Date.now(), voidsPaymentId: renewalId, createdBy: ownerId,
      }),
      ev('CARD_DISABLED', `A-${tenantId}-1`, { cardUid: `A-${tenantId}-1`, memberId, staffId: ownerId }),
    ]).expect(200);
    expect(res.body.rejected).toEqual([]);
    expect((await prisma.gymMemberSubscription.findFirstOrThrow({ where: { memberId } })).status).toBe('CANCELLED');
    expect((await prisma.customerTransaction.findFirstOrThrow({ where: { customerId: memberId } })).status).toBe('CANCELLED');
    expect(await prisma.card.findUniqueOrThrow({ where: { uid: `A-${tenantId}-1` } })).toMatchObject({ active: false });
    expect((await prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId: memberId } })).cardStatus).toBe('DISABLED');

    const next = await pull(cursor).expect(200);
    expect(next.body.changes.cards).toEqual(
      expect.arrayContaining([expect.objectContaining({ uid: `A-${tenantId}-1`, status: 'DISABLED' })]),
    );
  });

  it('web-made subscriptions reach the device as synthetic RENEWAL payments', async () => {
    const plan = await prisma.gymMembershipPlan.create({
      data: { tenantId, name: 'Monthly', price: 1200, duration: 30, type: 'MONTHLY' },
    });
    const start = new Date(Date.UTC(2026, 11, 1));
    const sub = await prisma.gymMemberSubscription.create({
      data: {
        tenantId, branchId: branchA, memberId, gymMembershipPlanId: plan.id, status: 'ACTIVE',
        startDate: start, endDate: new Date(start.getTime() + 30 * 86400000), price: 1200,
      },
    });
    const res = await pull(cursor).expect(200);
    // Dated the last second of the start date in Manila, so the pass runs out at midnight on every tablet.
    const paidAt = start.getTime() + 16 * 3600 * 1000 - 1000;
    expect(res.body.changes.payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: sub.id, kind: 'RENEWAL', durationDays: 30, amountCents: 120000, paidAt }),
    ]));
    // The device-made renewal's subscription is not duplicated as a synthetic payment.
    const subIds = (await prisma.memberPayment.findMany({ where: { subscriptionId: { not: null } } })).map((p) => p.subscriptionId);
    expect(res.body.changes.payments.filter((p: any) => subIds.includes(p.id))).toEqual([]);
  });

  it('cross-branch is a super-admin add-on; members follow their own scope only when it is on', async () => {
    const toggle = (email: string, enabled: boolean) =>
      request(app.getHttpServer())
        .patch(`/api/v1/admin/tenants/${tenantId}/cross-branch`)
        .set({ 'x-bypass-auth': 'true', 'x-bypass-user': email })
        .send({ enabled });

    await toggle(ownerEmail, true).expect(403); // owners can't buy the add-on themselves
    const before = await pull(cursor).expect(200);

    await toggle(adminEmail, true).expect(200);
    // With the add-on on, the device can now give a member access to selected branches.
    const now = Date.now();
    const res = await push([
      ev('MEMBER_UPSERTED', memberId, {
        id: memberId, tenantId, homeBranchId: branchA, name: 'Juan Dela Cruz', phone: null,
        accessScope: 'SELECTED', allowedBranchIds: [branchB], disabled: false, createdAt: now, updatedAt: now,
      }),
    ]).expect(200);
    expect(res.body.rejected).toEqual([]);
    expect((await prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId: memberId } })).accessLevel).toBe('MULTI_BRANCH');

    const on = await pull(before.body.nextCursor).expect(200);
    expect(on.body.policy.crossBranchEnabled).toBe(true);
    expect(on.body.changes.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: memberId, accessScope: 'SELECTED', allowedBranchIds: [branchB] })]),
    );

    // Switching the add-on off sends every member as home-only again on the next sync.
    await toggle(adminEmail, false).expect(200);
    const off = await pull(on.body.nextCursor).expect(200);
    expect(off.body.policy.crossBranchEnabled).toBe(false);
    expect(off.body.changes.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: memberId, accessScope: 'HOME', allowedBranchIds: [] })]),
    );
  });

  it('owners set a member\'s branch access only when the add-on is on', async () => {
    const asOwner = { 'x-bypass-auth': 'true', 'x-bypass-user': ownerEmail };
    const setAccess = (body: any) =>
      request(app.getHttpServer()).patch(`/api/v1/admin/members/${memberId}/branch-access`).set(asOwner).send(body);

    // Add-on is off at this point (the previous test switched it off).
    await setAccess({ scope: 'ALL' }).expect(400);
    await setAccess({ scope: 'HOME' }).expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/tenants/${tenantId}/cross-branch`)
      .set({ 'x-bypass-auth': 'true', 'x-bypass-user': adminEmail })
      .send({ enabled: true })
      .expect(200);
    await setAccess({ scope: 'SELECTED', allowedBranchIds: [] }).expect(400);
    await setAccess({ scope: 'SELECTED', allowedBranchIds: [branchB] }).expect(200);
    const profile = await prisma.gymMemberProfile.findUniqueOrThrow({ where: { userId: memberId } });
    expect(profile.accessLevel).toBe('MULTI_BRANCH');
    expect((profile.profileMetadata as any).allowedBranchIds).toEqual([branchB]);
  });

  it('pairs a tablet with a short one-time code instead of the secret', async () => {
    const pairing = app.get(TerminalPairingService);
    const ping = await request(app.getHttpServer()).post('/api/v1/access/terminals/ping').set(headers).expect(201);
    const { code } = await pairing.createCode({ tenantId, terminalId: ping.body.id });
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

    const claim = (c: string) => request(app.getHttpServer()).post('/api/v1/access/terminals/claim').send({ code: c });
    await claim('AAAA-AAAA').expect(400);
    // Lower case and without the dash still works.
    const res = await claim(code.replace('-', '').toLowerCase()).expect(201);
    expect(res.body).toMatchObject({ terminalId: ping.body.id, gymId: branchA, tenantId, secret: expect.any(String) });
    await claim(code).expect(400); // single use

    // The claimed secret works; the old one was rotated away.
    const fresh = {
      'x-terminal-id-encoded': Buffer.from(res.body.terminalId).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(res.body.secret).toString('base64'),
    };
    await request(app.getHttpServer()).post('/api/v1/access/terminals/ping').set(fresh).expect(201);
    headers = fresh;
  });

  it('refuses a front-desk PIN already used by someone else in the gym', async () => {
    const staffEmail = `staff-${randomUUID()}@example.test`;
    const staff = await prisma.user.create({
      data: { firstName: 'Fe', lastName: 'Desk', email: staffEmail, role: 'STAFF', tenantId },
    });
    const setPin = (userId: string, pin: string) =>
      request(app.getHttpServer())
        .put(`/api/v1/admin/staff/${userId}/kiosk-pin`)
        .set({ 'x-bypass-auth': 'true', 'x-bypass-user': ownerEmail })
        .send({ pin });

    await setPin(staff.id, '2580').expect(409); // the owner's PIN (set earlier)
    await setPin(staff.id, '4444').expect(200);
    await setPin(ownerId, '4444').expect(409);
    await setPin(ownerId, '2580').expect(200); // re-setting your own PIN is fine
  });
});
