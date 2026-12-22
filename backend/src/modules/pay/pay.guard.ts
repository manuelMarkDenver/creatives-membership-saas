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
import { PayOnly } from '../../core/guard/pay-access';
import { AuthenticatedUser, RBACGuard } from '../../core/guard/rbac.guard';

const PLACE_ONLY = 'payPlaceOnly';

/**
 * The place decides which benefits and pay rules it uses, so a super admin only looks. One who views the place as its owner
 * with full access may help, and that is on record.
 */
export const PlaceOnly = () => SetMetadata(PLACE_ONLY, true);

/** Who may use pay at all is checked before this, by RBACGuard (PayOnly in core/guard/pay-access.ts). */
@Injectable()
export class PayGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<{ user: AuthenticatedUser }>();
    const isPlaceOnly = this.reflector.get<boolean>(PLACE_ONLY, context.getHandler());
    // "Access denied" keeps the website from signing them out (frontend/lib/api/client.ts)
    if (isPlaceOnly && user.role === Role.SUPER_ADMIN)
      throw new ForbiddenException(
        'Access denied: the place sets its own benefits and pay rules. View it as its owner to help.',
      );
    return true;
  }
}

/** On every pay controller. */
export const PayAccess = () =>
  applyDecorators(PayOnly(), UseGuards(AuthGuard, RBACGuard, PayGuard));
