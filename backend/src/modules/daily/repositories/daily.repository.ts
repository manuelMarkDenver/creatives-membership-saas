import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { manilaDays } from '../../gym/passes/pass-dates';

@Injectable()
export class DailyRepository {
  constructor(private prisma: PrismaService) {}

  async create(data: Prisma.DailyEntryCreateInput) {
    return this.prisma.dailyEntry.create({ data });
  }

  async findById(id: string) {
    return this.prisma.dailyEntry.findUnique({
      where: { id },
      include: {
        gym: true,
        terminal: true,
      },
    });
  }

  async update(id: string, data: Prisma.DailyEntryUpdateInput) {
    return this.prisma.dailyEntry.update({
      where: { id },
      data,
    });
  }

  /** Walk-ins by the day they happened: a tablet that was offline sends them later. */
  private where(p: {
    gymIds: string[];
    startDate?: string;
    endDate?: string;
  }): Prisma.DailyEntryWhereInput {
    return {
      gymId: { in: p.gymIds },
      ...((p.startDate || p.endDate) && {
        occurredAt: manilaDays(p.startDate, p.endDate),
      }),
    };
  }

  async findMany(params: {
    gymIds: string[];
    startDate?: string;
    endDate?: string;
    status?: 'RECORDED' | 'VOIDED';
    skip?: number;
    take?: number;
  }) {
    const { status, skip, take } = params;
    const where = { ...this.where(params), ...(status && { status }) };
    const [entries, total] = await Promise.all([
      this.prisma.dailyEntry.findMany({
        where,
        include: { gym: true, terminal: true },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      this.prisma.dailyEntry.count({ where }),
    ]);
    return { entries, total };
  }

  async getSummary(params: {
    gymIds: string[];
    startDate?: string;
    endDate?: string;
  }) {
    const groups = await this.prisma.dailyEntry.groupBy({
      by: ['status'],
      where: this.where(params),
      _count: { _all: true },
      _sum: { amount: true },
    });
    const of = (status: 'RECORDED' | 'VOIDED') =>
      groups.find((g) => g.status === status);
    return {
      recordedCount: of('RECORDED')?._count._all ?? 0,
      recordedAmountTotal: of('RECORDED')?._sum.amount ?? 0,
      voidedCount: of('VOIDED')?._count._all ?? 0,
      voidedAmountTotal: of('VOIDED')?._sum.amount ?? 0,
    };
  }
}
