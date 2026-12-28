import {
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { AccountantMay } from '../../core/guard/accountant-access';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  FEATURE_KEYS,
  PLACE_GROUPS,
  PLACE_TYPES,
  resolvePlaceConfig,
} from './place-types';
import { PLACE_TEMPLATES } from './place-templates';

/** Place types: the list (for the super admin's select) and the current place's resolved config. */
@Controller('place-types')
export class PlaceTypesController {
  constructor(private prisma: PrismaService) {}

  /** Open to everyone: sign-up asks for the kind of place before there is a login. */
  @Get()
  list() {
    return {
      /** The four groups of the chooser, then "Other". */
      templates: Object.entries(PLACE_TEMPLATES).map(([key, { label }]) => ({ key, label })),
      /** The headings of websites from before the four groups. */
      groups: PLACE_GROUPS,
      types: PLACE_TYPES,
      featureKeys: FEATURE_KEYS,
    };
  }

  /**
   * The caller's place's type, resolved. A super admin (no place of their own) names the place
   * with ?tenantId=; anyone else always gets their own place, whatever they pass.
   */
  @Get('current')
  @AccountantMay()
  @UseGuards(AuthGuard)
  async current(@GetUser() user: User, @Query('tenantId') tenantId?: string) {
    const id =
      user.role === Role.SUPER_ADMIN
        ? tenantId || user.tenantId
        : user.tenantId;
    if (!id) throw new ForbiddenException('No place selected');
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      select: {
        id: true,
        placeType: true,
        featureOverrides: true,
        country: true,
      },
    });
    if (!tenant) throw new NotFoundException('Place not found');
    return {
      tenantId: tenant.id,
      country: tenant.country,
      placeType: resolvePlaceConfig(tenant.placeType, tenant.featureOverrides),
    };
  }
}
