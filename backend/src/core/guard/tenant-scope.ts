import { NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';

/** The signed-in user, as far as tenant checks need to know them. */
export interface TenantCaller {
  role: Role | null;
  tenantId?: string | null;
}

/**
 * A record another tenant owns doesn't exist as far as the caller is concerned.
 * Super admins may reach every tenant.
 */
export function assertSameTenant(
  caller: TenantCaller | undefined,
  recordTenantId: string | null | undefined,
  notFoundMessage: string,
): void {
  if (caller?.role === Role.SUPER_ADMIN) return;
  if (!caller?.tenantId || recordTenantId !== caller.tenantId) {
    throw new NotFoundException(notFoundMessage);
  }
}
