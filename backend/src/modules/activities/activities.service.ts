import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Activity, ActivityKind } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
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
  updatedAt: string;
}

const ORDER = [{ kind: 'asc' as const }, { sortOrder: 'asc' as const }, { createdAt: 'asc' as const }];

@Injectable()
export class ActivitiesService {
  constructor(private prisma: PrismaService) {}

  private tenantOf(tenantId: string | null): string {
    if (!tenantId) throw new ForbiddenException('User must be associated with a tenant');
    return tenantId;
  }

  /** Defaults (IN, OUT) first, then the custom ones in the owner's order (removed ones as archived). */
  async list(tenantIdOrNull: string | null): Promise<ActivityView[]> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    await ensureDefaultActivities(this.prisma, tenantId);
    const rows = await this.prisma.activity.findMany({ where: { tenantId }, orderBy: ORDER });
    return rows.map(toView);
  }

  async create(tenantIdOrNull: string | null, name: string, createdById: string | null = null): Promise<ActivityView> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    await ensureDefaultActivities(this.prisma, tenantId);
    for (let attempt = 0; ; attempt++) {
      const all = await this.prisma.activity.findMany({
        where: { tenantId },
        select: { code: true, kind: true, name: true, sortOrder: true, archivedAt: true },
      });
      const customs = all.filter((a) => a.kind === 'CUSTOM');
      if (customs.length >= MAX_ACTIVITIES) throw new BadRequestException(`At most ${MAX_ACTIVITIES} activities`);
      this.assertUniqueName(activeNames(all), name);
      const sortOrder = customs.reduce((max, a) => Math.max(max, a.sortOrder), -1) + 1;
      // Removed ones keep their code, so an old report or event never points at a new activity.
      const code = uniqueCode(slugify(name), all.map((a) => a.code));
      try {
        const created = await this.prisma.activity.create({
          data: { tenantId, name, code, kind: 'CUSTOM', sortOrder, createdById },
        });
        return toView(created);
      } catch (e) {
        // Two adds at once picked the same code: pick again.
        if (attempt < 3 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
  }

  async update(tenantIdOrNull: string | null, id: string, patch: { name?: string; archived?: boolean }): Promise<ActivityView> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    const current = await this.find(tenantId, id);
    if (current.kind === 'DEFAULT' && patch.archived !== undefined) {
      throw new BadRequestException(`"${current.name}" is a default and can't be removed`);
    }
    const willBeActive = patch.archived === undefined ? !current.archivedAt : !patch.archived;
    const restoring = !!current.archivedAt && patch.archived === false;
    if (willBeActive && (patch.name !== undefined || restoring)) {
      const name = patch.name ?? current.name;
      if (restoring && patch.name === undefined && (await this.nameTaken(tenantId, id, name))) {
        // The web then asks for a new name and sends it with the restore (rename-and-restore in one step).
        throw new ConflictException({
          statusCode: 409,
          error: 'NAME_TAKEN',
          message: `"${name}" is already in use. Give it a new name to restore it.`,
        });
      }
      await this.assertNameFree(tenantId, id, name);
    }
    const updated = await this.prisma.activity.update({
      where: { id },
      data: {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.archived === undefined ? {} : { archivedAt: patch.archived ? (current.archivedAt ?? new Date()) : null }),
      },
    });
    return toView(updated);
  }

  /** DEFAULT only: back to "IN" / "OUT". */
  async revertToDefault(tenantIdOrNull: string | null, id: string): Promise<ActivityView> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    const current = await this.find(tenantId, id);
    if (current.kind !== 'DEFAULT' || !current.defaultName) {
      throw new BadRequestException('Only IN and OUT have a default name');
    }
    if (current.name === current.defaultName) return toView(current);
    await this.assertNameFree(tenantId, id, current.defaultName);
    return toView(await this.prisma.activity.update({ where: { id }, data: { name: current.defaultName } }));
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

  private async find(tenantId: string, id: string): Promise<Activity> {
    const current = await this.prisma.activity.findFirst({ where: { id, tenantId } });
    if (!current) throw new NotFoundException('Activity not found');
    return current;
  }

  /** True when IN, OUT or an active custom one (other than `id`) has this name (case and spaces ignored). */
  private async nameTaken(tenantId: string, id: string, name: string): Promise<boolean> {
    const others = await this.prisma.activity.findMany({
      where: { tenantId, id: { not: id } },
      select: { kind: true, name: true, archivedAt: true },
    });
    return sameName(activeNames(others), name);
  }

  /** A name must differ from IN, OUT and every active custom one. */
  private async assertNameFree(tenantId: string, id: string, name: string) {
    if (await this.nameTaken(tenantId, id, name)) {
      throw new BadRequestException(`There is already an activity called "${name}"`);
    }
  }

  private assertUniqueName(others: { name: string }[], name: string) {
    if (sameName(others, name)) throw new BadRequestException(`There is already an activity called "${name}"`);
  }
}

function sameName(others: { name: string }[], name: string): boolean {
  const lower = name.trim().toLowerCase();
  return others.some((a) => a.name.trim().toLowerCase() === lower);
}

/** The names a new, renamed or restored one can't take: the defaults and the active (not removed) custom ones. */
function activeNames<T extends { kind: ActivityKind; name: string; archivedAt: Date | null }>(rows: T[]): T[] {
  return rows.filter((a) => a.kind === 'DEFAULT' || !a.archivedAt);
}

function toView(a: Activity): ActivityView {
  return {
    id: a.id,
    code: a.code,
    kind: a.kind,
    name: a.name,
    defaultName: a.defaultName,
    sortOrder: a.sortOrder,
    archived: !!a.archivedAt,
    updatedAt: a.updatedAt.toISOString(),
  };
}
