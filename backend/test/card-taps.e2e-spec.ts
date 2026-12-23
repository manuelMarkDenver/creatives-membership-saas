/**
 * Give / Replace / Take back a card on the website, finished by a tap the tablet sends through /sync/push.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { GymMembersService } from '../src/modules/gym/members/gym-members.service';

const MIN = 60_000;

describe('Website card jobs finished by tablet taps (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let members: GymMembersService;
  let tenantId: string;
  let branch: string;
  let otherBranch: string;
  let headers: Record<string, string>;

  const tapEvent = (cardUid: string, over: Record<string, unknown> = {}) => {
    const id = randomUUID();
    const at = Date.now();
    return {
      id: randomUUID(),
      type: 'TAP',
      entityId: id,
      createdAt: at,
      deviceCreatedAt: at,
      payload: { id, tenantId, branchId: branch, deviceId: 'd', cardUid, memberId: null, result: 'DENY_UNKNOWN', reason: 'CARD_NOT_FOUND', tappedAt: at, deviceWallClockAt: at, ...over },
    };
  };
  const push = async (...events: any[]) => {
    const res = await request(app.getHttpServer()).post('/api/v1/sync/push').set(headers).send({ events }).expect(200);
    expect(res.body.rejected).toEqual([]);
    expect(res.body.accepted).toEqual(events.map((e) => e.id));
  };
  const newCard = async (allocatedGymId = branch) => {
    const uid = `C-${randomUUID()}`;
    await prisma.inventoryCard.create({ data: { uid, allocatedGymId } });
    return uid;
  };
  const newMember = async () => {
    const user = await prisma.user.create({ data: { firstName: 'Test', lastName: 'Person', role: 'CLIENT', tenantId } });
    await prisma.gymMemberProfile.create({
      data: { userId: user.id, tenantId, role: 'GYM_MEMBER', status: 'ACTIVE', primaryBranchId: branch, cardStatus: 'PENDING_CARD' },
    });
    return user.id;
  };
  const wait = (memberId: string, over: Record<string, unknown> = {}) =>
    prisma.pendingMemberAssignment.create({
      data: { gymId: branch, memberId, purpose: 'ONBOARD', expiresAt: new Date(Date.now() + 9 * MIN), ...over } as any,
    });
  const waiting = () => prisma.pendingMemberAssignment.findUnique({ where: { gymId: branch } });
  const stock = async (uid: string) => (await prisma.inventoryCard.findUniqueOrThrow({ where: { uid } })).status;
  const card = (uid: string) => prisma.card.findUnique({ where: { uid } });
  const profile = (userId: string) => prisma.gymMemberProfile.findFirstOrThrow({ where: { userId } });
  const lastEvent = (cardUid: string) => prisma.event.findFirst({ where: { cardUid }, orderBy: { createdAt: 'desc' } });
  const withCard = async (over: Record<string, unknown> = {}) => {
    const memberId = await newMember();
    const uid = await newCard();
    await prisma.card.create({ data: { uid, gymId: branch, memberId, type: 'MONTHLY', active: true, ...over } });
    await prisma.inventoryCard.update({ where: { uid }, data: { status: 'ASSIGNED' } });
    return { memberId, uid };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    members = app.get(GymMembersService, { strict: false });
    const tenant = await prisma.tenant.create({
      data: { name: 'Card Test Gym', slug: `card-test-${randomUUID()}`, category: 'GYM' as any },
    });
    tenantId = tenant.id;
    branch = (await prisma.branch.create({ data: { tenantId, name: 'Main', isMainBranch: true } })).id;
    otherBranch = (await prisma.branch.create({ data: { tenantId, name: 'Second' } })).id;
    const terminal = await app.get(TerminalsService).createTerminal({ tenantId, branchId: branch, name: 'Front desk' });
    headers = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    };
  });
  afterEach(() => prisma.pendingMemberAssignment.deleteMany({ where: { gymId: branch } }));
  afterAll(async () => {
    await app?.close();
  });

  it('gives the tapped card, once, and logs it as a card given, not an unknown card', async () => {
    const memberId = await newMember();
    const uid = await newCard();
    const next = await newCard();
    await wait(memberId);
    const tap = tapEvent(uid);
    await push(tap);
    await push(tap);
    await push(tapEvent(next));
    expect(await waiting()).toBeNull();
    expect(await card(uid)).toMatchObject({ memberId, active: true, gymId: branch });
    expect(await stock(uid)).toBe('ASSIGNED');
    expect(await profile(memberId)).toMatchObject({ cardStatus: 'ACTIVE', cardUid: uid });
    expect(await prisma.event.findMany({ where: { cardUid: uid } })).toMatchObject([{ type: 'CARD_ASSIGNED', memberId }]);
    expect(await stock(next)).toBe('AVAILABLE');
    expect(await lastEvent(next)).toMatchObject({ type: 'ACCESS_DENY_UNKNOWN', memberId: null });
  });

  it('replaces: the old card stops working and the new one works', async () => {
    const { memberId, uid: old } = await withCard();
    const uid = await newCard();
    await wait(memberId, { purpose: 'REPLACE', oldCardUid: old });
    await push(tapEvent(old, { memberId, result: 'ALLOW', reason: 'OK' }));
    expect(await waiting()).not.toBeNull();
    await push(tapEvent(uid));
    expect(await waiting()).toBeNull();
    expect(await card(old)).toMatchObject({ active: false });
    expect(await stock(old)).toBe('DISABLED');
    expect(await card(uid)).toMatchObject({ memberId, active: true });
    expect(await lastEvent(uid)).toMatchObject({ type: 'CARD_REPLACED', memberId });
  });

  it('takes back: the card is free again and the tap is not a visit', async () => {
    const { memberId, uid } = await withCard({ active: false, isReclaimPending: true });
    await wait(memberId, { purpose: 'RECLAIM', expectedCardUid: uid });
    const free = await newCard();
    await push(tapEvent(free));
    expect(await waiting()).not.toBeNull();
    expect(await stock(free)).toBe('AVAILABLE');
    await push(tapEvent(uid, { memberId, result: 'ALLOW', reason: 'OK' }));
    expect(await waiting()).toBeNull();
    expect(await card(uid)).toBeNull();
    expect(await stock(uid)).toBe('AVAILABLE');
    expect(await profile(memberId)).toMatchObject({ cardStatus: 'NO_CARD', cardUid: null, totalVisits: 0 });
    expect(await lastEvent(uid)).toMatchObject({ type: 'CARD_RECLAIMED', memberId });
  });

  it('take back with another card of the same person is reported as the wrong card', async () => {
    const { memberId, uid } = await withCard({ active: false, isReclaimPending: true });
    await wait(memberId, { purpose: 'RECLAIM', expectedCardUid: 'C-expected' });
    await push(tapEvent(uid));
    expect(await waiting()).not.toBeNull();
    expect(await lastEvent(uid)).toMatchObject({ type: 'ACCESS_DENY_RECLAIM_MISMATCH', memberId });
  });

  it('takes back a card that still works, or was turned off, also from someone deleted', async () => {
    for (const [cardOver, stockStatus, deletedAt] of [
      [{ active: true }, 'ASSIGNED', null],
      [{ active: false }, 'DISABLED', null],
      [{ active: true }, 'ASSIGNED', new Date()],
    ] as const) {
      const { memberId, uid } = await withCard(cardOver);
      await prisma.inventoryCard.update({ where: { uid }, data: { status: stockStatus } });
      await prisma.gymMemberProfile.update({ where: { userId: memberId }, data: { cardStatus: 'ACTIVE', cardUid: uid, deletedAt } });
      const { uid: someoneElses } = await withCard();
      await members.restartReclaimPending(branch, memberId, memberId);
      expect(await card(uid)).toMatchObject({ memberId, active: cardOver.active });
      await push(tapEvent(someoneElses), tapEvent(uid, { memberId, result: 'ALLOW', reason: 'OK' }));
      expect(await card(someoneElses)).toMatchObject({ active: true });
      expect(await waiting()).toBeNull();
      expect(await card(uid)).toBeNull();
      expect(await stock(uid)).toBe('AVAILABLE');
      expect(await profile(memberId)).toMatchObject({ cardStatus: 'NO_CARD', cardUid: null, totalVisits: 0 });
      // and it can be given to the next person
      const next = await newMember();
      await wait(next);
      await push(tapEvent(uid));
      expect(await card(uid)).toMatchObject({ memberId: next, active: true });
    }
  });

  it('handing in the card while still in is also the time out, and only then', async () => {
    // Noon in Manila, so the taps before it are always the same day
    const noon = new Date(`${new Date(Date.now() + 8 * 60 * MIN).toISOString().slice(0, 10)}T04:00:00Z`).getTime();
    for (const [earlier, times] of [
      [[-120], 2], // in: this tap is the way out
      [[-120, -60], 2], // already out: nothing added
      [[], 0], // never came today
      [[-24 * 60], 1], // yesterday's missing tap out is not today's
    ] as const) {
      const { memberId, uid } = await withCard();
      const own = { memberId, result: 'ALLOW', reason: 'OK' };
      await wait(memberId, { purpose: 'RECLAIM', expectedCardUid: uid, expiresAt: new Date(noon + 5 * MIN) });
      // One batch, like a tablet that was offline (the server limits how often a tablet may send)
      const taps = [...earlier.map((min) => noon + min * MIN), noon].map((tappedAt) => tapEvent(uid, { ...own, tappedAt }));
      await push(...taps);
      if (times === 2) await push(...taps);
      expect(await card(uid)).toBeNull();
      const visits = await prisma.event.findMany({ where: { memberId, type: 'ACCESS_ALLOW' }, orderBy: { createdAt: 'asc' } });
      expect(visits).toHaveLength(times);
      if (earlier.length === 1 && times === 2) expect(visits[1].createdAt.getTime()).toBe(noon);
      expect(await prisma.event.count({ where: { memberId, type: 'CARD_RECLAIMED' } })).toBe(1);
    }
  });

  it('a refused tap can hand in the card, but is never a time out', async () => {
    const { memberId, uid } = await withCard();
    const now = Date.now();
    await wait(memberId, { purpose: 'RECLAIM', expectedCardUid: uid });
    await prisma.event.create({ data: { gymId: branch, type: 'ACCESS_ALLOW', memberId, cardUid: uid, createdAt: new Date(now - 1000) } });
    await push(tapEvent(uid, { memberId, result: 'DENY_STOPPED', reason: 'PLACE_STOPPED', tappedAt: now }));
    expect(await card(uid)).toBeNull();
    expect(await prisma.event.count({ where: { memberId, type: 'ACCESS_ALLOW' } })).toBe(1);
  });

  it('stopping a take-back changes nothing, unless the pass was cancelled for it', async () => {
    const { memberId, uid } = await withCard();
    await prisma.gymMemberProfile.update({ where: { userId: memberId }, data: { cardStatus: 'ACTIVE', cardUid: uid } });
    await members.restartReclaimPending(branch, memberId, memberId);
    await members.cancelPendingAssignment(branch, memberId);
    expect(await waiting()).toBeNull();
    expect(await card(uid)).toMatchObject({ memberId, active: true });
    expect(await stock(uid)).toBe('ASSIGNED');
    expect(await profile(memberId)).toMatchObject({ cardStatus: 'ACTIVE', cardUid: uid });

    await prisma.card.update({ where: { uid }, data: { active: false, isReclaimPending: true } });
    await members.restartReclaimPending(branch, memberId, memberId);
    await members.cancelPendingAssignment(branch, memberId);
    expect(await card(uid)).toMatchObject({ active: false, isReclaimPending: false });
    expect(await stock(uid)).toBe('DISABLED');
    expect(await profile(memberId)).toMatchObject({ cardStatus: 'NO_CARD', cardUid: null });
  });

  it("a take-back never pushes out someone else's wait, and needs a card", async () => {
    const first = await newMember();
    await wait(first);
    const { memberId } = await withCard();
    await expect(members.restartReclaimPending(branch, memberId, memberId)).rejects.toThrow('already waiting');
    expect(await waiting()).toMatchObject({ memberId: first, purpose: 'ONBOARD' });
    await prisma.pendingMemberAssignment.deleteMany({ where: { gymId: branch } });
    const none = await newMember();
    await expect(members.restartReclaimPending(branch, none, none)).rejects.toThrow('no card');
  });

  it('counts when the tap happened, not when it arrived', async () => {
    const memberId = await newMember();
    const uid = await newCard();
    // The wait ended 5 minutes ago; it started 15 minutes ago.
    await wait(memberId, { expiresAt: new Date(Date.now() - 5 * MIN), createdAt: new Date(Date.now() - 60 * MIN) });
    await push(tapEvent(uid, { tappedAt: Date.now() - 16 * MIN }), tapEvent(uid, { tappedAt: Date.now() - 4 * MIN }));
    expect(await stock(uid)).toBe('AVAILABLE');
    await push(tapEvent(uid, { tappedAt: Date.now() - 6 * MIN }));
    expect(await card(uid)).toMatchObject({ memberId, active: true });
  });

  it('never gives a card that is in use, disabled, for walk-ins, from another branch or not ours', async () => {
    const memberId = await newMember();
    const { uid: used, memberId: holder } = await withCard();
    const disabled = await newCard();
    await prisma.inventoryCard.update({ where: { uid: disabled }, data: { status: 'DISABLED' } });
    const walkIn = await newCard();
    await prisma.card.create({ data: { uid: walkIn, gymId: branch, type: 'DAILY', active: true } });
    const elsewhere = await newCard(otherBranch);
    await wait(memberId);
    await push(...[used, disabled, walkIn, elsewhere, `C-${randomUUID()}`].map((u) => tapEvent(u)));
    expect(await waiting()).not.toBeNull();
    expect(await card(used)).toMatchObject({ memberId: holder, active: true });
    expect(await prisma.card.count({ where: { memberId } })).toBe(0);
  });

  it('a tap at another branch does not finish it', async () => {
    const memberId = await newMember();
    const uid = await newCard();
    await wait(memberId);
    await push(tapEvent(uid, { branchId: otherBranch }));
    expect(await waiting()).not.toBeNull();
    expect(await stock(uid)).toBe('AVAILABLE');
  });

  it('gives no second card when one was given on the tablet meanwhile', async () => {
    const { memberId } = await withCard();
    const uid = await newCard();
    await wait(memberId);
    await push(tapEvent(uid));
    expect(await stock(uid)).toBe('AVAILABLE');
    expect(await prisma.card.count({ where: { memberId, active: true } })).toBe(1);
  });

  it('two cards sent at the same moment: only one is given', async () => {
    const memberId = await newMember();
    const cards = [await newCard(), await newCard()];
    await wait(memberId);
    await Promise.all(cards.map((u) => push(tapEvent(u))));
    expect(await prisma.card.count({ where: { memberId } })).toBe(1);
    expect((await Promise.all(cards.map(stock))).sort()).toEqual(['ASSIGNED', 'AVAILABLE']);
  });

  describe('several tablets at one branch', () => {
    type Headers = Record<string, string>;
    const tablet = async (branchId = branch): Promise<Headers> => {
      const t = await app.get(TerminalsService).createTerminal({ tenantId, branchId, name: 'Extra' });
      return {
        'x-terminal-id-encoded': Buffer.from(t.id).toString('base64'),
        'x-terminal-secret-encoded': Buffer.from(t.secret).toString('base64'),
      };
    };
    const pull = async (h: Headers, query: Record<string, string>) =>
      (await request(app.getHttpServer()).get('/api/v1/sync/pull').query(query).set(h).expect(200)).body;

    it("brings the other tablet's taps once uploaded, also ones made long before; never its own or another branch's", async () => {
      const [back, elsewhere] = [await tablet(), await tablet(otherBranch)];
      const { memberId, uid } = await withCard();
      const first = await pull(back, { others: '' });
      const old = Date.now() - 3 * 24 * 60 * MIN; // that tablet was offline for days
      const tap = tapEvent(uid, { memberId, result: 'ALLOW', reason: 'OK', tappedAt: old });
      tap.createdAt = old;
      await push(tap);

      const next = await pull(back, { others: first.others.next });
      expect(next.others.taps).toContainEqual({ id: tap.payload.id, cardUid: uid, memberId, result: 'ALLOW', reason: 'OK', at: old });
      const seen = (r: any) => r.others.taps.some((t: any) => t.id === tap.payload.id);
      expect(seen(await pull(headers, { others: first.others.next }))).toBe(false);
      expect(seen(await pull(elsewhere, { others: first.others.next }))).toBe(false);
      expect(seen(await pull(back, { others: String(Date.now() + MIN) }))).toBe(false);
      expect(await pull(back, {})).not.toHaveProperty('others'); // older tablets
    });

    it('says whether the website waits for a card', async () => {
      const fresh = await tablet(); // the shared one is near its limit of requests a minute
      expect((await pull(fresh, { others: '' })).cardWaitUntil).toBeNull();
      const row = await wait(await newMember());
      expect((await pull(fresh, { others: '' })).cardWaitUntil).toBe(row.expiresAt.getTime());
      await prisma.pendingMemberAssignment.update({ where: { gymId: branch }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await pull(fresh, { others: '' })).cardWaitUntil).toBeNull();
    });
  });
});
