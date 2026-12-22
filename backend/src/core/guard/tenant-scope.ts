import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';

/** The signed-in user, as far as tenant checks need to know them. */
export interface TenantCaller {
  id?: string;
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

/**
 * The place a request is about: the caller's own, always. A super admin has none of their own and
 * works on the one picked in the menu (x-tenant-id).
 */
export function placeOf(
  caller: TenantCaller,
  pickedPlace: string | undefined,
): string {
  const place =
    caller.role === Role.SUPER_ADMIN ? pickedPlace : caller.tenantId;
  if (!place) throw new BadRequestException('Pick a place first');
  return place;
}
