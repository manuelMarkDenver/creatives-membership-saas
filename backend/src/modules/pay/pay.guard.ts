import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../../core/auth/auth.guard';
import { canUsePay } from '../../core/guard/pay-access';
import { AuthenticatedUser, RBACGuard } from '../../core/guard/rbac.guard';
import { PrismaService } from '../../core/prisma/prisma.service';

type Caller = AuthenticatedUser & { canManagePay?: boolean };

/** Lets in whoever canUsePay() lets in, and nobody else. */
@Injectable()
export class PayGuard implements CanActivate {
  constructor(private prisma: PrismaService) {}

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
