import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { CreateHoursCorrectionsDto, GetHoursQueryDto } from './dto/hours.dto';
import { HoursCorrectionsService } from './hours-corrections.service';
import { HoursService } from './hours.service';

/**
 * Hours per person per day, built from successful card taps (ACCESS_ALLOW).
 * Scoped to the caller's own tenant; managers only see their assigned branches.
 * Corrections (add / change / cancel a tap or activity time) are made here, on the web only;
 * the tablet never edits. The original taps are never changed.
 */
@Controller('admin/hours')
@UseGuards(AuthGuard, RBACGuard)
export class HoursController {
  constructor(
    private hoursService: HoursService,
    private corrections: HoursCorrectionsService,
  ) {}

  @Get()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  async getHours(@Query() query: GetHoursQueryDto, @GetUser() user: User) {
    return this.hoursService.getHours(
      { id: user.id, role: user.role, tenantId: user.tenantId },
      query,
    );
  }

  /** Saves 1-4 corrections for one person's day, with one required reason. All or nothing. */
  @Post('corrections')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  async createCorrections(@Body() body: CreateHoursCorrectionsDto, @GetUser() user: User) {
    return {
      corrections: await this.corrections.create(
        { id: user.id, role: user.role, tenantId: user.tenantId },
        body,
      ),
    };
  }
}
