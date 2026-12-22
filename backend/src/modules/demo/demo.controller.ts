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
   * Wipes the place's taps, activity events, Hours corrections and pay records and makes fresh ones for
   * its existing people and activities. Sample rates and benefits go back to how they were seeded.
   * People, cards, staff and other settings stay as they are.
   * 403 unless the place is a demo place.
   */
  @Post(':tenantId/reset')
  @HttpCode(200)
  @RequiredRoles(Role.SUPER_ADMIN)
  reset(@Param('tenantId', new ParseUUIDPipe()) tenantId: string) {
    return this.demo.reset(tenantId);
  }
}
