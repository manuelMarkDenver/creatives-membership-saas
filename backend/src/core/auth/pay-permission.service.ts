import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { resolvePlaceConfig } from '../../modules/place-types/place-types';
import { canBeGivenPay } from '../guard/pay-access';
import type { AuthenticatedUser } from '../guard/rbac.guard';
import { assertSameTenant } from '../guard/tenant-scope';
import { PrismaService } from '../prisma/prisma.service';
import { recordLoginChange } from './login-changes';

const NOT_FOUND = 'Login not found';

/** The only way User.canManagePay becomes true. */
@Injectable()
export class PayPermissionService {
  constructor(private prisma: PrismaService) {}

  /** Lets a manager or accountant into Staff pay, or takes that back. Works from their next request. */
  async set(caller: AuthenticatedUser, userId: string, allowed: boolean) {
    // The route asks for the owner too. Said here again because this is what gives access to pay.
    if (caller.role !== Role.OWNER && caller.role !== Role.SUPER_ADMIN) {
      throw new ForbiddenException('Access denied: only the owner can do this');
    }
    return this.prisma.$transaction(async (tx) => {
      // Locked, so a role changed at the same moment can't leave the permission behind
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const login = await tx.user.findUnique({
        where: { id: userId },
        select: {
          role: true,
          tenantId: true,
          deletedAt: true,
          canManagePay: true,
          tenant: { select: { placeType: true, featureOverrides: true } },
        },
      });
      if (!login?.tenant) throw new NotFoundException(NOT_FOUND);
      assertSameTenant(caller, login.tenantId, NOT_FOUND);
      if (allowed) this.assertMayBeGiven(login.role, login.deletedAt, login.tenant);
      if (login.canManagePay !== allowed) {
        await tx.user.update({
          where: { id: userId },
          data: { canManagePay: allowed },
        });
        await recordLoginChange(tx, {
          type: allowed ? 'PAY_ACCESS_GIVEN' : 'PAY_ACCESS_TAKEN',
          tenantId: login.tenantId,
          byUserId: caller.id,
          loginId: userId,
        });
      }
      return { canManagePay: allowed };
    });
  }

  private assertMayBeGiven(
    role: Role | null,
    deletedAt: Date | null,
    place: { placeType: string; featureOverrides: Prisma.JsonValue },
  ) {
    if (deletedAt) throw new BadRequestException('This login was removed');
    if (!canBeGivenPay(role)) {
      throw new BadRequestException(
        'Only a manager or an accountant can be let into staff pay',
      );
    }
    if (!resolvePlaceConfig(place.placeType, place.featureOverrides).features.staffPay) {
      throw new BadRequestException('This place does not have Staff pay');
    }
  }
}
