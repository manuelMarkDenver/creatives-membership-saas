import { Body, Controller, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { CreateActivityDto, ReorderActivitiesDto, UpdateActivityDto } from './dto/activities.dto';
import { ActivitiesService } from './activities.service';

/**
 * Settings → Activities: the defaults IN / OUT (renamable, never removed) and the custom
 * ones a person who is IN can pick on the tablet. Rows are never deleted: Remove = archive, and
 * Restore (archived: false) may carry a new name when the old one is taken. One list per tenant (all branches share it).
 * Owner and managers of the caller's own tenant only.
 */
@Controller('admin/activities')
@UseGuards(AuthGuard, RBACGuard)
export class ActivitiesController {
  constructor(private activities: ActivitiesService) {}

  @Get()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  list(@GetUser() user: User) {
    return this.activities.list(user.tenantId);
  }

  @Post()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  create(@Body() body: CreateActivityDto, @GetUser() user: User) {
    return this.activities.create(user.tenantId, body.name, user.id);
  }

  @Put('order')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  reorder(@Body() body: ReorderActivitiesDto, @GetUser() user: User) {
    return this.activities.reorder(user.tenantId, body.ids);
  }

  @Patch(':id')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  update(@Param('id') id: string, @Body() body: UpdateActivityDto, @GetUser() user: User) {
    return this.activities.update(user.tenantId, id, body);
  }

  /** IN / OUT only: their name back to "IN" / "OUT". */
  @Post(':id/revert')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  revert(@Param('id') id: string, @GetUser() user: User) {
    return this.activities.revertToDefault(user.tenantId, id);
  }
}
