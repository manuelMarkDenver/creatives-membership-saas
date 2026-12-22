import { Body, Controller, Delete, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles, type AuthenticatedUser } from '../../core/guard/rbac.guard';
import { addMonths, monthName, today } from './months';
import { ConfirmDto, DraftDto, PageUrlDto, SeenDto, StillValidDto } from './official-rates.dto';
import { KEYS, OfficialRatesService, type OfficialKey } from './official-rates.service';
import { RatePagesService } from './rate-pages.service';

const Key = new ParseEnumPipe(Object.fromEntries(KEYS.map((k) => [k, k])));

/**
 * The official rates of SSS, PhilHealth and Pag-IBIG for all places. Super admins only, by their own sign-in:
 * while viewing a place as its owner they are an owner, and refused like one.
 */
@Controller('admin/official-rates')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.SUPER_ADMIN)
export class OfficialRatesController {
  constructor(
    private rates: OfficialRatesService,
    private pages: RatePagesService,
  ) {}

  @Get()
  async overview() {
    const [overview, pages] = await Promise.all([this.rates.overview(), Promise.all(KEYS.map((k) => this.pages.view(k)))]);
    return { ...overview, benefits: overview.benefits.map((b, i) => ({ ...b, page: pages[i] })) };
  }

  /** What a super admin has to do, for the box on Places. */
  @Get('notices')
  async notices() {
    const now = new Date();
    const month = today(now).slice(0, 7);
    const january = `${Number(month.slice(0, 4)) + 1}-01`;
    const notices: string[] = [];
    for (const { name, through } of await this.rates.coveredThrough(now)) {
      if (!through) {
        notices.push(`${name}: no rates are confirmed for ${monthName(month)}. Places have to type the amount.`);
      } else if (month.endsWith('-12') && through < january) {
        notices.push(`${name}: the rates for ${january.slice(0, 4)} are not confirmed yet.`);
      } else if (!month.endsWith('-12') && through === month) {
        notices.push(`${name}: rates are confirmed only through ${monthName(month)}, not for ${monthName(addMonths(month, 1))}.`);
      }
    }
    for (const page of await Promise.all(KEYS.map((k) => this.pages.view(k, now)))) {
      if (page.needsLook === 'CHANGED') notices.push(`${page.name}: the official page changed. Look if the rates did.`);
      if (page.needsLook === 'BY_HAND') notices.push(`${page.name}: we could not read the official page. Please check it by hand.`);
    }
    return { notices };
  }

  @Post('drafts')
  addDraft(@GetUser() user: AuthenticatedUser, @Body() body: DraftDto) {
    return this.rates.addDraft(user, body);
  }

  @Put('drafts/:id')
  changeDraft(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: DraftDto) {
    return this.rates.changeDraft(id, body);
  }

  @Delete('drafts/:id')
  removeDraft(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.rates.removeDraft(id);
  }

  @Get('drafts/:id/compare')
  compare(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.rates.compare(id);
  }

  @Post('drafts/:id/confirm')
  @HttpCode(200)
  confirm(@GetUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ConfirmDto) {
    return this.rates.confirm(user, id, body.seen);
  }

  @Post(':key/still-valid')
  @HttpCode(200)
  stillValid(@GetUser() user: AuthenticatedUser, @Param('key', Key) key: OfficialKey, @Body() body: StillValidDto) {
    return this.rates.stillValid(user, key, body.rateId, body.through);
  }

  @Put(':key/page')
  setPage(@GetUser() user: AuthenticatedUser, @Param('key', Key) key: OfficialKey, @Body() body: PageUrlDto) {
    return this.pages.setUrl(user, key, body.url);
  }

  @Post(':key/page/check')
  @HttpCode(200)
  check(@Param('key', Key) key: OfficialKey) {
    return this.pages.checkNow(key);
  }

  @Post(':key/page/seen')
  @HttpCode(200)
  seen(@GetUser() user: AuthenticatedUser, @Param('key', Key) key: OfficialKey, @Body() body: SeenDto) {
    return this.pages.seen(user, key, body.reading);
  }
}
