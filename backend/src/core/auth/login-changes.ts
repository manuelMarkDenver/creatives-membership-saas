import { Prisma, Role } from '@prisma/client';
import { canBeGivenPay } from '../guard/pay-access';

/** What an owner changed about a login. Kept in AuthEvent: userId is who did it, meta.loginId whose login. */
export function recordLoginChange(
  db: Prisma.TransactionClient,
  change: {
    type: 'PAY_ACCESS_GIVEN' | 'PAY_ACCESS_TAKEN' | 'LOGIN_ROLE';
    tenantId: string | null;
    byUserId?: string;
    loginId: string;
    meta?: Prisma.InputJsonObject;
  },
) {
  const { type, tenantId, byUserId, loginId, meta } = change;
  return db.authEvent.create({
    data: { type, tenantId, userId: byUserId, meta: { ...meta, loginId } },
  });
}

/**
 * What goes away with a role or a move to another place. Staff pay never comes along to a login that
 * can't have it, or it would be back if someone made them a manager again; an accountant has no tablet PIN.
 */
export function lostWith(
  user: { role: Role | null; tenantId: string | null },
  change: { role?: Role; tenantId?: string },
): { canManagePay?: false; kioskPinHash?: null } {
  const role = change.role ?? user.role;
  const moved = !!change.tenantId && change.tenantId !== user.tenantId;
  return {
    ...((moved || !canBeGivenPay(role)) && { canManagePay: false }),
    ...(role === Role.ACCOUNTANT && { kioskPinHash: null }),
  };
}
