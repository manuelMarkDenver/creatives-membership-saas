/**
 * Activities changed on the tablet (offline, sent later) and their pictures. Storage is a map in
 * memory. Runs against a real Postgres: set DIRECT_URL to a throwaway database with migrations applied.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma/prisma.service';
import { STORAGE_PROVIDER } from '../src/core/storage/storage.module';
import { TerminalsService } from '../src/modules/access/terminals.service';
import { newBillingRecord } from '../src/modules/billing/billing-records';

const PNG = Buffer.from('iVBORw0KGgo-not-a-real-picture');

describe('Activities from the tablet, and their pictures (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const files = new Map<string, Buffer>();
  const storage = {
    uploadMemberPhoto: async (id: string, tenantId: string, file: Express.Multer.File) => {
      const path = `${tenantId}/${id}/profile.jpg`;
      files.set(path, file.buffer);
      return { url: `https://photos.test/${path}`, path };
    },
    deleteMemberPhoto: async (path: string) => files.delete(path),
    getSignedPhotoUrl: async (path: string) => `https://photos.test/${path}?signed=1`,
    readMemberPhoto: async (path: string) => {
      const data = files.get(path);
      return data ? { data, type: 'image/png' } : null;
    },
  };
  const http = () => request(app.getHttpServer());

  async function makePlace() {
    const tenant = await prisma.tenant.create({
      data: {
        name: 'Activity Test', slug: `act-${randomUUID()}`, category: 'GYM', placeType: 'office',
        billing: { create: newBillingRecord('office') },
      },
    });
    const branch = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Main', isMainBranch: true } });
    const person = async (role: Role) =>
      prisma.user.create({
        data: {
          firstName: 'Test', lastName: role, email: `${role.toLowerCase()}-${randomUUID()}@example.test`, role,
          tenantId: tenant.id, emailVerified: true, password: await bcrypt.hash('Sample-pass-1', 4),
        },
      });
    const [owner, manager, staff] = [await person(Role.OWNER), await person(Role.MANAGER), await person(Role.STAFF)];
    const signIn = async (email: string) => ({
      authorization: `Bearer ${(await http().post('/api/v1/auth/login').send({ email, password: 'Sample-pass-1' }).expect(201)).body.data.token}`,
      'x-tenant-id': tenant.id,
    });
    const terminal = await app.get(TerminalsService, { strict: false }).createTerminal({ tenantId: tenant.id, branchId: branch.id, name: 'Desk' });
    const tablet = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    };
    const event = (type: string, payload: Record<string, unknown>) => ({
      id: randomUUID(), type, entityId: String(payload.id), createdAt: Date.now(), deviceCreatedAt: Date.now(), payload,
    });
    const push = async (...events: object[]) =>
      (await http().post('/api/v1/sync/push').set(tablet).send({ events }).expect(200)).body;
    const pull = async () => (await http().get('/api/v1/sync/pull').set(tablet).expect(200)).body.changes;
    const web = await signIn(owner.email);
    return { id: tenant.id, branchId: branch.id, owner, manager, staff, web, signIn, tablet, event, push, pull };
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(STORAGE_PROVIDER).useValue(storage).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
  }, 60000);
  afterAll(() => app.close());

  it('adds, renames, removes and brings back, in the order they were made, and only once', async () => {
    const p = await makePlace();
    const id = randomUUID();
    const save = (more: object) => p.event('ACTIVITY_SAVED', { id, isNew: false, staffId: p.manager.id, ...more });
    const add = save({ isNew: true, name: ' Lunch ' });
    const all = [add, save({ name: 'Long lunch' }), save({ archived: true })];
    expect((await p.push(...all)).accepted).toHaveLength(3);
    expect((await p.pull()).activities).toMatchObject([{ id, code: 'lunch', name: 'Long lunch', archived: true, pictureVersion: null }]);
    expect((await p.push(add)).accepted).toEqual([add.id]); // sent twice: nothing happens
    await p.push(save({ archived: false }));
    expect((await p.pull()).activities).toMatchObject([{ id, name: 'Long lunch', archived: false }]);
    expect(await prisma.activity.findUnique({ where: { id } })).toMatchObject({ createdById: p.manager.id });
  });

  it('a place with activities switched off sends no buttons, and keeps them for later', async () => {
    const p = await makePlace();
    await http().post('/api/v1/admin/activities').set(p.web).send({ name: 'Lunch' }).expect(201);
    const type = (placeType: string) => prisma.tenant.update({ where: { id: p.id }, data: { placeType } });
    await type('gym');
    expect((await p.pull()).activities).toEqual([]);
    expect((await p.pull()).activityDefaults).toHaveLength(2);
    await type('office');
    expect((await p.pull()).activities).toHaveLength(1);
  });

  it('refuses staff, other places, IN and OUT, a name in use and nonsense, and the rest still goes through', async () => {
    const [p, other] = [await makePlace(), await makePlace()];
    const theirs = (await http().post('/api/v1/admin/activities').set(other.web).send({ name: 'Theirs' }).expect(201)).body.id;
    const inId = (await http().get('/api/v1/admin/activities').set(p.web).expect(200)).body[0].id;
    await http().post('/api/v1/admin/activities').set(p.web).send({ name: 'Lunch' }).expect(201);
    const by = (staffId: unknown, more: object) => p.event('ACTIVITY_SAVED', { id: randomUUID(), isNew: true, name: 'New', staffId, ...more });
    const bad = [
      by(p.staff.id, {}),
      by(other.owner.id, {}),
      by(undefined, {}),
      by(p.owner.id, { id: theirs, isNew: false, name: 'Mine now' }),
      by(p.owner.id, { id: theirs, name: 'Taken id' }),
      by(p.owner.id, { id: inId, isNew: false, name: 'Hello' }),
      by(p.owner.id, { name: 'lunch' }),
      by(p.owner.id, { name: 'x'.repeat(41) }),
      by(p.owner.id, { name: '  ' }),
      by(p.owner.id, { isNew: false, name: undefined }),
      by(p.owner.id, { archived: 'yes' }),
      by(p.owner.id, { id: inId, isNew: false, name: undefined, color: 'blue' }),
      by(p.owner.id, { icon: 'not-an-icon' }),
      by(p.owner.id, { color: '#ff0000' }),
      by(p.owner.id, { picture: 'v1' }),
    ];
    const good = by(p.owner.id, { name: 'Meeting' });
    const res = await p.push(...bad, good);
    expect(res.rejected.map((r: any) => r.id)).toEqual(bad.map((e) => e.id));
    expect(res.accepted).toEqual([good.id]);
    expect((await p.pull()).activities.map((a: any) => a.name)).toEqual(['Lunch', 'Meeting']);
    expect((await other.pull()).activities.map((a: any) => a.name)).toEqual(['Theirs']);
  });

  it('time spent on one that was refused for its name counts on the one the place has', async () => {
    const p = await makePlace();
    const lunch = (await http().post('/api/v1/admin/activities').set(p.web).send({ name: 'Lunch' }).expect(201)).body.id;
    const ana = (await http().post('/api/v1/gym/members').set(p.web).send({ firstName: 'Ana', lastName: 'Sample', branchId: p.branchId }).expect(201)).body.userId;
    const id = randomUUID();
    const res = await p.push(
      p.event('ACTIVITY_SAVED', { id, isNew: true, name: 'lunch', staffId: p.owner.id }),
      p.event('ACTIVITY', { id: randomUUID(), branchId: p.branchId, cardUid: 'SAMPLE1', memberId: ana, activityId: id, activityName: 'lunch', action: 'START', at: Date.now() }),
    );
    expect(res).toMatchObject({ accepted: [expect.any(String)], rejected: [{ message: expect.stringContaining('already') }] });
    expect((await prisma.event.findFirst({ where: { memberId: ana, type: 'ACTIVITY_START' } }))?.meta).toMatchObject({ activityId: lunch });
  });

  it('a picture reaches the website and the tablet, changes, and goes away', async () => {
    const [p, other] = [await makePlace(), await makePlace()];
    const id = (await http().post('/api/v1/admin/activities').set(p.web).send({ name: 'Game' }).expect(201)).body.id;
    const url = `/api/v1/admin/activities/${id}/picture`;
    const send = (who: object, picture = PNG, contentType = 'image/png') =>
      http().post(url).set(who).attach('picture', picture, { filename: 'a.png', contentType });
    const ask = async (place: typeof p) =>
      (await http().get('/api/v1/sync/activity-pictures').query({ ids: id }).set(place.tablet).expect(200)).body.pictures;

    expect(await ask(p)).toEqual([]);
    await send(await p.signIn(p.staff.email)).expect(403);
    await send(other.web).expect(404);
    await send(p.web, PNG, 'image/svg+xml').expect(400);
    await send(p.web, Buffer.alloc(1024 * 1024 + 1)).expect(413);
    expect((await send(p.web).expect(201)).body.pictureUrl).toContain('signed');

    const version = (await p.pull()).activities[0].pictureVersion;
    expect(await ask(p)).toEqual([{ activityId: id, version, type: 'image/png', data: PNG.toString('base64') }]);
    expect(await ask(other)).toEqual([]);
    await http().get(`/api/v1/sync/activity-pictures?ids=${id}`).expect(403);

    await http().delete(url).set(other.web).expect(404);
    expect((await http().delete(url).set(p.web).expect(200)).body.pictureUrl).toBeNull();
    expect((await p.pull()).activities[0].pictureVersion).toBeNull();
    expect(files.size).toBe(0);
    const inId = (await http().get('/api/v1/admin/activities').set(p.web)).body[0].id;
    await http().post(`/api/v1/admin/activities/${inId}/picture`).set(p.web).attach('picture', PNG, { filename: 'a.png', contentType: 'image/png' }).expect(400);
  });

  it('an icon and a color reach the tablet; an icon and a picture replace each other', async () => {
    const p = await makePlace();
    const { id } = (await http().post('/api/v1/admin/activities').set(p.web).send({ name: 'Watch TV' }).expect(201)).body;
    const patch = (body: object) => http().patch(`/api/v1/admin/activities/${id}`).set(p.web).send(body);
    const picture = () =>
      http().post(`/api/v1/admin/activities/${id}/picture`).set(p.web).attach('picture', PNG, { filename: 'a.png', contentType: 'image/png' });

    await picture().expect(201);
    expect((await patch({ icon: 'tv', color: 'purple' }).expect(200)).body).toMatchObject({ icon: 'tv', color: 'purple', pictureUrl: null });
    expect((await p.pull()).activities[0]).toMatchObject({ icon: 'tv', color: 'purple', pictureVersion: null });
    await picture().expect(201);
    expect((await p.pull()).activities[0]).toMatchObject({ icon: null, color: 'purple', pictureVersion: expect.any(String) });
    await patch({ icon: 'not-an-icon' }).expect(400);
    await patch({ color: '#ff0000' }).expect(400);
    expect((await patch({ color: null }).expect(200)).body.color).toBeNull();
  });

  it('an icon and a color picked on the tablet reach the website, and take a picture away', async () => {
    const p = await makePlace();
    const { id } = (await http().post('/api/v1/admin/activities').set(p.web).send({ name: 'Watch TV' }).expect(201)).body;
    const save = (more: object) => p.event('ACTIVITY_SAVED', { id, isNew: false, staffId: p.manager.id, ...more });
    const onWeb = async () => (await http().get('/api/v1/admin/activities').set(p.web).expect(200)).body.find((a: any) => a.id === id);
    const picture = () =>
      http().post(`/api/v1/admin/activities/${id}/picture`).set(p.web).attach('picture', PNG, { filename: 'a.png', contentType: 'image/png' }).expect(201);

    await picture();
    expect((await p.push(save({ color: 'blue' }))).rejected).toEqual([]);
    expect(await onWeb()).toMatchObject({ name: 'Watch TV', color: 'blue', icon: null, pictureUrl: expect.any(String) });
    await p.push(save({ icon: 'tv' }));
    expect(await onWeb()).toMatchObject({ color: 'blue', icon: 'tv', pictureUrl: null });
    await picture();
    await p.push(save({ picture: null }), save({ color: null }));
    expect(await onWeb()).toMatchObject({ color: null, icon: null, pictureUrl: null });
    expect((await p.push(p.event('ACTIVITY_SAVED', { id, isNew: false, staffId: p.staff.id, icon: 'tv' }))).rejected).toHaveLength(1);
  });
});
