import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../guard/rbac.guard';
import { Role } from '@prisma/client';
import { hasAuthBypassHeader, isAuthBypassAllowed } from './auth-bypass';
import { LoginTokenClaims, verifyLoginToken } from './auth-tokens';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();

    // Header-based bypass is for local development only (see auth-bypass.ts).
    if (hasAuthBypassHeader(request)) {
      if (!isAuthBypassAllowed()) {
        throw new UnauthorizedException('Auth bypass is disabled');
      }
      // Check for specific user email in bypass header
      const bypassUserEmail =
        request.headers['x-bypass-user'] ||
        request.headers['X-Bypass-User'] ||
        request.headers['x-user-email'] ||
        request.headers['X-User-Email'];

      let bypassUser: AuthenticatedUser;

      if (bypassUserEmail) {
        const targetUser = await this.prisma.user.findFirst({
          where: { email: bypassUserEmail },
          include: {
            gymUserBranches: { include: { branch: true } },
            gymMemberProfile: true,
          },
        });

        if (targetUser) {
          bypassUser = {
            id: targetUser.id,
            email: targetUser.email || bypassUserEmail,
            role: (targetUser.role as Role) || Role.CLIENT,
            tenantId:
              targetUser.tenantId ||
              targetUser.gymMemberProfile?.tenantId ||
              null,
            branchAccess: targetUser.gymUserBranches.map((ub) => ({
              branchId: ub.branchId,
              accessLevel: ub.accessLevel,
              permissions: (ub.permissions as Record<string, boolean>) || {},
              isPrimary: ub.isPrimary,
            })),
          };
        } else {
          throw new UnauthorizedException(
            `Bypass user not found: ${bypassUserEmail}`,
          );
        }
      } else {
        // Default to owner for testing
        const ownerUser = await this.prisma.user.findFirst({
          where: { email: 'owner@muscle-mania.com' },
          include: {
            gymUserBranches: { include: { branch: true } },
            gymMemberProfile: true,
          },
        });

        if (ownerUser) {
          bypassUser = {
            id: ownerUser.id,
            email: ownerUser.email || 'owner@muscle-mania.com',
            role: (ownerUser.role as Role) || Role.OWNER,
            tenantId:
              ownerUser.tenantId ||
              ownerUser.gymMemberProfile?.tenantId ||
              null,
            branchAccess: ownerUser.gymUserBranches.map((ub) => ({
              branchId: ub.branchId,
              accessLevel: ub.accessLevel,
              permissions: (ub.permissions as Record<string, boolean>) || {},
              isPrimary: ub.isPrimary,
            })),
          };
        } else {
          throw new UnauthorizedException('Default owner user not found');
        }
      }

      request.user = bypassUser;
      return true;
    }

    // Extract token from Authorization header
    const token = this.extractTokenFromHeader(request);
    if (!token) {
      throw new UnauthorizedException('Access token is required');
    }

    let claims: LoginTokenClaims;
    try {
      claims = verifyLoginToken(token);
    } catch {
      throw new UnauthorizedException('Authentication failed');
    }

    // The token only identifies the user: role, tenant and branches always come from the database.
    const targetUser = await this.prisma.user.findUnique({
      where: { id: claims.userId },
      include: {
        gymUserBranches: { include: { branch: true } },
        gymMemberProfile: true,
      },
    });

    // Unknown or deactivated user, or their email changed since the token was issued.
    if (
      !targetUser ||
      targetUser.deletedAt ||
      targetUser.email !== claims.email
    ) {
      throw new UnauthorizedException('Authentication failed');
    }

    const authenticatedUser: AuthenticatedUser = {
      id: targetUser.id,
      email: targetUser.email,
      role: targetUser.role as Role,
      tenantId:
        targetUser.tenantId || targetUser.gymMemberProfile?.tenantId || null,
      branchAccess: targetUser.gymUserBranches.map((ub) => ({
        branchId: ub.branchId,
        accessLevel: ub.accessLevel,
        permissions: (ub.permissions as Record<string, boolean>) || {},
        isPrimary: ub.isPrimary,
      })),
    };

    request.user = authenticatedUser;
    return true;
  }

  private extractTokenFromHeader(request: any): string | undefined {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return undefined;
    }
    return authHeader.substring(7); // Remove 'Bearer ' prefix
  }
}
