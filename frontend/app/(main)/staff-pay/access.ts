/** Who may open Staff pay, as on the server (core/guard/pay-access.ts). The server checks it on every request. */
export const canUsePay = (user: { role?: string | null; canManagePay?: boolean | null }) =>
  user.role === 'OWNER' ||
  user.role === 'SUPER_ADMIN' ||
  ((user.role === 'MANAGER' || user.role === 'ACCOUNTANT') && user.canManagePay === true)
