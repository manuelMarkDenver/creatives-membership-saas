import { Controller, Get, Headers, Query, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { GetTapsQueryDto } from './dto/taps.dto';
import { TapsService } from './taps.service';

/**
 * The Taps page: every tap of one day, refused ones included. Not for the front desk, because owners
 * check the desk with it. Managers only see the branches assigned to them.
 */
@Controller('admin/taps')
@UseGuards(AuthGuard, RBACGuard)
export class TapsController {
  constructor(private taps: TapsService) {}

  @Get()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  async getDay(
    @Query() query: GetTapsQueryDto,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.taps.getDay({ id: user.id, role: user.role, tenantId: placeOf(user, picked) }, query);
  }
}
