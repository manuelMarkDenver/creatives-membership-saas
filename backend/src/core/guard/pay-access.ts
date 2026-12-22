import { Role } from '@prisma/client';

/** Who may see and change pay: the owner, a super admin, and logins the owner let in (User.canManagePay). */
export function canUsePay(user: { role: Role | string | null; canManagePay?: boolean | null }): boolean {
  if (user.role === Role.OWNER || user.role === Role.SUPER_ADMIN) return true;
  return (user.role === Role.MANAGER || user.role === Role.ACCOUNTANT) && user.canManagePay === true;
}
