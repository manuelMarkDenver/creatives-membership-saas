import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthGuard } from '../auth/auth.guard';
import { GetUser } from '../auth/decorators/get-user.decorator';
import {
  RBACGuard,
  RequiredRoles,
  type AuthenticatedUser,
} from '../guard/rbac.guard';
import { AllowInViewOnly } from './view-as';
import { FullAccessDto, StartViewAsDto } from './view-as.dto';
import { ViewAsService } from './view-as.service';

/**
 * "View as owner". Start needs the super admin's own sign-in. The rest is called with the token
 * that start gave, which only works for the session it was made for.
 */
@Controller('admin/view-as')
@UseGuards(AuthGuard, RBACGuard)
export class ViewAsController {
  constructor(private viewAs: ViewAsService) {}

  @Post()
  @RequiredRoles(Role.SUPER_ADMIN)
  start(@Body() body: StartViewAsDto, @GetUser() user: AuthenticatedUser) {
    return this.viewAs.start(user, body.tenantId);
  }

  @Get('current')
  current(@GetUser() user: AuthenticatedUser) {
    return this.viewAs.current(this.sessionOf(user));
  }

  @Post('still-here')
  @HttpCode(200)
  @AllowInViewOnly()
  stillHere(@GetUser() user: AuthenticatedUser) {
    return this.viewAs.stillHere(this.sessionOf(user));
  }

  @Post('full-access')
  @HttpCode(200)
  @AllowInViewOnly()
  fullAccess(@Body() body: FullAccessDto, @GetUser() user: AuthenticatedUser) {
    return this.viewAs.fullAccess(this.sessionOf(user), body.reason);
  }

  @Post('end')
  @HttpCode(200)
  @AllowInViewOnly()
  end(@GetUser() user: AuthenticatedUser) {
    return this.viewAs.end(this.sessionOf(user));
  }

  private sessionOf(user: AuthenticatedUser): string {
    if (!user.viewAs) throw new BadRequestException('Not viewing a place');
    return user.viewAs.sessionId;
  }
}
