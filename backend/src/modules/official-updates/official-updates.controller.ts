import { Body, Controller, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { IsNotEmpty, IsString } from 'class-validator';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles, type AuthenticatedUser } from '../../core/guard/rbac.guard';
import { KEYS, type OfficialKey } from '../official-rates/official-rates.service';
import { HolidayWatchService } from './holiday-watch.service';
import { OfficialUpdatesService } from './official-updates.service';

class ApproveDto {
  /** The code of what was on the screen. */
  @IsString()
  @IsNotEmpty()
  seen: string;
}

const Key = new ParseEnumPipe(Object.fromEntries(KEYS.map((k) => [k, k])));

/**
 * What waits for a decision about the holidays and official rates of every place. Super admins only, by their
 * own sign-in: while viewing a place as its owner they are an owner, and refused like one.
 */
@Controller('admin/official-updates')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.SUPER_ADMIN)
export class OfficialUpdatesController {
  constructor(
    private updates: OfficialUpdatesService,
    private watch: HolidayWatchService,
  ) {}

  @Get()
  overview() {
    return this.updates.overview();
  }

  @Post('holidays/:id/approve')
  @HttpCode(200)
  approveHolidays(@GetUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ApproveDto) {
    return this.updates.approveHolidays(user, id, body.seen);
  }

  @Post('rates/:id/approve')
  @HttpCode(200)
  approveRates(@GetUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ApproveDto) {
    return this.updates.approveRates(user, id, body.seen);
  }

  @Post('still-valid/:key/approve')
  @HttpCode(200)
  approveStillValid(@GetUser() user: AuthenticatedUser, @Param('key', Key) key: OfficialKey, @Body() body: ApproveDto) {
    return this.updates.approveStillValid(user, key, body.seen);
  }

  @Post('proclamations/looked')
  @HttpCode(200)
  lookedByHand(@GetUser() user: AuthenticatedUser) {
    return this.watch.lookedByHand(user);
  }

  @Post('proclamations/:id/looked')
  @HttpCode(200)
  looked(@GetUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.watch.looked(user, id);
  }
}
