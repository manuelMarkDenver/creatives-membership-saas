/**
 * The first page's notice about tablets that miss changes: only true ones, only of the caller's place.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { TerminalsService } from '../src/modules/access/terminals.service';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe('Devices: connected or not, and what they miss (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const id = randomUUID().slice(0, 8);
  const login = (who: string) => `${who}-${id}@example.test`;
  type Place = { tenantId: string; branch: string; other: string; tablet: string; headers: Record<string, string>; owner: string };
  let a: Place;
  let b: Place;

  const as = (email: string) => ({ 'x-bypass-auth': 'true', 'x-bypass-user': email });
  const devices = async (email = a.owner, status = 200) =>
    (await request(app.getHttpServer()).get('/api/v1/admin/devices').set(as(email)).expect(status)).body.devices;
  /** Only what the first page warns about: missing changes, or not used for a week. */
  const behind = async (email = a.owner) =>
    (await devices(email)).filter((t: any) => t.missing || t.state === 'unused').map(({ id, name, branchName, lastSyncAt, missing }: any) => ({ id, name, branchName, lastSyncAt, missing }));
  const text = async (email = a.owner) => (await behind(email)).map((t: any) => t.missing?.text ?? null);
  const pull = async (p = a) => (await request(app.getHttpServer()).get('/api/v1/sync/pull?others=&fixes=').set(p.headers).expect(200)).body;
  const syncedAgo = (ms: number, tablet = a.tablet) =>
    prisma.terminal.update({ where: { id: tablet }, data: { lastSyncAt: new Date(Date.now() - ms) } });
  /** Everything until now is an hour old, and the tablet had it all 10 minutes ago. */
  const settle = async (p = a) => {
    const old = `"createdAt" = now() at time zone 'utc' - interval '1 hour', "updatedAt" = now() at time zone 'utc' - interval '1 hour'`;
    for (const t of ['User', 'GymMemberProfile', 'GymMemberSubscription', 'GymMembershipPlan', 'Activity']) {
      const changed = ['User', 'GymMemberProfile', 'GymMemberSubscription'].includes(t) ? ', "tabletChangedAt" = NULL' : '';
      await prisma.$executeRawUnsafe(`UPDATE "${t}" SET ${old}${changed}${t === 'User' ? ', "staffPinChangedAt" = NULL' : ''} WHERE "tenantId" = $1`, p.tenantId);
    }
    await prisma.$executeRawUnsafe(`UPDATE "Card" SET ${old} WHERE "gymId" IN (SELECT id FROM "Branch" WHERE "tenantId" = $1)`, p.tenantId);
    await prisma.$executeRawUnsafe(`UPDATE "InventoryCard" SET ${old} WHERE "allocatedGymId" IN (SELECT id FROM "Branch" WHERE "tenantId" = $1)`, p.tenantId);
    await prisma.$executeRawUnsafe(`UPDATE "Branch" SET "tabletChangedAt" = NULL WHERE "tenantId" = $1`, p.tenantId);
    await prisma.$executeRawUnsafe(`UPDATE "Tenant" SET "tabletChangedAt" = NULL WHERE id = $1`, p.tenantId);
    await prisma.eventCorrection.deleteMany({ where: { tenantId: p.tenantId } });
    await syncedAgo(10 * MIN, p.tablet);
  };
  const user = (email: string, role: Role, tenantId: string | null) =>
    prisma.user.create({ data: { firstName: email.split('-')[0], lastName: 'Test', email, role, tenantId } });
  const person = async (firstName: string, p = a, branch = p.branch) => {
    const u = await prisma.user.create({ data: { firstName, lastName: 'Test', role: 'CLIENT', tenantId: p.tenantId } });
    await prisma.gymMemberProfile.create({ data: { userId: u.id, tenantId: p.tenantId, role: 'GYM_MEMBER', status: 'ACTIVE', primaryBranchId: branch } });
    return u.id;
  };
  const place = async (name: string): Promise<Place> => {
    const { id: tenantId } = await prisma.tenant.create({ data: { name, slug: `${name}-${id}`, category: 'GYM' as any, placeType: 'gym' } });
    const branch = (await prisma.branch.create({ data: { tenantId, name: 'Main', isMainBranch: true } })).id;
    const other = (await prisma.branch.create({ data: { tenantId, name: 'Second' } })).id;
    const owner = login(`owner${name}`);
    await user(owner, 'OWNER', tenantId);
    const t = await app.get(TerminalsService).createTerminal({ tenantId, branchId: branch, name: `Desk ${name}` });
    const b64 = (s: string) => Buffer.from(s).toString('base64');
    return { tenantId, branch, other, owner, tablet: t.id, headers: { 'x-terminal-id-encoded': b64(t.id), 'x-terminal-secret-encoded': b64(t.secret) } };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    a = await place('A');
    b = await place('B');
    await user(login('admin'), 'SUPER_ADMIN', null);
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(() => settle());

  it('a tablet never paired, and one that just synced, are not behind', async () => {
    await prisma.terminal.update({ where: { id: a.tablet }, data: { lastSyncAt: null } });
    await person('Zed');
    expect(await behind()).toEqual([]);
    await pull();
    await person('Zoe');
    expect(await behind()).toEqual([]); // under 5 minutes
  });

  it('nothing changed: no notice, however long it was off', async () => {
    await syncedAgo(50 * MIN);
    expect(await behind()).toEqual([]);
  });

  it('a new name shows, once however often it changed, and is gone after the sync', async () => {
    const mark = await person('Mark');
    await settle();
    await prisma.user.update({ where: { id: mark }, data: { firstName: 'Marcc' } });
    await prisma.user.update({ where: { id: mark }, data: { firstName: 'Marc' } });
    expect(await behind()).toEqual([
      { id: a.tablet, name: 'Desk A', branchName: 'Main', lastSyncAt: expect.any(String), missing: { total: 1, text: "Marc's details" } },
    ]);
    expect((await pull()).changes.members.map((m: any) => m.name)).toContain('Marc Test');
    expect(await behind()).toEqual([]);
    await syncedAgo(6 * MIN - MIN / 2);
    await prisma.terminal.update({ where: { id: a.tablet }, data: { lastSyncAt: new Date(Date.now()) } });
    expect(await behind()).toEqual([]);
  });

  it('what a tablet is not sent never counts: logins, passwords, pay, visits, card status', async () => {
    const ana = await person('Ana');
    await prisma.user.update({ where: { email: a.owner }, data: { kioskPinHash: 'x' } });
    await settle();
    await prisma.user.update({ where: { email: a.owner }, data: { password: 'new', emailVerified: true, phoneNumber: null } });
    await prisma.user.update({ where: { id: ana }, data: { email: login('ana'), notes: 'hi', photoUrl: 'x' } });
    await prisma.gymMemberProfile.update({ where: { userId: ana }, data: { lastVisit: new Date(), totalVisits: 5, cardStatus: 'PENDING_CARD', fitnessGoals: 'x', status: 'EXPIRED' } });
    await prisma.gymMemberProfile.updateMany({ where: { tenantId: a.tenantId }, data: { updatedAt: new Date() } });
    await prisma.tenant.update({ where: { id: a.tenantId }, data: { name: 'A renamed' } });
    expect(await behind()).toEqual([]);
  });

  it('every kind that a tablet is sent', async () => {
    const ana = await person('Ana');
    await prisma.user.update({ where: { email: a.owner }, data: { kioskPinHash: 'x' } });
    const only = async (change: () => Promise<unknown>) => {
      await settle();
      await change();
      return text();
    };
    expect(await only(() => person('Ben'))).toEqual(['Ben (new)']);
    expect(await only(() => prisma.user.update({ where: { id: ana }, data: { deletedAt: new Date() } }))).toEqual(["Ana's details"]);
    expect(await only(() => prisma.user.update({ where: { id: ana }, data: { deletedAt: null } }))).toEqual(["Ana's details"]);
    expect(await only(() => prisma.gymMemberProfile.update({ where: { userId: ana }, data: { status: 'SUSPENDED' } }))).toEqual(["Ana's details"]);
    expect(await only(() => prisma.gymMemberProfile.update({ where: { userId: ana }, data: { photoVersion: 'v2' } }))).toEqual(["Ana's details"]);
    const uid = `N-${randomUUID()}`;
    expect(await only(() => prisma.inventoryCard.create({ data: { uid, allocatedGymId: a.branch } }))).toEqual(['1 card']);
    expect(
      await only(async () => {
        await prisma.inventoryCard.update({ where: { uid }, data: { status: 'ASSIGNED' } });
        await prisma.card.create({ data: { uid, gymId: a.branch, memberId: ana, type: 'MONTHLY', active: true } });
      }),
    ).toEqual(["Ana's card"]);
    expect(await only(() => prisma.user.update({ where: { email: a.owner }, data: { kioskPinHash: null } }))).toEqual(["ownerA's staff PIN"]);
    expect(await only(() => prisma.branch.update({ where: { id: a.branch }, data: { dailyWalkInAmount: 200 } }))).toEqual(['branch details']);
    expect(await only(() => prisma.tenant.update({ where: { id: a.tenantId }, data: { tabletPhotosEnabled: false } }))).toEqual(['place settings']);
    expect(
      await only(() => prisma.gymMembershipPlan.create({ data: { tenantId: a.tenantId, name: 'Month', price: 500, duration: 30, type: 'MONTHLY' as any } })),
    ).toEqual(['plans']);
    const date = new Date(Date.now() + 8 * 60 * MIN).toISOString().slice(0, 10);
    expect(
      await only(() =>
        request(app.getHttpServer())
          .post('/api/v1/admin/hours/corrections')
          .set(as(a.owner))
          .send({ memberId: ana, date, reason: 'Forgot', items: [{ action: 'ADD', kind: 'TAP', branchId: a.branch, at: `${date}T00:00:00+08:00` }] })
          .expect(201),
      ),
    ).toEqual(["Ana's times"]);
  });

  it("another place's changes and tablets are never seen", async () => {
    await settle(b);
    await person('Secret', b);
    expect(await behind()).toEqual([]);
    expect((await behind(b.owner)).map((t: any) => [t.name, t.missing.text])).toEqual([['Desk B', 'Secret (new)']]);
    const picked = await request(app.getHttpServer()).get('/api/v1/admin/devices').set({ ...as(a.owner), 'x-tenant-id': b.tenantId }).expect(200);
    expect(picked.body.devices.map((d: any) => d.name)).toEqual(['Desk A']);
    await settle(b);
  });

  it('a manager sees only their branches, and no names of another branch', async () => {
    const [mine, theirs] = [login('manager1'), login('manager2')];
    for (const [email, branchId] of [[mine, a.branch], [theirs, a.other]]) {
      const u = await user(email, 'MANAGER', a.tenantId);
      await prisma.gymUserBranch.create({ data: { userId: u.id, branchId, tenantId: a.tenantId, accessLevel: 'MANAGER_ACCESS' } });
    }
    await settle();
    await person('Elsewhere', a, a.other);
    expect(await text()).toEqual([]);
    await person('Here');
    expect(await text(mine)).toEqual(['Here (new)']);
    expect(await text(theirs)).toEqual([]);
  });

  it('people of another branch count where they may enter', async () => {
    const u = await person('Roamer', a, a.other);
    await prisma.gymMemberProfile.update({ where: { userId: u }, data: { accessLevel: 'MULTI_BRANCH', profileMetadata: { allowedBranchIds: [a.branch] } } });
    await prisma.tenant.update({ where: { id: a.tenantId }, data: { crossBranchAccessEnabled: true } });
    await settle();
    await prisma.user.update({ where: { id: u }, data: { firstName: 'Roma' } });
    expect(await text()).toEqual(["Roma's details"]);
    await prisma.tenant.update({ where: { id: a.tenantId }, data: { crossBranchAccessEnabled: false } });
  });

  it('is not for the front desk; an accountant sees that one is away, not what changed', async () => {
    await user(login('staff'), 'STAFF', a.tenantId);
    await devices(login('staff'), 403);
    await user(login('accountant'), 'ACCOUNTANT', a.tenantId);
    await person('Private');
    expect(await text()).toEqual(['Private (new)']);
    expect((await devices(login('accountant'))).map((d: any) => [d.name, d.state, d.missing])).toEqual([['Desk A', 'offline', null]]);
    await request(app.getHttpServer()).get('/api/v1/admin/devices').expect(401);
  });

  it('says connected, not connected, not used, never paired and turned off', async () => {
    const state = async () => (await devices()).map((d: any) => d.state)[0];
    const at = (data: any) => prisma.terminal.update({ where: { id: a.tablet }, data });
    await pull();
    expect(await state()).toBe('connected');
    await syncedAgo(4 * MIN);
    expect(await state()).toBe('connected');
    await syncedAgo(6 * MIN);
    expect(await state()).toBe('offline');
    await syncedAgo(7 * DAY);
    expect(await state()).toBe('unused');
    await at({ lastSyncAt: null, lastSeenAt: null });
    expect(await state()).toBe('new');
    // Away since before syncs were noted: known from lastSeenAt, but not what it misses
    await at({ lastSeenAt: new Date(Date.now() - 2 * DAY) });
    await person('Unknown');
    expect((await devices())[0]).toMatchObject({ state: 'offline', missing: null });
    await at({ isActive: false });
    expect(await state()).toBe('off');
    await at({ isActive: true });
  });

  it('all places with the owner to contact: only for a platform admin, never demo places or connected ones', async () => {
    const away = (email: string) => request(app.getHttpServer()).get('/api/v1/admin/devices/away').set(as(email));
    for (const email of [a.owner, login('accountant')]) await away(email).expect(403);
    await prisma.user.update({ where: { email: a.owner }, data: { phoneNumber: '0917 000 0000' } });
    await syncedAgo(2 * DAY);
    await pull(b);
    const mine = async () => (await away(login('admin')).expect(200)).body.devices.filter((d: any) => [a.tenantId, b.tenantId].includes(d.placeId));
    expect(await mine()).toEqual([
      {
        id: a.tablet, name: 'Desk A', branchName: 'Main', state: 'offline', lastSyncAt: expect.any(String), placeId: a.tenantId, placeName: expect.any(String),
        owner: { name: 'ownerA Test', email: a.owner, phone: '0917 000 0000' },
      },
    ]);
    await prisma.tenant.update({ where: { id: a.tenantId }, data: { isDemo: true } });
    expect(await mine()).toEqual([]);
    await prisma.tenant.update({ where: { id: a.tenantId }, data: { isDemo: false } });
  });

  it('after 7 days it is only "not used", with no changes counted', async () => {
    await person('Late');
    await syncedAgo(7 * DAY - MIN);
    expect((await behind())[0].missing).not.toBeNull();
    await syncedAgo(7 * DAY);
    expect((await behind()).map((t: any) => t.missing)).toEqual([null]);
  });

  it('only a platform admin removes one; it stops working, disappears, and its taps stay', async () => {
    const t = await app.get(TerminalsService).createTerminal({ tenantId: a.tenantId, branchId: a.branch, name: 'Old' });
    await prisma.event.create({ data: { type: 'ACCESS_ALLOW', gymId: a.branch, terminalId: t.id } as any });
    await syncedAgo(8 * DAY, t.id);
    const remove = (email: string, tenantId = a.tenantId) =>
      request(app.getHttpServer()).delete(`/api/v1/admin/terminals/${t.id}`).query({ tenantId }).set(as(email));
    await remove(a.owner).expect(403);
    await remove(login('admin'), b.tenantId).expect(400); // not that place's
    expect((await behind()).map((x: any) => x.name)).toContain('Old');
    await remove(login('admin')).expect(200);
    expect(await behind()).toEqual([]);
    const list = await request(app.getHttpServer()).get('/api/v1/admin/terminals').query({ tenantId: a.tenantId }).set(as(login('admin'))).expect(200);
    expect(list.body.map((x: any) => x.name)).toEqual(['Desk A']);
    const b64 = (s: string) => Buffer.from(s).toString('base64');
    await request(app.getHttpServer()).get('/api/v1/sync/pull').set({ 'x-terminal-id-encoded': b64(t.id), 'x-terminal-secret-encoded': b64(t.secret) }).expect((r) => expect([401, 403]).toContain(r.status));
    await request(app.getHttpServer()).patch(`/api/v1/admin/terminals/${t.id}`).set(as(login('admin'))).send({ tenantId: a.tenantId, isActive: true }).expect(400);
    expect(await prisma.event.count({ where: { terminalId: t.id } })).toBe(1);
  });

  it('1,000 people at once: one line, and one sync brings them all', async () => {
    const ids = Array.from({ length: 1000 }, () => randomUUID());
    await prisma.user.createMany({ data: ids.map((id, i) => ({ id, firstName: `P${i}`, lastName: 'Bulk', role: 'CLIENT' as const, tenantId: a.tenantId })) });
    await prisma.gymMemberProfile.createMany({ data: ids.map((userId) => ({ userId, tenantId: a.tenantId, role: 'GYM_MEMBER' as const, status: 'ACTIVE' as const, primaryBranchId: a.branch })) });
    await prisma.inventoryCard.createMany({ data: ids.slice(0, 50).map((x) => ({ uid: `B-${x}`, allocatedGymId: a.branch })) });
    let t = Date.now();
    expect((await behind())[0].missing).toEqual({ total: 1050, text: '1,000 people, 50 cards' });
    const counting = Date.now() - t;
    t = Date.now();
    const res = await pull();
    console.log(`1,000 people: counted in ${counting} ms, sent in ${Date.now() - t} ms, ${Math.round(JSON.stringify(res).length / 1024)} KB`);
    expect(res.changes.members.filter((m: any) => m.name.endsWith('Bulk'))).toHaveLength(1000);
    expect(await behind()).toEqual([]);
  });
});
