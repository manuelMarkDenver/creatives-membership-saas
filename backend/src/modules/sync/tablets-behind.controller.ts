import { Controller, Get, Headers, UseGuards } from '@nestjs/common';
import { Role, type User } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { TabletsBehindService } from './tablets-behind.service';

/** Tablets that miss changes, for the first page. Managers: only of the branches assigned to them. */
@Controller('admin/tablets-behind')
@UseGuards(AuthGuard, RBACGuard)
export class TabletsBehindController {
  constructor(private tablets: TabletsBehindService) {}

  @Get()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  async list(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return { tablets: await this.tablets.list({ id: user.id, role: user.role, tenantId: placeOf(user, picked) }) };
  }
}
