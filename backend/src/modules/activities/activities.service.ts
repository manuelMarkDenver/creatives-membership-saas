import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Activity, ActivityKind, PrismaClient } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { STORAGE_PROVIDER } from '../../core/storage/storage.module';
import type { StorageProvider } from '../../core/storage/storage-provider.interface';
import { ensureDefaultActivities, slugify, uniqueCode } from './activity-defaults';

/** Most custom activities a place can have (removed ones included). Keeps the tablet menu sane. */
export const MAX_ACTIVITIES = 50;

export interface ActivityView {
  id: string;
  /** Stable slug made at creation ("coffee-break"); never changes on rename. "in" / "out" for the defaults. */
  code: string;
  kind: ActivityKind;
  name: string;
  /** DEFAULT only: the name "Revert to default" restores. */
  defaultName: string | null;
  sortOrder: number;
  archived: boolean;
  /** Address of its picture, good for a few days. Null = no picture. */
  pictureUrl: string | null;
  updatedAt: string;
}

type Db = Pick<PrismaClient, 'activity'>;

/** Pictures share the private photo storage. No person's id starts with "activity-". */
const storageName = (id: string) => `activity-${id}`;
export const picturePath = (tenantId: string, id: string) => `${tenantId}/${storageName(id)}/profile.jpg`;

const ORDER = [{ kind: 'asc' as const }, { sortOrder: 'asc' as const }, { createdAt: 'asc' as const }];

@Injectable()
export class ActivitiesService {
  constructor(
    private prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private storage: StorageProvider,
  ) {}

  private tenantOf(tenantId: string | null): string {
    if (!tenantId) throw new ForbiddenException('User must be associated with a tenant');
    return tenantId;
  }

  /** Defaults (IN, OUT) first, then the custom ones in the owner's order (removed ones as archived). */
  async list(tenantIdOrNull: string | null): Promise<ActivityView[]> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    await ensureDefaultActivities(this.prisma, tenantId);
    const rows = await this.prisma.activity.findMany({ where: { tenantId }, orderBy: ORDER });
    return Promise.all(rows.map((a) => this.view(a)));
  }

  async create(tenantIdOrNull: string | null, name: string, createdById: string | null = null): Promise<ActivityView> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.view(await createActivity(this.prisma, tenantId, name, createdById));
      } catch (e) {
        // Two adds at once picked the same code: pick again.
        if (attempt < 3 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
  }

  async update(tenantIdOrNull: string | null, id: string, patch: ActivityPatch): Promise<ActivityView> {
    return this.view(await updateActivity(this.prisma, this.tenantOf(tenantIdOrNull), id, patch));
  }

  async setPicture(tenantId: string, id: string, file: Express.Multer.File): Promise<ActivityView> {
    await this.customOne(tenantId, id);
    await this.storage.uploadMemberPhoto(storageName(id), tenantId, file);
    // Tablets ask for the picture again when this changes.
    const pictureVersion = Date.now().toString(36);
    return this.view(await this.prisma.activity.update({ where: { id }, data: { pictureVersion } }));
  }

  async removePicture(tenantId: string, id: string): Promise<ActivityView> {
    await this.customOne(tenantId, id);
    const updated = await this.prisma.activity.update({ where: { id }, data: { pictureVersion: null } });
    await this.storage.deleteMemberPhoto(picturePath(tenantId, id));
    return this.view(updated);
  }

  private async customOne(tenantId: string, id: string) {
    const current = await findActivity(this.prisma, tenantId, id);
    if (current.kind === 'DEFAULT') throw new BadRequestException(`"${current.name}" has no button, so no picture`);
  }

  private async view(a: Activity): Promise<ActivityView> {
    let pictureUrl: string | null = null;
    if (a.pictureVersion) {
      // A storage problem must not hide the list.
      pictureUrl = (await this.storage.getSignedPhotoUrl?.(picturePath(a.tenantId, a.id)).catch(() => null)) ?? null;
    }
    return {
      id: a.id,
      code: a.code,
      kind: a.kind,
      name: a.name,
      defaultName: a.defaultName,
      sortOrder: a.sortOrder,
      archived: !!a.archivedAt,
      pictureUrl,
      updatedAt: a.updatedAt.toISOString(),
    };
  }

  /** DEFAULT only: back to "IN" / "OUT". */
  async revertToDefault(tenantIdOrNull: string | null, id: string): Promise<ActivityView> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    const current = await findActivity(this.prisma, tenantId, id);
    if (current.kind !== 'DEFAULT' || !current.defaultName) {
      throw new BadRequestException('Only IN and OUT have a default name');
    }
    if (current.name === current.defaultName) return this.view(current);
    await assertNameFree(this.prisma, tenantId, id, current.defaultName);
    return this.view(await this.prisma.activity.update({ where: { id }, data: { name: current.defaultName } }));
  }

  /** Custom ones only; the defaults have no place in the menu order. */
  async reorder(tenantIdOrNull: string | null, ids: string[]): Promise<ActivityView[]> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    const rows = await this.prisma.activity.findMany({
      where: { tenantId, kind: 'CUSTOM' },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    const known = new Set(rows.map((r) => r.id));
    const listed = [...new Set(ids)].filter((id) => known.has(id));
    if (listed.length !== new Set(ids).size) throw new BadRequestException('Unknown activity in the list');
    const order = [...listed, ...rows.map((r) => r.id).filter((id) => !listed.includes(id))];
    await this.prisma.$transaction(
      order.map((id, i) => this.prisma.activity.update({ where: { id }, data: { sortOrder: i } })),
    );
    return this.list(tenantId);
  }
}

// The rules, for the website (above) and for changes made on a tablet (sync-push.service.ts, inside its transaction).

export type ActivityPatch = { name?: string; archived?: boolean };

/** `id`: made by the tablet. Throws P2002 when another add took the same code at the same moment. */
export async function createActivity(
  db: Db,
  tenantId: string,
  name: string,
  createdById: string | null,
  id?: string,
): Promise<Activity> {
  await ensureDefaultActivities(db, tenantId);
  const all = await db.activity.findMany({
    where: { tenantId },
    select: { code: true, kind: true, name: true, sortOrder: true, archivedAt: true },
  });
  const customs = all.filter((a) => a.kind === 'CUSTOM');
  if (customs.length >= MAX_ACTIVITIES) throw new BadRequestException(`At most ${MAX_ACTIVITIES} activities`);
  if (sameName(activeNames(all), name)) throw nameInUse(name);
  const sortOrder = customs.reduce((max, a) => Math.max(max, a.sortOrder), -1) + 1;
  // Removed ones keep their code, so an old report or event never points at a new activity.
  const code = uniqueCode(slugify(name), all.map((a) => a.code));
  return db.activity.create({
    data: { ...(id ? { id } : {}), tenantId, name, code, kind: 'CUSTOM', sortOrder, createdById },
  });
}

export async function updateActivity(db: Db, tenantId: string, id: string, patch: ActivityPatch): Promise<Activity> {
  const current = await findActivity(db, tenantId, id);
  if (current.kind === 'DEFAULT' && patch.archived !== undefined) {
    throw new BadRequestException(`"${current.name}" is a default and can't be removed`);
  }
  const willBeActive = patch.archived === undefined ? !current.archivedAt : !patch.archived;
  const restoring = !!current.archivedAt && patch.archived === false;
  if (willBeActive && (patch.name !== undefined || restoring)) {
    const name = patch.name ?? current.name;
    if (restoring && patch.name === undefined && (await nameTaken(db, tenantId, id, name))) {
      // The web then asks for a new name and sends it with the restore (rename-and-restore in one step).
      throw new ConflictException({
        statusCode: 409,
        error: 'NAME_TAKEN',
        message: `"${name}" is already in use. Give it a new name to restore it.`,
      });
    }
    await assertNameFree(db, tenantId, id, name);
  }
  return db.activity.update({
    where: { id },
    data: {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.archived === undefined ? {} : { archivedAt: patch.archived ? (current.archivedAt ?? new Date()) : null }),
    },
  });
}

async function findActivity(db: Db, tenantId: string, id: string): Promise<Activity> {
  const current = await db.activity.findFirst({ where: { id, tenantId } });
  if (!current) throw new NotFoundException('Activity not found');
  return current;
}

/** True when IN, OUT or an active custom one (other than `id`) has this name (case and spaces ignored). */
async function nameTaken(db: Db, tenantId: string, id: string, name: string): Promise<boolean> {
  const others = await db.activity.findMany({
    where: { tenantId, id: { not: id } },
    select: { kind: true, name: true, archivedAt: true },
  });
  return sameName(activeNames(others), name);
}

/** A name must differ from IN, OUT and every active custom one. */
async function assertNameFree(db: Db, tenantId: string, id: string, name: string) {
  if (await nameTaken(db, tenantId, id, name)) throw nameInUse(name);
}

const nameInUse = (name: string) => new BadRequestException(`There is already an activity called "${name}"`);

function sameName(others: { name: string }[], name: string): boolean {
  const lower = name.trim().toLowerCase();
  return others.some((a) => a.name.trim().toLowerCase() === lower);
}

/** The names a new, renamed or restored one can't take: the defaults and the active (not removed) custom ones. */
function activeNames<T extends { kind: ActivityKind; name: string; archivedAt: Date | null }>(rows: T[]): T[] {
  return rows.filter((a) => a.kind === 'DEFAULT' || !a.archivedAt);
}
