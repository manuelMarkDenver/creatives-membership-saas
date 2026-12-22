import { applyDecorators, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { AccountantMay } from './accountant-access';

/** Who may see and change pay: the owner, a super admin, and logins the owner let in (User.canManagePay). */
export function canUsePay(user: { role: Role | string | null; canManagePay?: boolean | null }): boolean {
  if (user.role === Role.OWNER || user.role === Role.SUPER_ADMIN) return true;
  return canBeGivenPay(user.role) && user.canManagePay === true;
}

/** The kinds of login an owner can let into Staff pay. */
export const canBeGivenPay = (role: Role | string | null | undefined): boolean =>
  role === Role.MANAGER || role === Role.ACCOUNTANT;

const PAY_ROUTE = 'payRoute';
const reflector = new Reflector();

/**
 * Only logins canUsePay() lets in. On a controller or a route, next to
 * @UseGuards(AuthGuard, RBACGuard) and without @RequiredRoles.
 */
export const PayOnly = () => applyDecorators(SetMetadata(PAY_ROUTE, true), AccountantMay());

export const isPayRoute = (context: ExecutionContext): boolean =>
  reflector.getAllAndOverride<boolean>(PAY_ROUTE, [context.getHandler(), context.getClass()]) === true;
