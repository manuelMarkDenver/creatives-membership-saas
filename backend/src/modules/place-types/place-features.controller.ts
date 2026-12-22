import { BadRequestException, Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { PlaceFeaturesService } from './place-features.service';

/** Features and add-ons per place: super admins only, reading included. */
@Controller('admin/place-features')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.SUPER_ADMIN)
export class PlaceFeaturesController {
  constructor(private readonly placeFeatures: PlaceFeaturesService) {}

  @Get()
  overview() {
    return this.placeFeatures.overview();
  }

  @Get(':tenantId')
  ofPlace(@Param('tenantId') tenantId: string) {
    return this.placeFeatures.ofPlace(tenantId);
  }

  @Patch(':tenantId/:key')
  set(
    @GetUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('key') key: string,
    @Body() body: { on?: unknown },
  ) {
    if (typeof body?.on !== 'boolean') throw new BadRequestException('on must be true or false');
    return this.placeFeatures.set(tenantId, key, body.on, user.id);
  }

  @Post(':tenantId/usual')
  backToUsual(@GetUser() user: User, @Param('tenantId') tenantId: string) {
    return this.placeFeatures.backToUsual(tenantId, user.id);
  }
}
