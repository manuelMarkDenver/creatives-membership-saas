import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Caller } from '../access/hours.service';
import { nameOf } from '../official-rates/official-rates.service';
import { todayInManila, type Db } from '../pay/pay-hours';
import { assertPayOpen, assertWholePlace, canReach, personFor, reachOf, workPeople } from './reach';
import { countingOn, FIRST_DAY, readDay, readWeek, scheduleIdOn, type Week } from './schedule-rules';
import type { ChangeScheduleDto, NewScheduleDto, NewVersionDto, PersonScheduleDto, UsualDto, VersionDto } from './work-days.dto';

const MAX_SCHEDULES = 50;
const WITH_VERSIONS = { versions: { orderBy: { startsOn: 'asc' as const } } };
type Schedule = Prisma.WorkScheduleGetPayload<{ include: typeof WITH_VERSIONS }>;
type Use = Prisma.WorkScheduleUseGetPayload<object>;
type Tx = Prisma.TransactionClient;

/** The ones that count today or start later. */
const openUses = (uses: Use[], today: string) => {
  const now = countingOn(uses, today);
  return uses.filter((u) => u === now || u.startsOn > today);
};

/**
 * A place's work schedules and who has which. Nothing here changes a past day by itself: a change counts from
 * the day that was picked, and never inside a locked pay period.
 */
@Injectable()
export class SchedulesService {
  constructor(private prisma: PrismaService) {}

  async overview(caller: Caller, tenantId: string) {
    const today = todayInManila();
    const [reach, rows, uses, people] = await Promise.all([
      reachOf(this.prisma, caller, tenantId),
      this.prisma.workSchedule.findMany({ where: { tenantId }, include: WITH_VERSIONS, orderBy: { createdAt: 'asc' } }),
      this.prisma.workScheduleUse.findMany({ where: { tenantId }, orderBy: { startsOn: 'asc' } }),
      workPeople(this.prisma, tenantId),
    ]);
    const usual = uses.filter((u) => !u.memberId);
    const here = people.filter((p) => !p.deletedAt && !p.flexibleHours && (!p.endedOn || p.endedOn >= today));
    const has = here.map((p) => scheduleIdOn(uses.filter((u) => u.memberId === p.userId), usual, today));
    return {
      today,
      /** May change what the whole place shares. */
      wholePlace: reach.all,
      usualId: countingOn(usual, today)?.scheduleId ?? null,
      /** The usual one, oldest first, also what is planned. */
      usual: usual.map(shapeUse),
      schedules: rows.map((s) => ({
        ...shape(s, today),
        people: has.filter((id) => id === s.id).length,
        canChange: this.mayChange(s.id, uses, people, reach),
      })),
    };
  }

  async add(caller: Caller, tenantId: string, body: NewScheduleDto) {
    const week = readWeek(body.days);
    const from = body.usualFrom === undefined ? null : readDay(body.usualFrom, todayInManila());
    if (from) assertWholePlace(await reachOf(this.prisma, caller, tenantId));
    return this.prisma.$transaction(async (tx) => {
      // Two people adding at once: also keeps the names apart
      await assertPayOpen(tx, tenantId, { from: from ?? '9999-12-31' });
      if ((await tx.workSchedule.count({ where: { tenantId } })) >= MAX_SCHEDULES)
        throw new BadRequestException(`At most ${MAX_SCHEDULES} schedules`);
      await assertNameFree(tx, tenantId, body.name);
      const by = await maker(tx, caller);
      const schedule = await tx.workSchedule.create({
        data: {
          tenantId,
          name: body.name,
          versions: { create: { startsOn: FIRST_DAY, days: json(week), graceMinutes: body.graceMinutes, ...by } },
        },
        include: WITH_VERSIONS,
      });
      if (from) await putUse(tx, { tenantId, memberId: null, scheduleId: schedule.id, followsUsual: false, startsOn: from }, by);
      return shape(schedule, todayInManila());
    });
  }

  async change(caller: Caller, tenantId: string, id: string, body: ChangeScheduleDto) {
    return this.prisma.$transaction(async (tx) => {
      await assertPayOpen(tx, tenantId, { from: '9999-12-31' });
      const schedule = await this.changeable(tx, caller, tenantId, id);
      const stays = body.archived === undefined ? !schedule.archivedAt : !body.archived;
      if (stays && (body.name !== undefined || schedule.archivedAt))
        await assertNameFree(tx, tenantId, body.name ?? schedule.name, id);
      if (body.archived && (await this.isInUse(tx, tenantId, id)))
        throw new ConflictException('Someone still has this schedule. Give them another one first.');
      const saved = await tx.workSchedule.update({
        where: { id },
        data: {
          name: body.name,
          ...(body.archived !== undefined && { archivedAt: body.archived ? (schedule.archivedAt ?? new Date()) : null }),
        },
        include: WITH_VERSIONS,
      });
      return shape(saved, todayInManila());
    });
  }

  /** Other days or times from a day on. The same day again corrects that version. */
  async addVersion(caller: Caller, tenantId: string, id: string, body: NewVersionDto & VersionDto) {
    const week = readWeek(body.days);
    const startsOn = readDay(body.startsOn, todayInManila());
    return this.prisma.$transaction(async (tx) => {
      const isUsed = await tx.workScheduleUse.count({ where: { tenantId, scheduleId: id } });
      await assertPayOpen(tx, tenantId, { from: isUsed ? startsOn : '9999-12-31' });
      await this.changeable(tx, caller, tenantId, id);
      const data = { days: json(week), graceMinutes: body.graceMinutes, ...(await maker(tx, caller)) };
      await tx.workScheduleVersion.upsert({
        where: { scheduleId_startsOn: { scheduleId: id, startsOn } },
        create: { scheduleId: id, startsOn, ...data },
        update: data,
      });
      return shape(await this.one(tx, tenantId, id), todayInManila());
    });
  }

  /** Only a planned one: days that have been keep the times they had. */
  async removeVersion(caller: Caller, tenantId: string, id: string, versionId: string) {
    return this.prisma.$transaction(async (tx) => {
      const today = todayInManila();
      const version = (await this.changeable(tx, caller, tenantId, id)).versions.find((v) => v.id === versionId);
      if (!version) throw new NotFoundException('This change is no longer here');
      if (version.startsOn <= today) throw new BadRequestException('It has started already. Change it from a day on instead.');
      await assertPayOpen(tx, tenantId, { from: version.startsOn });
      await tx.workScheduleVersion.delete({ where: { id: versionId } });
      return shape(await this.one(tx, tenantId, id), today);
    });
  }

  async setUsual(caller: Caller, tenantId: string, body: UsualDto) {
    assertWholePlace(await reachOf(this.prisma, caller, tenantId));
    const startsOn = readDay(body.startsOn, todayInManila());
    await this.prisma.$transaction(async (tx) => {
      await assertPayOpen(tx, tenantId, { from: startsOn });
      if (body.scheduleId) await this.usable(tx, tenantId, body.scheduleId);
      await putUse(tx, { tenantId, memberId: null, scheduleId: body.scheduleId, followsUsual: false, startsOn }, await maker(tx, caller));
    });
    return this.overview(caller, tenantId);
  }

  async person(caller: Caller, tenantId: string, memberId: string) {
    const person = await personFor(this.prisma, tenantId, await reachOf(this.prisma, caller, tenantId), memberId);
    const today = todayInManila();
    const [rows, uses] = await Promise.all([
      this.prisma.workSchedule.findMany({ where: { tenantId }, include: WITH_VERSIONS, orderBy: { createdAt: 'asc' } }),
      this.prisma.workScheduleUse.findMany({
        where: { tenantId, OR: [{ memberId }, { memberId: null }] },
        orderBy: { startsOn: 'asc' },
      }),
    ]);
    const own = uses.filter((u) => u.memberId);
    const usual = uses.filter((u) => !u.memberId);
    const mine = countingOn(own, today);
    return {
      today,
      flexible: person.flexibleHours,
      scheduleId: scheduleIdOn(own, usual, today),
      isUsual: !mine || mine.followsUsual,
      usualId: countingOn(usual, today)?.scheduleId ?? null,
      /** Their own ones, oldest first, also what is planned. */
      uses: own.map(shapeUse),
      schedules: rows.map((s) => shape(s, today)),
    };
  }

  async setPerson(caller: Caller, tenantId: string, memberId: string, body: PersonScheduleDto) {
    const startsOn = readDay(body.startsOn, todayInManila());
    const followsUsual = !!body.followsUsual;
    if (followsUsual && body.scheduleId) throw new BadRequestException('Pick a schedule or the usual one, not both');
    await personFor(this.prisma, tenantId, await reachOf(this.prisma, caller, tenantId), memberId);
    await this.prisma.$transaction(async (tx) => {
      await assertPayOpen(tx, tenantId, { from: startsOn, memberIds: [memberId] });
      if (body.scheduleId) await this.usable(tx, tenantId, body.scheduleId);
      await putUse(tx, { tenantId, memberId, scheduleId: body.scheduleId, followsUsual, startsOn }, await maker(tx, caller));
    });
    return this.person(caller, tenantId, memberId);
  }

  /** Takes back a planned change of the usual schedule or of someone's own. */
  async removeUse(caller: Caller, tenantId: string, id: string) {
    const use = await this.prisma.workScheduleUse.findFirst({ where: { id, tenantId } });
    if (!use) throw new NotFoundException('This change is no longer here');
    const reach = await reachOf(this.prisma, caller, tenantId);
    if (use.memberId) await personFor(this.prisma, tenantId, reach, use.memberId);
    else assertWholePlace(reach);
    if (use.startsOn <= todayInManila())
      throw new BadRequestException('It has started already. Pick another schedule from a day on instead.');
    await this.prisma.$transaction(async (tx) => {
      await assertPayOpen(tx, tenantId, { from: use.startsOn, ...(use.memberId && { memberIds: [use.memberId] }) });
      await tx.workScheduleUse.deleteMany({ where: { id, tenantId } });
    });
    return { removed: true };
  }

  private async one(db: Db, tenantId: string, id: string): Promise<Schedule> {
    const schedule = await db.workSchedule.findFirst({ where: { id, tenantId }, include: WITH_VERSIONS });
    if (!schedule) throw new NotFoundException('Schedule not found');
    return schedule;
  }

  private async usable(db: Db, tenantId: string, id: string) {
    if ((await this.one(db, tenantId, id)).archivedAt) throw new BadRequestException('That schedule was removed');
  }

  private async changeable(tx: Tx, caller: Caller, tenantId: string, id: string): Promise<Schedule> {
    const schedule = await this.one(tx, tenantId, id);
    const [reach, uses, people] = await Promise.all([
      reachOf(tx, caller, tenantId),
      tx.workScheduleUse.findMany({ where: { tenantId, scheduleId: id } }),
      workPeople(tx, tenantId),
    ]);
    if (!this.mayChange(id, uses, people, reach))
      throw new ForbiddenException('Access denied: people at branches you do not have use this schedule too. Make a new one, or ask the owner.');
    return schedule;
  }

  /** A manager of some branches: only what nobody at the others has, or had. */
  private mayChange(id: string, uses: Use[], people: Awaited<ReturnType<typeof workPeople>>, reach: Awaited<ReturnType<typeof reachOf>>) {
    if (reach.all) return true;
    const home = new Map(people.map((p) => [p.userId, p.primaryBranchId]));
    return uses.filter((u) => u.scheduleId === id).every((u) => !!u.memberId && canReach(reach, home.get(u.memberId) ?? null));
  }

  private async isInUse(tx: Tx, tenantId: string, id: string) {
    const today = todayInManila();
    const [uses, people] = await Promise.all([
      tx.workScheduleUse.findMany({ where: { tenantId } }),
      workPeople(tx, tenantId),
    ]);
    const here = people.filter((p) => !p.deletedAt && (!p.endedOn || p.endedOn >= today)).map((p) => p.userId);
    return [null, ...here].some((who) => openUses(uses.filter((u) => u.memberId === who), today).some((u) => u.scheduleId === id));
  }
}

const json = (week: Week) => week as unknown as Prisma.InputJsonArray;
const maker = async (tx: Tx, caller: Caller) => ({ createdById: caller.id, createdByName: await nameOf(tx, caller.id) });

const shapeUse = (u: Use) => ({
  id: u.id,
  startsOn: u.startsOn,
  scheduleId: u.scheduleId,
  followsUsual: u.followsUsual,
  by: u.createdByName,
});

function shape(s: Schedule, today: string) {
  const versions = s.versions.map((v) => ({
    id: v.id,
    /** Null = from the start. */
    from: v.startsOn === FIRST_DAY ? null : v.startsOn,
    days: v.days as unknown as Week,
    graceMinutes: v.graceMinutes,
    by: v.createdByName,
    startsOn: v.startsOn,
  }));
  const now = countingOn(versions, today);
  return { id: s.id, name: s.name, archived: !!s.archivedAt, now, versions };
}

/** One use per person (or place) and day: the same day again replaces it. Runs under holdForLocking. */
async function putUse(
  tx: Tx,
  use: { tenantId: string; memberId: string | null; scheduleId: string | null; followsUsual: boolean; startsOn: string },
  by: { createdById: string; createdByName: string },
) {
  const { tenantId, memberId, startsOn } = use;
  await tx.workScheduleUse.deleteMany({ where: { tenantId, memberId, startsOn } });
  await tx.workScheduleUse.create({ data: { ...use, ...by } });
}

async function assertNameFree(tx: Tx, tenantId: string, name: string, butId?: string) {
  const taken = await tx.workSchedule.count({
    where: { tenantId, archivedAt: null, name: { equals: name, mode: 'insensitive' }, ...(butId && { id: { not: butId } }) },
  });
  if (taken) throw new BadRequestException(`There is already a schedule called "${name}"`);
}
