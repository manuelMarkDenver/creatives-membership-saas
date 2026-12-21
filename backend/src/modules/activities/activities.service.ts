import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';

/** Most activities a place can have (archived ones included). Keeps the tablet menu sane. */
export const MAX_ACTIVITIES = 50;

export interface ActivityView {
  id: string;
  name: string;
  sortOrder: number;
  archived: boolean;
  updatedAt: string;
}

@Injectable()
export class ActivitiesService {
  constructor(private prisma: PrismaService) {}

  private tenantOf(tenantId: string | null): string {
    if (!tenantId) throw new ForbiddenException('User must be associated with a tenant');
    return tenantId;
  }

  async list(tenantIdOrNull: string | null): Promise<ActivityView[]> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    const rows = await this.prisma.activity.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toView);
  }

  async create(tenantIdOrNull: string | null, name: string): Promise<ActivityView> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    const existing = await this.prisma.activity.findMany({ where: { tenantId }, select: { name: true, sortOrder: true, archivedAt: true } });
    if (existing.length >= MAX_ACTIVITIES) throw new BadRequestException(`At most ${MAX_ACTIVITIES} activities`);
    this.assertUniqueName(existing.filter((a) => !a.archivedAt), name);
    const sortOrder = existing.reduce((max, a) => Math.max(max, a.sortOrder), -1) + 1;
    return toView(await this.prisma.activity.create({ data: { tenantId, name, sortOrder } }));
  }

  async update(tenantIdOrNull: string | null, id: string, patch: { name?: string; archived?: boolean }): Promise<ActivityView> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    const current = await this.prisma.activity.findFirst({ where: { id, tenantId } });
    if (!current) throw new NotFoundException('Activity not found');
    const willBeActive = patch.archived === undefined ? !current.archivedAt : !patch.archived;
    if (willBeActive && (patch.name !== undefined || patch.archived === false)) {
      const others = await this.prisma.activity.findMany({
        where: { tenantId, archivedAt: null, id: { not: id } },
        select: { name: true },
      });
      this.assertUniqueName(others, patch.name ?? current.name);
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

  async reorder(tenantIdOrNull: string | null, ids: string[]): Promise<ActivityView[]> {
    const tenantId = this.tenantOf(tenantIdOrNull);
    const rows = await this.prisma.activity.findMany({
      where: { tenantId },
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

  private assertUniqueName(others: { name: string }[], name: string) {
    const lower = name.trim().toLowerCase();
    if (others.some((a) => a.name.trim().toLowerCase() === lower)) {
      throw new BadRequestException(`There is already an activity called "${name}"`);
    }
  }
}

function toView(a: { id: string; name: string; sortOrder: number; archivedAt: Date | null; updatedAt: Date }): ActivityView {
  return { id: a.id, name: a.name, sortOrder: a.sortOrder, archived: !!a.archivedAt, updatedAt: a.updatedAt.toISOString() };
}
