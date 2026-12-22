/** Who may open Staff pay. The same rule as the server's core/guard/pay-access.ts, which decides. */
export function canUsePay(user?: { role?: string | null; canManagePay?: boolean | null } | null): boolean {
  if (user?.role === 'OWNER' || user?.role === 'SUPER_ADMIN') return true
  return canBeGivenPay(user?.role) && user?.canManagePay === true
}

/** The logins an owner can let into Staff pay. */
export const canBeGivenPay = (role?: string | null): boolean => role === 'MANAGER' || role === 'ACCOUNTANT'
