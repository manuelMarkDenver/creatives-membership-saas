import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { daysCsv, peopleCsv } from './pay-csv';
import {
  AcceptDto,
  ApproveDto,
  CsvDto,
  PeriodDto,
  RateDto,
  ReopenDto,
  SettingsDto,
} from './pay.dto';
import { PayService } from './pay.service';

/**
 * Staff pay (add-on): pay periods, rates and estimated pay from the hours. Owners, and a super admin for
 * the place picked in the menu. Managers and staff are refused here, not only in the menu.
 * Changes are refused by themselves for a place whose plan ended (plan-ended.interceptor.ts).
 */
@Controller('admin/staff-pay')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.OWNER)
export class PayController {
  constructor(private pay: PayService) {}

  @Get()
  overview(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.overview(placeOf(user, picked));
  }

  @Put('settings')
  saveSettings(@Body() body: SettingsDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.saveSettings(placeOf(user, picked), body);
  }

  @Get('period')
  period(@Query() query: PeriodDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.period(placeOf(user, picked), query);
  }

  @Get('csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async csv(@Query() query: CsvDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    const place = placeOf(user, picked);
    const view = query.recordId
      ? await this.pay.record(place, query.recordId)
      : await this.pay.period(place, query);
    return query.kind === 'people' ? peopleCsv(view) : daysCsv(view);
  }

  @Post('accept')
  accept(@Body() body: AcceptDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.accept(user.id, placeOf(user, picked), body.memberId, body.date, body.accepted);
  }

  @Post('approve')
  approve(@Body() body: ApproveDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.approve(user.id, placeOf(user, picked), body, body.fingerprint);
  }

  @Get('records/:id')
  record(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.record(placeOf(user, picked), id);
  }

  @Post('records/:id/reopen')
  reopen(
    @Param('id') id: string,
    @Body() body: ReopenDto,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.pay.reopen(user.id, placeOf(user, picked), id, body.reason);
  }

  @Get('people/:memberId/rates')
  rates(@Param('memberId') memberId: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.rates(placeOf(user, picked), memberId);
  }

  @Post('rates')
  addRate(@Body() body: RateDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.addRate(user.id, placeOf(user, picked), body);
  }

  @Delete('rates/:id')
  removeRate(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.removeRate(placeOf(user, picked), id);
  }
}
