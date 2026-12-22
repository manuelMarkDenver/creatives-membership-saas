import { Body, Controller, Get, Headers, Post, Query, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { AccountantMay } from '../../core/guard/accountant-access';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { CreateHoursCorrectionsDto, GetHoursQueryDto } from './dto/hours.dto';
import { HoursCorrectionsService } from './hours-corrections.service';
import { HoursService } from './hours.service';
import { localDateOf } from './hours-report';
import { buildPresenceDashboard, presenceRange } from './presence-dashboard';

/**
 * Hours per person per day, built from successful card taps (ACCESS_ALLOW).
 * Scoped to the caller's own tenant (a super admin: the place picked in the menu); managers only see their assigned branches,
 * an accountant sees them all, because pay is for the whole place.
 * Corrections (add / change / cancel a tap or activity time) are made here, on the web only;
 * the tablet never edits. The original taps are never changed.
 */
@Controller('admin/hours')
@AccountantMay()
@UseGuards(AuthGuard, RBACGuard)
export class HoursController {
  constructor(
    private hoursService: HoursService,
    private corrections: HoursCorrectionsService,
  ) {}

  @Get()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  async getHours(
    @Query() query: GetHoursQueryDto,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.hoursService.getHours(
      { id: user.id, role: user.role, tenantId: placeOf(user, picked) },
      query,
    );
  }

  /**
   * Dashboard for places that track who is in (office, home...): in now with their activity,
   * today's first in / last out, this week's hours and missing tap outs. Same data and
   * corrections as the Hours page; managers see only their branches.
   */
  @Get('dashboard')
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  async getDashboard(
    @Query('branchId') branchId: string | undefined,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    const today = localDateOf(new Date());
    const report = await this.hoursService.getHours(
      { id: user.id, role: user.role, tenantId: placeOf(user, picked) },
      { ...presenceRange(today), branchId },
    );
    return buildPresenceDashboard(report, today);
  }

  /** Saves 1-4 corrections for one person's day, with one required reason. All or nothing. */
  @Post('corrections')
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  async createCorrections(
    @Body() body: CreateHoursCorrectionsDto,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return {
      corrections: await this.corrections.create(
        { id: user.id, role: user.role, tenantId: placeOf(user, picked) },
        body,
      ),
    };
  }
}
