import {
  BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { AccountantMay } from '../../core/guard/accountant-access';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { rangeWindow } from '../access/hours-report';
import { LeaveService } from './leave.service';
import { ChangeLeaveKindDto, LeaveDto, LeaveKindDto, MarksQueryDto } from './work-days.dto';
import { WorkDaysService } from './work-days.service';

/**
 * Leave, and the marks on Hours. The caller's own place, a super admin the one picked in the menu; managers for
 * people of their branches. An accountant reads it all and adds leave.
 */
@Controller('admin/work-days')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.OWNER, Role.MANAGER)
export class WorkDaysController {
  constructor(
    private workDays: WorkDaysService,
    private leave: LeaveService,
  ) {}

  @Get('marks')
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  marks(@Query() query: MarksQueryDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    try {
      rangeWindow(query.from, query.to);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    return this.workDays.marks(user, placeOf(user, picked), query);
  }

  @Get('leave-kinds')
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  kinds(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.leave.kinds(user, placeOf(user, picked));
  }

  @Post('leave-kinds')
  addKind(@Body() body: LeaveKindDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.leave.addKind(user, placeOf(user, picked), body);
  }

  @Patch('leave-kinds/:id')
  changeKind(@Param('id') id: string, @Body() body: ChangeLeaveKindDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.leave.changeKind(user, placeOf(user, picked), id, body);
  }

  @Get('people/:memberId/leave')
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  person(
    @Param('memberId') memberId: string,
    @Query('year', ParseIntPipe) year: number,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.leave.person(user, placeOf(user, picked), memberId, year);
  }

  /** Days it would take and what is left, before saving. */
  @Post('leave/preview')
  @HttpCode(200)
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  preview(@Body() body: LeaveDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.leave.preview(user, placeOf(user, picked), body);
  }

  @Post('leave')
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  add(@Body() body: LeaveDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.leave.add(user, placeOf(user, picked), body);
  }

  @Delete('leave/:id')
  remove(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.leave.remove(user, placeOf(user, picked), id);
  }
}
