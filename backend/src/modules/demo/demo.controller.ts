import {
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { DemoService } from './demo.service';

/** Demo / sample places (Tenant.isDemo). Super admins only. */
@Controller('admin/demo')
@UseGuards(AuthGuard, RBACGuard)
export class DemoController {
  constructor(private demo: DemoService) {}

  /**
   * Fills the place with fresh made-up data up to now: taps, schedules, leave and payroll, and at a gym its
   * sample members' passes, payments and walk-ins. Changes to those are lost; people added by hand, cards given
   * out and logins stay. 403 unless the place is a demo place.
   */
  @Post(':tenantId/reset')
  @HttpCode(200)
  @RequiredRoles(Role.SUPER_ADMIN)
  reset(@Param('tenantId', new ParseUUIDPipe()) tenantId: string) {
    return this.demo.reset(tenantId);
  }
}
