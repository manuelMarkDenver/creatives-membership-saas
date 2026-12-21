import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { GetHoursQueryDto } from './dto/hours.dto';
import { HoursService } from './hours.service';

/**
 * Hours per person per day, built from successful card taps (ACCESS_ALLOW).
 * Scoped to the caller's own tenant; managers only see their assigned branches.
 */
@Controller('admin/hours')
@UseGuards(AuthGuard, RBACGuard)
export class HoursController {
  constructor(private hoursService: HoursService) {}

  @Get()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  async getHours(@Query() query: GetHoursQueryDto, @GetUser() user: User) {
    return this.hoursService.getHours(
      { id: user.id, role: user.role, tenantId: user.tenantId },
      query,
    );
  }
}
