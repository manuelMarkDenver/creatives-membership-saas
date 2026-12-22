import {
  Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { AccountantMay } from '../../core/guard/accountant-access';
import { RBACGuard, RequiredRoles, type AuthenticatedUser } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { HolidaysService } from './holidays.service';
import { ConfirmHolidaysDto, HolidayDraftDto, PlaceHolidayDto } from './work-days.dto';

/**
 * The holidays of every place. Super admins only, by their own sign-in: while viewing a place as its owner they
 * are an owner, and refused like one.
 */
@Controller('admin/holidays')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.SUPER_ADMIN)
export class HolidaysController {
  constructor(private holidays: HolidaysService) {}

  @Get()
  overview() {
    return this.holidays.overview();
  }

  @Get('notices')
  async notices() {
    return { notices: await this.holidays.notices() };
  }

  @Post('drafts')
  addDraft(@GetUser() user: AuthenticatedUser, @Body() body: HolidayDraftDto) {
    return this.holidays.addDraft(user, body);
  }

  @Put('drafts/:id')
  changeDraft(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: HolidayDraftDto) {
    return this.holidays.changeDraft(id, body);
  }

  @Delete('drafts/:id')
  removeDraft(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.holidays.removeDraft(id);
  }

  @Get('drafts/:id/compare')
  compare(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.holidays.compare(id);
  }

  @Post('drafts/:id/confirm')
  @HttpCode(200)
  confirm(@GetUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ConfirmHolidaysDto) {
    return this.holidays.confirm(user, id, body.seen);
  }
}

/** The list as one place uses it, with its own days and without the ones it leaves out. */
@Controller('admin/work-days/holidays')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.OWNER, Role.MANAGER)
export class PlaceHolidaysController {
  constructor(private holidays: HolidaysService) {}

  @Get()
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  list(@Query('year', ParseIntPipe) year: number, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.holidays.place(user, placeOf(user, picked), year);
  }

  @Post()
  add(@Body() body: PlaceHolidayDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.holidays.addForPlace(user, placeOf(user, picked), body);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.holidays.removeForPlace(user, placeOf(user, picked), id);
  }
}
