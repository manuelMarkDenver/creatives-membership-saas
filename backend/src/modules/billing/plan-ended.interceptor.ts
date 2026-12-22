import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthController } from '../../core/auth/auth.controller';
import type { AuthenticatedUser } from '../../core/guard/rbac.guard';
import { PrismaService } from '../../core/prisma/prisma.service';
import { UsersController } from '../../core/users/user.controller';
import { BillingController } from './billing.controller';
import { isPlaceStopped, PLAN_ENDED_MESSAGE } from './place-stop';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Everything in these keeps working for a place whose plan ended. */
const ALWAYS_OPEN: unknown[] = [
  AuthController, // sign in and out, own password
  BillingController, // renew, cancel an invoice, pay
];

/**
 * The website is view-only for a place whose plan ended. Any request that changes something is
 * refused unless it is allowed here, so a new route is covered without doing anything.
 *
 * An interceptor and not a guard: global guards run before AuthGuard, when nobody is known yet.
 * This runs after every guard and before the handler. The place is the signed-in person's own,
 * from the database, never one named in the request.
 *
 * Tablets sign in with their own credentials and have no user, so sync goes on: offline records are
 * never lost, and a tablet learns about a payment.
 */
@Injectable()
export class PlanEndedInterceptor implements NestInterceptor {
  constructor(private prisma: PrismaService) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<{
      method: string;
      params: Record<string, string>;
      user?: AuthenticatedUser;
    }>();
    const { user } = request;
    if (
      READS.has(request.method) ||
      !user?.tenantId ||
      user.role === Role.SUPER_ADMIN ||
      ALWAYS_OPEN.includes(context.getClass()) ||
      this.isOwnProfile(context, request.params.id, user)
    ) {
      return next.handle();
    }
    if (await isPlaceStopped(this.prisma, user.tenantId)) {
      // 402 and not 403: the web signs people out on some 403s.
      throw new HttpException(
        {
          statusCode: HttpStatus.PAYMENT_REQUIRED,
          code: 'PLAN_ENDED',
          message: PLAN_ENDED_MESSAGE,
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return next.handle();
  }

  private isOwnProfile(
    context: ExecutionContext,
    id: string,
    user: AuthenticatedUser,
  ): boolean {
    return (
      context.getClass<unknown>() === UsersController &&
      context.getHandler().name === 'update' &&
      id === user.id
    );
  }
}
