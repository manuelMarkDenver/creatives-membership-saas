/**
 * Photos and avatars on the tap screen: what tablets are told, who gets a picture, and the owner's
 * switch. Storage is a map in memory. Runs against a real Postgres: set DIRECT_URL to a throwaway
 * database with migrations applied.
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

const PNG = Buffer.from('iVBORw0KGgo-not-a-real-face');

describe('Photos and avatars on tablets (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const files = new Map<string, Buffer>();
  let storageDown = false;
  let signed = 0;
  const storage = {
    uploadMemberPhoto: async (id: string, tenantId: string, file: Express.Multer.File) => {
      const path = `${tenantId}/${id}/profile.jpg`;
      files.set(path, file.buffer);
      return { url: `https://photos.test/${path}?signed=old`, path };
    },
    deleteMemberPhoto: async (path: string) => files.delete(path),
    getSignedPhotoUrl: async (path: string) => `https://photos.test/${path}?signed=${++signed}`,
    readMemberPhoto: async (path: string, max: number) => {
      if (storageDown) throw new Error('storage is down');
      const data = files.get(path);
      return data && data.length <= max ? { data, type: 'image/png' } : null;
    },
  };
  const http = () => request(app.getHttpServer());

  async function makePlace() {
    const tenant = await prisma.tenant.create({
      data: {
        name: 'Photo Test', slug: `photo-${randomUUID()}`, category: 'GYM', placeType: 'office',
        billing: { create: newBillingRecord('office') },
      },
    });
    const branch = await prisma.branch.create({ data: { tenantId: tenant.id, name: 'Main', isMainBranch: true } });
    const email = `owner-${randomUUID()}@example.test`;
    await prisma.user.create({
      data: { firstName: 'Test', lastName: 'Owner', email, role: Role.OWNER, tenantId: tenant.id, emailVerified: true, password: await bcrypt.hash('Sample-pass-1', 4) },
    });
    const { token } = (await http().post('/api/v1/auth/login').send({ email, password: 'Sample-pass-1' }).expect(201)).body.data;
    const terminal = await app.get(TerminalsService, { strict: false }).createTerminal({ tenantId: tenant.id, branchId: branch.id, name: 'Desk' });
    const tablet = {
      'x-terminal-id-encoded': Buffer.from(terminal.id).toString('base64'),
      'x-terminal-secret-encoded': Buffer.from(terminal.secret).toString('base64'),
    };
    const web = { authorization: `Bearer ${token}`, 'x-tenant-id': tenant.id };
    const pull = async (cursor?: string) =>
      (await http().get('/api/v1/sync/pull').query(cursor ? { cursor } : {}).set(tablet).expect(200)).body;
    const photos = async (...ids: string[]) =>
      (await http().get('/api/v1/sync/photos').query({ ids: ids.join(',') }).set(tablet).expect(200)).body.photos;
    const add = async (name: string) =>
      (await http().post('/api/v1/gym/members').set(web).send({ firstName: name, lastName: 'Sample', branchId: branch.id }).expect(201)).body.userId as string;
    const upload = (id: string, picture = PNG) =>
      http().post(`/api/v1/gym/users/${id}/photo`).set(web).attach('photo', picture, { filename: 'a.png', contentType: 'image/png' }).expect(201);
    return { id: tenant.id, web, pull, photos, add, upload };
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

  it('a new, changed and removed photo each reach the tablet once', async () => {
    const place = await makePlace();
    const ana = await place.add('Ana');
    const first = await place.pull();
    expect(first.showPhotos).toBe(true);
    expect(first.changes.members).toMatchObject([{ id: ana, photoVersion: null, avatar: null }]);
    expect(await place.photos(ana)).toEqual([]);

    await place.upload(ana);
    const { changes } = await place.pull(first.nextCursor);
    const { photoVersion } = changes.members[0];
    expect(photoVersion).toEqual(expect.any(String));
    expect(await place.photos(ana)).toEqual([
      { memberId: ana, version: photoVersion, type: 'image/png', data: PNG.toString('base64') },
    ]);

    await new Promise((r) => setTimeout(r, 5));
    await place.upload(ana, Buffer.from('another'));
    expect((await place.pull()).changes.members[0].photoVersion).not.toBe(photoVersion);

    await http().delete(`/api/v1/gym/users/${ana}/photo`).set(place.web).expect(200);
    expect((await place.pull()).changes.members[0].photoVersion).toBeNull();
    expect(await place.photos(ana)).toEqual([]);
  });

  it("gives no other place's photos, at most 5 at a time, and none without a tablet's sign-in", async () => {
    const [one, two] = [await makePlace(), await makePlace()];
    const theirs = await two.add('Theirs');
    await two.upload(theirs);
    expect(await one.photos(theirs)).toEqual([]);
    const mine: string[] = [];
    for (let i = 0; i < 6; i++) {
      mine.push(await one.add(`P${i}`));
      await one.upload(mine[i]);
    }
    expect(await one.photos(...mine, theirs)).toHaveLength(5);
    await http().get(`/api/v1/sync/photos?ids=${mine[0]}`).expect(403);
  });

  it('says once that a photo is too big, and leaves out one storage could not give', async () => {
    const place = await makePlace();
    const id = await place.add('Big');
    await place.upload(id, Buffer.alloc(1024 * 1024 + 1));
    expect(await place.photos(id)).toMatchObject([{ memberId: id, data: null, type: null }]);
    storageDown = true;
    expect(await place.photos(id)).toEqual([]);
    storageDown = false;
  });

  it('an avatar is one of ours, reaches the tablet, and can be taken away', async () => {
    const place = await makePlace();
    const id = await place.add('Pan');
    const set = (avatar: unknown) => http().patch(`/api/v1/gym/users/${id}`).set(place.web).send({ avatar });
    await set('panda').expect(200);
    expect((await place.pull()).changes.members[0].avatar).toBe('panda');
    await set('dota').expect(400);
    await set(null).expect(200);
    expect((await place.pull()).changes.members[0].avatar).toBeNull();
  });

  it('the owner can keep photos off the tablets', async () => {
    const place = await makePlace();
    const id = await place.add('Kid');
    await place.upload(id);
    const settings = (body: object) => http().put('/api/v1/tenants/current/settings').set(place.web).send(body).expect(200);
    expect((await settings({ tabletPhotosEnabled: false })).body.tabletPhotosEnabled).toBe(false);
    expect((await place.pull()).showPhotos).toBe(false);
    expect(await place.photos(id)).toEqual([]);
    await settings({ tabletPhotosEnabled: true });
    expect(await place.photos(id)).toHaveLength(1);
  });

  it('place settings change nothing else, whatever is sent', async () => {
    const place = await makePlace();
    const read = () => prisma.tenant.findUniqueOrThrow({ where: { id: place.id }, include: { billing: true } });
    const before = await read();
    await http()
      .put('/api/v1/tenants/current/settings')
      .set(place.web)
      .send({
        placeType: 'home', isDemo: true, freeBranchOverride: 9, crossBranchAccessEnabled: true, name: 'Hacked',
        tabletPhotosEnabled: 'no', billing: { update: { complimentary: true } },
      })
      .expect(200);
    expect({ ...(await read()), updatedAt: 0 }).toEqual({ ...before, updatedAt: 0 });
  });

  it('the people list always has photo addresses that work', async () => {
    const place = await makePlace();
    const id = await place.add('Old');
    await place.upload(id);
    const res = await http().get(`/api/v1/gym/users/tenant/${place.id}?role=CLIENT`).set(place.web).expect(200);
    expect(res.body.find((u: any) => u.id === id).photoUrl).toMatch(/signed=\d+$/);
  });
});
