import {
  ExecutionContext,
  ForbiddenException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';

const ACCOUNTANT_MAY = 'accountantMay';
const reflector = new Reflector();

/**
 * Lets the Accountant login reach a route. Without it every route refuses them, new ones and ones
 * without a list of roles included. It only opens the door: the route's own checks still count.
 */
export const AccountantMay = () => SetMetadata(ACCOUNTANT_MAY, true);

/** Called by AuthGuard, so nothing that needs a sign-in can forget it. */
export function assertAccountantMay(
  context: ExecutionContext,
  role: Role | null,
): void {
  if (role !== Role.ACCOUNTANT) return;
  const may = reflector.getAllAndOverride<boolean>(ACCOUNTANT_MAY, [
    context.getHandler(),
    context.getClass(),
  ]);
  // "Access denied" keeps the website from signing them out (frontend/lib/api/client.ts)
  if (!may) {
    throw new ForbiddenException(
      'Access denied: an accountant can only open Hours and Staff pay',
    );
  }
}
