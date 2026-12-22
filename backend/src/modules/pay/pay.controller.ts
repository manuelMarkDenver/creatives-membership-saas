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
  StreamableFile,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { placeOf } from '../../core/guard/tenant-scope';
import { daysCsv, peopleCsv, premiumsCsv } from './pay-csv';
import { periodXlsx } from './pay-xlsx';
import {
  AcceptDto,
  AmountDto,
  BenefitChangeDto,
  BenefitDto,
  BenefitPersonDto,
  BenefitRuleDto,
  CsvDto,
  LastOfMonthDto,
  LockDto,
  OfficialSwitchDto,
  OvertimeTickDto,
  PeriodDto,
  PremiumSettingsDto,
  RateDto,
  ReopenDto,
  SettingsDto,
  VersionDto,
} from './pay.dto';
import { PayBenefitsService } from './pay-benefits.service';
import { PayAccess, PlaceOnly } from './pay.guard';
import { PayService } from './pay.service';

/**
 * Staff pay (add-on): pay periods, rates and pay from the hours. For the owner, logins the owner let in, and
 * a super admin for the place picked in the menu. Everyone else is refused here, not only in the menu.
 * Changes are refused by themselves for a place whose plan ended (plan-ended.interceptor.ts).
 */
@Controller('admin/staff-pay')
@PayAccess()
export class PayController {
  constructor(
    private pay: PayService,
    private benefits: PayBenefitsService,
  ) {}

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
    const view = await this.pay.periodOrVersion(placeOf(user, picked), query);
    return { people: peopleCsv, days: daysCsv, premiums: premiumsCsv }[query.kind](view);
  }

  /** Everything in one Excel file, which Google Sheets opens too. */
  @Get('xlsx')
  async xlsx(@Query() query: VersionDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    const view = await this.pay.periodOrVersion(placeOf(user, picked), query);
    return new StreamableFile(periodXlsx(view), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  }

  @Post('accept')
  accept(@Body() body: AcceptDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.accept(user.id, placeOf(user, picked), body.memberId, body.date, body.accepted);
  }

  @Post('lock')
  lock(@Body() body: LockDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.lock(user.id, placeOf(user, picked), body, body);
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

  /** Who can be picked for a benefit. */
  @Get('people')
  people(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.people(placeOf(user, picked));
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

  @Put('amounts')
  saveAmount(@Body() body: AmountDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.saveAmount(user.id, placeOf(user, picked), body);
  }

  @Put('last-of-month')
  saveLastOfMonth(@Body() body: LastOfMonthDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.saveLastOfMonth(placeOf(user, picked), body);
  }

  // ── Overtime, holidays, leave and lateness ──

  @Get('premiums')
  premiums(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.premiumSettings(placeOf(user, picked));
  }

  @Put('premiums')
  @PlaceOnly()
  savePremiums(@Body() body: PremiumSettingsDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.savePremiumSettings(user.id, placeOf(user, picked), body);
  }

  /** The overtime of one shift counts, or not. */
  @Put('overtime')
  tickOvertime(@Body() body: OvertimeTickDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.pay.tickOvertime(user.id, placeOf(user, picked), body);
  }

  // ── Benefits and deductions ──

  @Get('benefits')
  listBenefits(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.benefits.list(placeOf(user, picked));
  }

  @Post('benefits')
  @PlaceOnly()
  addBenefit(@Body() body: BenefitDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.benefits.add(placeOf(user, picked), body);
  }

  @Put('benefits/official')
  @PlaceOnly()
  switchOfficial(@Body() body: OfficialSwitchDto, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.benefits.switchOfficial(placeOf(user, picked), body.official, body.isOn);
  }

  @Put('benefits/:id')
  @PlaceOnly()
  changeBenefit(
    @Param('id') id: string,
    @Body() body: BenefitChangeDto,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.benefits.change(placeOf(user, picked), id, body);
  }

  @Delete('benefits/:id')
  @PlaceOnly()
  removeBenefit(@Param('id') id: string, @GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return this.benefits.remove(placeOf(user, picked), id);
  }

  @Put('benefits/:id/rules')
  @PlaceOnly()
  setRule(
    @Param('id') id: string,
    @Body() body: BenefitRuleDto,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.benefits.setRule(placeOf(user, picked), id, body.startsIn, body.rule);
  }

  @Delete('benefits/:id/rules/:startsIn')
  @PlaceOnly()
  removeRule(
    @Param('id') id: string,
    @Param('startsIn') startsIn: string,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.benefits.removeRule(placeOf(user, picked), id, startsIn);
  }

  @Put('benefits/:id/people/:memberId')
  @PlaceOnly()
  setPerson(
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() body: BenefitPersonDto,
    @GetUser() user: User,
    @Headers('x-tenant-id') picked?: string,
  ) {
    return this.benefits.setPerson(placeOf(user, picked), id, memberId, body.on);
  }
}
