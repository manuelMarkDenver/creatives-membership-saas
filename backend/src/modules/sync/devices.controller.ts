import { Controller, Get, Headers, UseGuards } from '@nestjs/common';
import { Role, type User } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { AccountantMay } from '../../core/guard/accountant-access';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { placeOf } from '../../core/guard/tenant-scope';
import { DevicesService } from './devices.service';

/** Which devices are connected. Adding, pairing and removing them is in terminals-admin.controller. */
@Controller('admin/devices')
@UseGuards(AuthGuard, RBACGuard)
export class DevicesController {
  constructor(private devices: DevicesService) {}

  /** The place's own. Managers: only of the branches assigned to them. An accountant for the note on Hours. */
  @Get()
  @AccountantMay()
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.ACCOUNTANT)
  async list(@GetUser() user: User, @Headers('x-tenant-id') picked?: string) {
    return { devices: await this.devices.list({ id: user.id, role: user.role, tenantId: placeOf(user, picked) }) };
  }

  /** Of all places, with who to contact. */
  @Get('away')
  @RequiredRoles(Role.SUPER_ADMIN)
  async away() {
    return { devices: await this.devices.away() };
  }
}
