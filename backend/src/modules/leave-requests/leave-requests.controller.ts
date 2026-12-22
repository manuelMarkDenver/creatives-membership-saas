import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { AccountantMay } from '../../core/guard/accountant-access';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { LeaveAccessService } from './leave-access.service';
import { ApproveDto, DeclineDto, LeavePageSettingsDto, ListQueryDto } from './leave-requests.dto';
import { LeaveRequestsService } from './leave-requests.service';

/**
 * Leave people asked for, and the page they ask on. The caller's own place, a super admin the one picked in the menu;
 * managers for people of their branches. An accountant only looks at the requests: saying yes is up to the place.
 */
@Controller('admin/leave-requests')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.OWNER, Role.MANAGER)
export class LeaveRequestsController {
  constructor(
    private requests: LeaveRequestsService,
    private access: LeaveAccessService,
  ) {}

  @Get()
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  list(@Query() query: ListQueryDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.requests.list(user, placeOf(user, picked), query);
  }

  @Get('count')
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  count(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.requests.count(user, placeOf(user, picked));
  }

  @Get('settings')
  settings(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.access.settings(user, placeOf(user, picked));
  }

  @Put('settings')
  change(@Body() body: LeavePageSettingsDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.access.change(user, placeOf(user, picked), body);
  }

  @Post('settings/new-link')
  @HttpCode(200)
  renewLink(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.access.renewLink(user, placeOf(user, picked));
  }

  @Get('people/:memberId/access')
  person(@Param('memberId') memberId: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.access.person(user, placeOf(user, picked), memberId);
  }

  /** The first one-time code, or a new one. */
  @Post('people/:memberId/access')
  @Header('Cache-Control', 'no-store')
  giveCode(@Param('memberId') memberId: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.access.giveCode(user, placeOf(user, picked), memberId);
  }

  @Delete('people/:memberId/access')
  removeAccess(@Param('memberId') memberId: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.access.removeAccess(user, placeOf(user, picked), memberId);
  }

  @Get(':id/look')
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  look(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.requests.look(user, placeOf(user, picked), id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @Body() body: ApproveDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.requests.approve(user, placeOf(user, picked), id, body.dates);
  }

  @Post(':id/decline')
  @HttpCode(200)
  decline(@Param('id') id: string, @Body() body: DeclineDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.requests.decline(user, placeOf(user, picked), id, body.reason);
  }
}
