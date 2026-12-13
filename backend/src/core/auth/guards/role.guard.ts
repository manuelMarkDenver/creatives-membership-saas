import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { hasAuthBypassHeader, isAuthBypassAllowed } from '../auth-bypass';

@Injectable()
export class RoleGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();

    // Header-based bypass is for local development only (see auth-bypass.ts).
    if (hasAuthBypassHeader(request) && isAuthBypassAllowed()) {
      return true;
    }

    const requiredRoles = this.reflector.getAllAndOverride<Role[]>('roles', [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles) {
      return true;
    }

    const { user } = request;
    return requiredRoles.some((role) => user?.role === role);
  }
}
