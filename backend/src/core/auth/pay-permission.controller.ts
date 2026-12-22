import { Body, Controller, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { IsBoolean } from 'class-validator';
import { RBACGuard, RequiredRoles, type AuthenticatedUser } from '../guard/rbac.guard';
import { AuthGuard } from './auth.guard';
import { GetUser } from './decorators/get-user.decorator';
import { PayPermissionService } from './pay-permission.service';

export class PayAccessDto {
  @IsBoolean()
  allowed: boolean;
}

/** "Can manage staff pay" on the Staff logins page. Owners and super admins only. */
@Controller('admin/staff-logins')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.OWNER, Role.SUPER_ADMIN)
export class PayPermissionController {
  constructor(private permission: PayPermissionService) {}

  @Put(':userId/pay-access')
  set(
    @GetUser() user: AuthenticatedUser,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() body: PayAccessDto,
  ) {
    return this.permission.set(user, userId, body.allowed);
  }
}
