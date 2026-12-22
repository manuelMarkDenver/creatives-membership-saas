import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { canUsePay } from '../../core/guard/pay-access';
import { AuthenticatedUser, RBACGuard } from '../../core/guard/rbac.guard';
import { PrismaService } from '../../core/prisma/prisma.service';

type Caller = AuthenticatedUser & { canManagePay?: boolean };

const PLACE_ONLY = 'payPlaceOnly';

/**
 * The place decides which benefits it uses, so a super admin only looks. One who views the place as its owner
 * with full access may help, and that is on record.
 */
export const PlaceOnly = () => SetMetadata(PLACE_ONLY, true);

/** Lets in whoever canUsePay() lets in, and nobody else. */
@Injectable()
export class PayGuard implements CanActivate {
  constructor(
    private prisma: PrismaService,
    private reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<{ user: Caller }>().user;
    // Viewing as the owner: the admin's own record has no say in it
    if (user.canManagePay === undefined && !user.viewAs)
      user.canManagePay = (
        await this.prisma.user.findUnique({
          where: { id: user.id },
          select: { canManagePay: true },
        })
      )?.canManagePay;
    const isPlaceOnly = this.reflector.get<boolean>(PLACE_ONLY, context.getHandler());
    if (isPlaceOnly && user.role === Role.SUPER_ADMIN)
      throw new ForbiddenException(
        'Access denied: the place switches its own benefits. View it as its owner to help.',
      );
    if (canUsePay(user)) return true;
    // "Access denied" keeps the website from signing them out (frontend/lib/api/client.ts)
    throw new ForbiddenException(
      'Access denied: the owner has not let this login into staff pay',
    );
  }
}

/** On every pay controller. Once core/guard has its own rule for pay routes, only this line changes. */
export const PayAccess = () =>
  applyDecorators(UseGuards(AuthGuard, RBACGuard, PayGuard));
