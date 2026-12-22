import { Body, Controller, Get, Headers, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { CreateActivityDto, ReorderActivitiesDto, UpdateActivityDto } from './dto/activities.dto';
import { ActivitiesService } from './activities.service';

/**
 * Settings → Activities: the defaults IN / OUT (renamable, never removed) and the custom
 * ones a person who is IN can pick on the tablet. Rows are never deleted: Remove = archive, and
 * Restore (archived: false) may carry a new name when the old one is taken. One list per tenant (all branches share it).
 * Owner and managers of the caller's own tenant; a super admin for the place picked in the menu.
 */
@Controller('admin/activities')
@UseGuards(AuthGuard, RBACGuard)
export class ActivitiesController {
  constructor(private activities: ActivitiesService) {}

  @Get()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  list(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.list(placeOf(user, picked));
  }

  @Post()
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  create(@Body() body: CreateActivityDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.create(placeOf(user, picked), body.name, user.id);
  }

  @Put('order')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  reorder(@Body() body: ReorderActivitiesDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.reorder(placeOf(user, picked), body.ids);
  }

  @Patch(':id')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  update(@Param('id') id: string, @Body() body: UpdateActivityDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.update(placeOf(user, picked), id, body);
  }

  /** IN / OUT only: their name back to "IN" / "OUT". */
  @Post(':id/revert')
  @RequiredRoles(Role.OWNER, Role.MANAGER)
  revert(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.activities.revertToDefault(placeOf(user, picked), id);
  }
}
