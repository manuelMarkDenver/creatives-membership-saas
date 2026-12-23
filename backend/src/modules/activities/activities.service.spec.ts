import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ActivitiesService } from './activities.service';
import { ensureDefaultActivities, slugify, uniqueCode } from './activity-defaults';
import { fakeActivityPrisma } from './activities.fake';

const setup = (seed: Parameters<typeof fakeActivityPrisma>[0] = []) => {
  const fake = fakeActivityPrisma(seed);
  return { ...fake, svc: new ActivitiesService(fake.prisma as any, {} as any) };
};

describe('slugify / uniqueCode', () => {
  it('makes a lowercase dash slug', () => {
    expect(slugify('Coffee break')).toBe('coffee-break');
    expect(slugify('  Field   work!! ')).toBe('field-work');
    expect(slugify('Café 2')).toBe('cafe-2');
    expect(slugify('☕')).toBe('activity');
  });
  it('adds -2, -3 on a clash and never hands out in / out', () => {
    expect(uniqueCode('coffee-break', [])).toBe('coffee-break');
    expect(uniqueCode('coffee-break', ['coffee-break'])).toBe('coffee-break-2');
    expect(uniqueCode('coffee-break', ['coffee-break', 'coffee-break-2'])).toBe('coffee-break-3');
    expect(uniqueCode('in', [])).toBe('in-2');
    expect(uniqueCode('out', [])).toBe('out-2');
  });
});

describe('ensureDefaultActivities', () => {
  it('creates IN and OUT once, however often it runs', async () => {
    const { prisma, rows } = fakeActivityPrisma();
    expect(await ensureDefaultActivities(prisma as any, 't1')).toBe(true);
    expect(await ensureDefaultActivities(prisma as any, 't1')).toBe(false);
    expect(rows.map((r) => [r.code, r.kind, r.name, r.defaultName])).toEqual([
      ['in', 'DEFAULT', 'IN', 'IN'],
      ['out', 'DEFAULT', 'OUT', 'OUT'],
    ]);
  });
  it('fills in only the missing one', async () => {
    const { prisma, rows } = fakeActivityPrisma([{ code: 'in', kind: 'DEFAULT', name: 'Home', defaultName: 'IN' }]);
    await ensureDefaultActivities(prisma as any, 't1');
    expect(rows.map((r) => [r.code, r.name])).toEqual([
      ['in', 'Home'],
      ['out', 'OUT'],
    ]);
  });
});

describe('ActivitiesService', () => {
  it('lists the defaults first, then custom ones; a new tenant gets IN and OUT', async () => {
    const { svc } = setup();
    await svc.create('t1', 'Coffee break', 'user-1');
    const list = await svc.list('t1');
    expect(list.map((a) => [a.code, a.kind, a.name])).toEqual([
      ['in', 'DEFAULT', 'IN'],
      ['out', 'DEFAULT', 'OUT'],
      ['coffee-break', 'CUSTOM', 'Coffee break'],
    ]);
  });

  it('gives a custom one a code from its name, -2 on a clash (removed ones keep theirs), and records who made it', async () => {
    const { svc, rows } = setup();
    const a = await svc.create('t1', 'Coffee break', 'user-1');
    await svc.update('t1', a.id, { archived: true });
    const b = await svc.create('t1', 'coffee break', 'user-2'); // the first is removed, so the name is free
    expect([a.code, b.code]).toEqual(['coffee-break', 'coffee-break-2']);
    expect(rows.find((r) => r.id === b.id)?.createdById).toBe('user-2');
  });

  it('never changes the code on rename', async () => {
    const { svc } = setup();
    const a = await svc.create('t1', 'Sleep', null);
    const renamed = await svc.update('t1', a.id, { name: 'Nap' });
    expect(renamed).toMatchObject({ name: 'Nap', code: 'sleep' });
  });

  it('refuses a custom name equal to the IN / OUT names (current ones, any case)', async () => {
    const { svc } = setup();
    await expect(svc.create('t1', 'in')).rejects.toBeInstanceOf(BadRequestException);
    const [inRow] = await svc.list('t1');
    await svc.update('t1', inRow.id, { name: 'Home' });
    await expect(svc.create('t1', 'home')).rejects.toBeInstanceOf(BadRequestException);
    const custom = await svc.create('t1', 'IN'); // "IN" is free now; its code is not "in"
    expect(custom.code).toBe('in-2');
  });

  it('refuses renaming IN to the OUT name or to an active custom name', async () => {
    const { svc } = setup();
    await svc.create('t1', 'Lunch');
    const [inRow] = await svc.list('t1');
    await expect(svc.update('t1', inRow.id, { name: 'out' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update('t1', inRow.id, { name: 'LUNCH' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('renames a default and reverts it to IN / OUT', async () => {
    const { svc } = setup();
    const [inRow, outRow] = await svc.list('t1');
    expect(await svc.update('t1', outRow.id, { name: 'Away' })).toMatchObject({ name: 'Away', code: 'out', defaultName: 'OUT' });
    expect(await svc.revertToDefault('t1', outRow.id)).toMatchObject({ name: 'OUT' });
    expect(await svc.revertToDefault('t1', inRow.id)).toMatchObject({ name: 'IN' }); // already default: no-op
  });

  it('refuses to revert when a custom one has taken the default name meanwhile', async () => {
    const { svc } = setup();
    const [inRow] = await svc.list('t1');
    await svc.update('t1', inRow.id, { name: 'Home' });
    await svc.create('t1', 'In');
    await expect(svc.revertToDefault('t1', inRow.id)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('never removes a default; revert is for defaults only', async () => {
    const { svc } = setup();
    const [inRow, outRow] = await svc.list('t1');
    await expect(svc.update('t1', inRow.id, { archived: true })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update('t1', outRow.id, { archived: false })).rejects.toBeInstanceOf(BadRequestException);
    const a = await svc.create('t1', 'Lunch');
    await expect(svc.revertToDefault('t1', a.id)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('remove = archive: the row stays (with its code) and restores', async () => {
    const { svc, rows } = setup();
    const a = await svc.create('t1', 'Lunch');
    expect(await svc.update('t1', a.id, { archived: true })).toMatchObject({ archived: true, code: 'lunch' });
    expect(rows.some((r) => r.id === a.id)).toBe(true);
    expect(await svc.update('t1', a.id, { archived: false })).toMatchObject({ archived: false, name: 'Lunch', code: 'lunch' });
  });

  it('restore whose name is now taken: 409 NAME_TAKEN; restore with a new name works in one step', async () => {
    const { svc } = setup();
    const a = await svc.create('t1', 'Lunch');
    await svc.update('t1', a.id, { archived: true });
    const b = await svc.create('t1', 'lunch');
    expect(b.code).toBe('lunch-2'); // the code never clashes: removed rows keep theirs
    const err = await svc.update('t1', a.id, { archived: false }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'NAME_TAKEN' });
    // A new name that is also taken is a plain 400.
    await expect(svc.update('t1', a.id, { archived: false, name: 'LUNCH ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(await svc.update('t1', a.id, { archived: false, name: 'Early lunch' })).toMatchObject({
      archived: false,
      name: 'Early lunch',
      code: 'lunch',
    });
  });

  it('restore is also refused when the name now matches IN / OUT', async () => {
    const { svc } = setup();
    const a = await svc.create('t1', 'Home');
    await svc.update('t1', a.id, { archived: true });
    const [inRow] = await svc.list('t1');
    await svc.update('t1', inRow.id, { name: 'home' });
    await expect(svc.update('t1', a.id, { archived: false })).rejects.toBeInstanceOf(ConflictException);
  });

  it('works only inside the caller tenant', async () => {
    const { svc } = setup();
    const a = await svc.create('t1', 'Lunch');
    await expect(svc.update('t2', a.id, { name: 'X' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.revertToDefault('t2', a.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reorders custom ones only and refuses a default in the list', async () => {
    const { svc } = setup();
    const a = await svc.create('t1', 'A');
    const b = await svc.create('t1', 'B');
    const list = await svc.reorder('t1', [b.id, a.id]);
    expect(list.map((x) => x.name)).toEqual(['IN', 'OUT', 'B', 'A']);
    await expect(svc.reorder('t1', [list[0].id, a.id])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('IN / OUT do not count toward the limit of custom ones', async () => {
    const { svc } = setup();
    for (let i = 0; i < 50; i++) await svc.create('t1', `A${i}`);
    await expect(svc.create('t1', 'one more')).rejects.toBeInstanceOf(BadRequestException);
    expect((await svc.list('t1')).length).toBe(52);
  });
});

describe('staff breaks', () => {
  const at = (placeType: string, seed: Parameters<typeof fakeActivityPrisma>[0] = [], featureOverrides = {}) => {
    const fake = fakeActivityPrisma(seed);
    const prisma = { ...fake.prisma, tenant: { findUnique: async () => ({ placeType, featureOverrides }) } };
    return { rows: fake.rows, svc: new ActivitiesService(prisma as any, {} as any) };
  };

  it('a gym starts with the four, once; the normal list stays as it was', async () => {
    const { svc, rows } = at('gym');
    const list = await svc.listStaffBreaks('t1');
    expect(list.map((b) => [b.code, b.name, b.paid, b.minMinutes, b.maxMinutes, b.archived])).toEqual([
      ['staff-lunch', 'Lunch', false, 60, null, false],
      ['staff-coffee-break', 'Coffee break', true, null, 15, false],
      ['staff-work-outside', 'Work outside', true, null, null, false],
      ['staff-personal-errand', 'Personal errand', false, null, null, false],
    ]);
    await svc.listStaffBreaks('t1');
    expect(rows).toHaveLength(6);
    expect((await svc.list('t1')).map((a) => a.code)).toEqual(['in', 'out']);
  });

  it('an office starts with them removed; a home has none and can add none', async () => {
    expect((await at('office').svc.listStaffBreaks('t1')).map((b) => b.archived)).toEqual([true, true, true, true]);
    const home = at('home');
    expect(await home.svc.listStaffBreaks('t1')).toEqual([]);
    await expect(home.svc.createStaffBreak('t1', { name: 'Lunch' })).rejects.toBeInstanceOf(BadRequestException);
    expect(home.rows).toEqual([]);
  });

  it('a code the place already uses is left alone', async () => {
    const { svc } = at('office', [{ code: 'staff-lunch', name: 'Staff lunch' }]);
    expect((await svc.listStaffBreaks('t1')).map((b) => b.code)).toContain('staff-lunch-2');
    expect((await svc.list('t1')).map((a) => a.code)).toEqual(['in', 'out', 'staff-lunch']);
  });

  it('names are unique inside each list, and IN / OUT count in both', async () => {
    const { svc } = at('gym');
    await svc.listStaffBreaks('t1');
    const lunch = await svc.create('t1', 'Lunch'); // the staff list has one too
    expect(lunch.code).toBe('lunch');
    await expect(svc.createStaffBreak('t1', { name: 'lunch' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.createStaffBreak('t1', { name: 'out' })).rejects.toBeInstanceOf(BadRequestException);
    const nap = await svc.createStaffBreak('t1', { name: 'Nap', paid: false, maxMinutes: 30 });
    expect(nap).toMatchObject({ code: 'staff-nap', paid: false, minMinutes: null, maxMinutes: 30 });
    const [inRow] = await svc.list('t1');
    await expect(svc.update('t1', inRow.id, { name: 'nap' })).rejects.toBeInstanceOf(BadRequestException);
    await svc.update('t1', nap.id, { archived: true });
    await svc.createStaffBreak('t1', { name: 'Nap' });
    await expect(svc.update('t1', nap.id, { archived: false })).rejects.toBeInstanceOf(ConflictException);
  });

  it('changes pay and minutes, for staff breaks only, and never shortest over longest', async () => {
    const { svc } = at('gym');
    const [lunch] = await svc.listStaffBreaks('t1');
    expect(await svc.update('t1', lunch.id, { paid: true, maxMinutes: 90 })).toMatchObject({ paid: true, minMinutes: 60, maxMinutes: 90 });
    await expect(svc.update('t1', lunch.id, { maxMinutes: 45 })).rejects.toBeInstanceOf(BadRequestException);
    expect(await svc.update('t1', lunch.id, { minMinutes: null, maxMinutes: 45 })).toMatchObject({ minMinutes: null, maxMinutes: 45 });
    const normal = await svc.create('t1', 'Yoga');
    await expect(svc.update('t1', normal.id, { paid: false })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('each list has its own limit', async () => {
    const { svc } = at('gym');
    await svc.listStaffBreaks('t1');
    for (let i = 0; i < 50; i++) await svc.create('t1', `A${i}`);
    for (let i = 0; i < 46; i++) await svc.createStaffBreak('t1', { name: `S${i}` });
    await expect(svc.createStaffBreak('t1', { name: 'one more' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('icons and colors', () => {
  const withStorage = (seed: Parameters<typeof fakeActivityPrisma>[0]) => {
    const fake = fakeActivityPrisma(seed);
    const storage = { deleteMemberPhoto: jest.fn(async () => undefined), uploadMemberPhoto: jest.fn(async () => undefined) };
    return { ...fake, storage, svc: new ActivitiesService(fake.prisma as any, storage as any) };
  };

  it('saves and clears them, and leaves the name alone', async () => {
    const { svc } = withStorage([{ id: 'tv', code: 'watch-tv', name: 'Watch TV' }]);
    expect(await svc.update('t1', 'tv', { icon: 'tv', color: 'purple' })).toMatchObject({ name: 'Watch TV', icon: 'tv', color: 'purple' });
    expect(await svc.update('t1', 'tv', { name: 'TV' })).toMatchObject({ icon: 'tv', color: 'purple' });
    expect(await svc.update('t1', 'tv', { icon: null, color: null })).toMatchObject({ icon: null, color: null });
  });

  it('has an icon or a picture, never both', async () => {
    const { svc, rows, storage } = withStorage([{ id: 'tv', code: 'watch-tv', name: 'Watch TV', pictureVersion: 'v1' }]);
    await svc.update('t1', 'tv', { color: 'blue' });
    expect(rows[0].pictureVersion).toBe('v1');
    await svc.update('t1', 'tv', { icon: 'tv' });
    expect(rows[0]).toMatchObject({ icon: 'tv', pictureVersion: null });
    expect(storage.deleteMemberPhoto).toHaveBeenCalledTimes(1);
    await svc.setPicture('t1', 'tv', {} as any);
    expect(rows[0]).toMatchObject({ icon: null, color: 'blue', pictureVersion: expect.any(String) });
  });

  it('is not for IN / OUT, staff breaks or another place', async () => {
    const { svc } = withStorage([
      { id: 'in', code: 'in', kind: 'DEFAULT', name: 'IN' },
      { id: 'lunch', code: 'staff-lunch', name: 'Lunch', forStaff: true },
      { id: 'other', code: 'tv', name: 'TV', tenantId: 't2' },
    ]);
    await expect(svc.update('t1', 'in', { color: 'blue' })).rejects.toThrow(BadRequestException);
    await expect(svc.update('t1', 'lunch', { icon: 'meal' })).rejects.toThrow(BadRequestException);
    await expect(svc.update('t1', 'other', { icon: 'tv' })).rejects.toThrow(NotFoundException);
  });
});
