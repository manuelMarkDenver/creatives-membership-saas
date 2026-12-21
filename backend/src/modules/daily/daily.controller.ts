import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { DailyService } from './daily.service';
import {
  GetDailyEntriesDto,
  VoidEntryDto,
  UnvoidEntryDto,
  DailyEntriesResponseDto,
} from './dto/daily.dto';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import type { User } from '@prisma/client';
import { Roles } from '../../core/auth/decorators/roles.decorator';
import { Role } from '@prisma/client';
import { RBACGuard } from '../../core/guard/rbac.guard';
import { assertSameTenant } from '../../core/guard/tenant-scope';
import { PrismaService } from '../../core/prisma/prisma.service';

@Controller('admin/daily-entries')
@UseGuards(AuthGuard, RBACGuard)
export class DailyController {
  constructor(
    private dailyService: DailyService,
    private prisma: PrismaService,
  ) {}

  @Get()
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  async getEntries(
    @Query() query: GetDailyEntriesDto,
    @GetUser() user: User,
  ): Promise<DailyEntriesResponseDto> {
    const { tenantId, id: userId, role } = user;
    if (!tenantId) {
      throw new BadRequestException('User must be associated with a tenant');
    }

    // Get user's accessible branches
    const userBranches = await this.prisma.gymUserBranch.findMany({
      where: { userId },
      select: { branchId: true },
    });

    const accessibleBranchIds = userBranches.map((ub) => ub.branchId);

    // Determine which branches user can access
    let allBranchIds: string[];

    // OWNER role should see ALL branches of their tenant
    if (role === 'OWNER') {
      const allTenantBranches = await this.prisma.branch.findMany({
        where: { tenantId, deletedAt: null },
        select: { id: true, name: true },
      });
      allBranchIds = allTenantBranches.map((b) => b.id);
    }
    // MANAGER/STAFF with GymUserBranch records
    else if (accessibleBranchIds.length > 0) {
      allBranchIds = accessibleBranchIds;
    }
    // Users without specific branch assignments (fallback)
    else {
      const allTenantBranches = await this.prisma.branch.findMany({
        where: { tenantId, deletedAt: null },
        select: { id: true, name: true },
      });
      allBranchIds = allTenantBranches.map((b) => b.id);
    }

    // If branchId is specified in query, validate it's accessible to user
    let gymIds: string[];
    if (query.branchId && query.branchId !== 'all') {
      // Check if requested branch is accessible to user
      if (!allBranchIds.includes(query.branchId)) {
        throw new NotFoundException('Branch not found');
      }
      gymIds = [query.branchId];
    } else {
      gymIds = allBranchIds;
    }

    if (gymIds.length === 0) {
      // Return empty response if no branches found
      return {
        entries: [],
        summary: {
          recordedCount: 0,
          recordedAmountTotal: 0,
          voidedCount: 0,
          voidedAmountTotal: 0,
        },
        pagination: {
          page: query.page || 1,
          limit: query.limit || 20,
          total: 0,
          totalPages: 0,
        },
      };
    }

    return this.dailyService.getEntries({
      gymIds,
      startDate: query.startDate,
      endDate: query.endDate,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });
  }

  @Post(':id/void')
  @Roles(Role.OWNER, Role.MANAGER)
  async voidEntry(
    @Param('id') id: string,
    @Body() body: VoidEntryDto,
    @GetUser() user: User,
  ) {
    await this.assertEntryAccess(id, user);
    return this.dailyService.voidEntry(id, user.id, body.reason);
  }

  @Post(':id/unvoid')
  @Roles(Role.OWNER, Role.MANAGER)
  async unvoidEntry(
    @Param('id') id: string,
    @Body() body: UnvoidEntryDto,
    @GetUser() user: User,
  ) {
    await this.assertEntryAccess(id, user);
    return this.dailyService.unvoidEntry(id, user.id, body.reason);
  }

  /** Same reach as the list above: the caller's tenant, and a manager's assigned branches if any. */
  private async assertEntryAccess(id: string, user: User) {
    const entry = await this.prisma.dailyEntry.findUnique({
      where: { id },
      select: { gymId: true, gym: { select: { tenantId: true } } },
    });
    assertSameTenant(user, entry?.gym.tenantId, 'Daily entry not found');
    if (user.role === Role.OWNER || user.role === Role.SUPER_ADMIN) return;

    const assigned = await this.prisma.gymUserBranch.findMany({
      where: { userId: user.id },
      select: { branchId: true },
    });
    if (
      assigned.length > 0 &&
      !assigned.some((ub) => ub.branchId === entry?.gymId)
    ) {
      throw new NotFoundException('Daily entry not found');
    }
  }
}
