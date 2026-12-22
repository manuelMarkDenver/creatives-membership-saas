import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Req, UseGuards, type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { callerAddress, LeavePageLimits } from './leave-page-security';
import { LeavePageService } from './leave-page.service';
import { AskDto, SetPinDto, SignInDto } from './leave-requests.dto';

@Injectable()
export class LeavePageLimitGuard implements CanActivate {
  constructor(private limits: LeavePageLimits) {}

  canActivate(context: ExecutionContext): boolean {
    this.limits.call(callerAddress(context.switchToHttp().getRequest<Request>()));
    return true;
  }
}

const LINK = 'x-leave-link';
const bearer = (header?: string) => (header?.startsWith('Bearer ') ? header.slice(7) : undefined);

/**
 * The page at /leave/<link>. No login. The link and the sign-in travel in headers, so they are in no address and no log
 * of addresses.
 */
@Controller('leave-page')
@UseGuards(LeavePageLimitGuard)
export class LeavePageController {
  constructor(private page: LeavePageService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  place(@Headers(LINK) link = '') {
    return this.page.place(link);
  }

  @Post('sign-in')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  signIn(@Body() body: SignInDto, @Req() req: Request, @Headers(LINK) link = '') {
    return this.page.signIn(link, callerAddress(req), body);
  }

  @Post('set-pin')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  setPin(@Body() body: SetPinDto, @Req() req: Request, @Headers(LINK) link = '') {
    return this.page.setPin(link, callerAddress(req), body);
  }

  @Get('mine')
  @Header('Cache-Control', 'no-store')
  mine(@Headers('authorization') auth?: string, @Headers(LINK) link = '') {
    return this.page.mine(link, bearer(auth));
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  preview(@Body() body: AskDto, @Headers('authorization') auth?: string, @Headers(LINK) link = '') {
    return this.page.preview(link, bearer(auth), body);
  }

  @Post('requests')
  ask(@Body() body: AskDto, @Headers('authorization') auth?: string, @Headers(LINK) link = '') {
    return this.page.ask(link, bearer(auth), body);
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Headers('authorization') auth?: string, @Headers(LINK) link = '') {
    return this.page.cancel(link, bearer(auth), id);
  }
}
