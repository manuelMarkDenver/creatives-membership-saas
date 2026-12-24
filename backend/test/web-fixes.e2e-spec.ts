/**
 * Taps and activity times corrected on the Hours page reach the tablet through /sync/pull.
 * Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { localDateOf, localDayStart } from '../src/modules/access/hours-report';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('Website fixes on the tablet (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const owner = `owner-${randomUUID()}@example.test`;
  let [tenantId, branch, otherBranch, activityId] = ['', '', '', ''];
  let headers: Record<string, string>;
  // Yesterday, so no time is in the future whenever the tests run.
  const date = localDateOf(new Date(Date.now() - DAY));
  const at = (hour: number) => localDayStart(date).getTime() + hour * HOUR;
  const iso = (hour: number) => new Date(at(hour)).toISOString();

  const tablet = async (tenant: string, branchId: string) => {
    const t = await app.get(TerminalsService).createTerminal({ tenantId: tenant, branchId, name: 'Door' });
    return {
      'x-terminal-id-encoded': Buffer.from(t.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(t.secret).toString('base64'),
    };
  };
  const pull = async (query: Record<string, string>, h = headers) =>
    (await request(app.getHttpServer()).get('/api/v1/sync/pull').query(query).set(h).expect(200)).body;
  const fixes = async (memberId: string, h = headers) =>
    (await pull({ others: '', fixes: '' }, h)).fixes.list.filter((f: any) => f.memberId === memberId);
  const correct = async (memberId: string, items: any[], more = {}) =>
    (
      await request(app.getHttpServer())
        .post('/api/v1/admin/hours/corrections')
        .set({ 'x-bypass-auth': 'true', 'x-bypass-user': owner })
        .send({ memberId, date, reason: 'Forgot', items, ...more })
        .expect(201)
    ).body.corrections;
  const person = async () => {
    const user = await prisma.user.create({ data: { firstName: 'Test', lastName: 'Person', role: 'CLIENT', tenantId } });
    await prisma.gymMemberProfile.create({ data: { userId: user.id, tenantId, role: 'GYM_MEMBER', status: 'ACTIVE', primaryBranchId: branch } });
    const uid = `F-${randomUUID()}`;
    await prisma.inventoryCard.create({ data: { uid, allocatedGymId: branch, status: 'ASSIGNED' } });
    await prisma.card.create({ data: { uid, gymId: branch, memberId: user.id, type: 'MONTHLY', active: true } });
    return { memberId: user.id, uid };
  };
  /** Uploaded by the tablet, like a real one. Returns the tablet's id and the server's. */
  const send = async (type: 'TAP' | 'ACTIVITY', who: { memberId: string; uid: string }, hour: number, more = {}) => {
    const id = randomUUID();
    const base = { id, tenantId, branchId: branch, deviceId: 'd', cardUid: who.uid, memberId: who.memberId, deviceWallClockAt: at(hour) };
    const payload = type === 'TAP' ? { ...base, result: 'ALLOW', reason: 'OK', tappedAt: at(hour) } : { ...base, activityId, activityName: 'Lunch', at: at(hour), ...more };
    const event = { id: randomUUID(), type, entityId: id, createdAt: at(hour), deviceCreatedAt: at(hour), payload };
    const res = await request(app.getHttpServer()).post('/api/v1/sync/push').set(headers).send({ events: [event] }).expect(200);
    expect(res.body.rejected).toEqual([]);
    const row = await prisma.event.findFirstOrThrow({ where: { memberId: who.memberId, createdAt: new Date(at(hour)) } });
    return { id, ref: `e:${row.id}` };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    tenantId = (await prisma.tenant.create({ data: { name: 'Fixes', slug: `fixes-${randomUUID()}`, category: 'GYM' as any } })).id;
    branch = (await prisma.branch.create({ data: { tenantId, name: 'Main', isMainBranch: true } })).id;
    otherBranch = (await prisma.branch.create({ data: { tenantId, name: 'Second' } })).id;
    await prisma.user.create({ data: { firstName: 'Olive', lastName: 'Owner', email: owner, role: 'OWNER', tenantId } });
    activityId = (await prisma.activity.create({ data: { tenantId, name: 'Lunch', code: 'lunch', kind: 'CUSTOM' } as any })).id;
    headers = await tablet(tenantId, branch);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('a tap in added on the website', async () => {
    const { memberId } = await person();
    await correct(memberId, [{ action: 'ADD', kind: 'TAP', branchId: branch, at: iso(8) }], { newDay: true });
    expect(await fixes(memberId)).toEqual([
      { id: expect.any(String), kind: 'TAP', memberId, at: at(8), activityId: null, activityCode: null, activityName: null },
    ]);
  });

  it("a moved, a cancelled and a brought back tap, under the tablet's own id", async () => {
    const who = await person();
    const [a, b] = [await send('TAP', who, 9), await send('TAP', who, 17)];
    expect(await fixes(who.memberId)).toEqual([]);
    await correct(who.memberId, [{ action: 'CHANGE', target: a.ref, at: iso(8) }, { action: 'CANCEL', target: b.ref }]);
    const now = async () => Object.fromEntries((await fixes(who.memberId)).map((f: any) => [f.id, f.at]));
    expect(await now()).toEqual({ [a.id]: at(8), [b.id]: null });
    await correct(who.memberId, [{ action: 'CHANGE', target: b.ref, at: iso(17) }]);
    expect(await now()).toEqual({ [a.id]: at(8), [b.id]: at(17) });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: a.ref.slice(2) } })).createdAt.getTime()).toBe(at(9)); // as it was tapped
  });

  it('an added tap that was cancelled again', async () => {
    const { memberId } = await person();
    const [added] = await correct(memberId, [{ action: 'ADD', kind: 'TAP', branchId: branch, at: iso(8) }]);
    await correct(memberId, [{ action: 'CANCEL', target: added.ref }]);
    expect((await fixes(memberId)).map((f: any) => f.at)).toEqual([null]);
  });

  it('activity times, with the name', async () => {
    const who = await person();
    await send('TAP', who, 8);
    const start = await send('ACTIVITY', who, 12, { action: 'START' });
    await correct(who.memberId, [
      { action: 'CHANGE', target: start.ref, at: iso(11) },
      { action: 'ADD', kind: 'ACTIVITY_END', activityId, branchId: branch, at: iso(13) },
    ]);
    const list = await fixes(who.memberId);
    expect(list).toHaveLength(2);
    expect(list).toContainEqual({ id: start.id, kind: 'ACTIVITY_START', memberId: who.memberId, at: at(11), activityId, activityCode: 'lunch', activityName: 'Lunch' });
    expect(list).toContainEqual(expect.objectContaining({ kind: 'ACTIVITY_END', at: at(13), activityId, activityName: 'Lunch' }));
  });

  it('sends the list only when something changed', async () => {
    const { memberId } = await person();
    const { version } = (await pull({ others: '', fixes: '' })).fixes;
    expect((await pull({ others: '', fixes: version })).fixes).toEqual({ version });
    await correct(memberId, [{ action: 'ADD', kind: 'TAP', branchId: branch, at: iso(8) }]);
    const next = (await pull({ others: '', fixes: version })).fixes;
    expect(next.version).not.toBe(version);
    expect(next.list.some((f: any) => f.memberId === memberId)).toBe(true);
  });

  it("never another branch's or another place's, and nothing for tablets that don't ask", async () => {
    const { memberId } = await person();
    await correct(memberId, [{ action: 'ADD', kind: 'TAP', branchId: branch, at: iso(8) }]);
    const stranger = await prisma.tenant.create({ data: { name: 'Other', slug: `other-${randomUUID()}`, category: 'GYM' as any } });
    const strangerBranch = await prisma.branch.create({ data: { tenantId: stranger.id, name: 'Main', isMainBranch: true } });
    for (const h of [await tablet(tenantId, otherBranch), await tablet(stranger.id, strangerBranch.id)]) {
      expect((await pull({ others: '', fixes: '' }, h)).fixes.list).toEqual([]);
    }
    expect(await pull({ others: '' })).not.toHaveProperty('fixes');
    expect(await pull({})).not.toHaveProperty('fixes');
  });

  it('leaves out corrections older than the taps a tablet keeps', async () => {
    const { memberId } = await person();
    const old = new Date(Date.now() - 40 * DAY);
    await prisma.eventCorrection.create({ data: { tenantId, branchId: branch, memberId, date: localDateOf(old), action: 'ADD', kind: 'TAP', newAt: old, reason: 'Old' } });
    expect(await fixes(memberId)).toEqual([]);
  });
});
