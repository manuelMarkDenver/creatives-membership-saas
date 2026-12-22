import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { AccountantMay } from '../../core/guard/accountant-access';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { SchedulesService } from './schedules.service';
import { ChangeScheduleDto, NewScheduleDto, NewVersionDto, PersonScheduleDto, UsualDto } from './work-days.dto';

/**
 * Work schedules: the caller's own place, a super admin the one picked in the menu. Managers only for people of
 * their branches, and what the whole place shares only with every branch. An accountant only looks.
 */
@Controller('admin/work-days')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.OWNER, Role.MANAGER)
export class SchedulesController {
  constructor(private schedules: SchedulesService) {}

  @Get('schedules')
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  overview(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.schedules.overview(user, placeOf(user, picked));
  }

  @Post('schedules')
  add(@Body() body: NewScheduleDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.schedules.add(user, placeOf(user, picked), body);
  }

  @Patch('schedules/:id')
  change(@Param('id') id: string, @Body() body: ChangeScheduleDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.schedules.change(user, placeOf(user, picked), id, body);
  }

  @Post('schedules/:id/versions')
  addVersion(@Param('id') id: string, @Body() body: NewVersionDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.schedules.addVersion(user, placeOf(user, picked), id, body);
  }

  @Delete('schedules/:id/versions/:versionId')
  removeVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.schedules.removeVersion(user, placeOf(user, picked), id, versionId);
  }

  @Put('usual')
  setUsual(@Body() body: UsualDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.schedules.setUsual(user, placeOf(user, picked), body);
  }

  @Get('people/:memberId/schedule')
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  person(@Param('memberId') memberId: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.schedules.person(user, placeOf(user, picked), memberId);
  }

  @Put('people/:memberId/schedule')
  setPerson(
    @Param('memberId') memberId: string,
    @Body() body: PersonScheduleDto,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.schedules.setPerson(user, placeOf(user, picked), memberId, body);
  }

  @Delete('uses/:id')
  removeUse(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.schedules.removeUse(user, placeOf(user, picked), id);
  }
}
