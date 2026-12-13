import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from './auth.guard';
import { RoleGuard } from './guards/role.guard';

function contextWithHeaders(headers: Record<string, string>): ExecutionContext {
  const request = { headers };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

describe('x-bypass-auth header', () => {
  const originalEnv = process.env.NODE_ENV;
  const prisma = {
    user: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'u1',
        email: 'owner@example.com',
        role: 'OWNER',
        tenantId: 't1',
        gymUserBranches: [],
        gymMemberProfile: null,
      }),
    },
  };
  const bypassHeaders = {
    'x-bypass-auth': 'true',
    'x-bypass-user': 'owner@example.com',
  };

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  it.each(['production', 'test', ''])(
    'is refused by AuthGuard when NODE_ENV=%p',
    async (env) => {
      process.env.NODE_ENV = env;
      const guard = new AuthGuard(prisma as any);
      await expect(
        guard.canActivate(contextWithHeaders(bypassHeaders)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );

  it('is accepted by AuthGuard in development', async () => {
    process.env.NODE_ENV = 'development';
    const guard = new AuthGuard(prisma as any);
    await expect(
      guard.canActivate(contextWithHeaders(bypassHeaders)),
    ).resolves.toBe(true);
  });

  it('does not skip RoleGuard checks in production', () => {
    process.env.NODE_ENV = 'production';
    const reflector = { getAllAndOverride: () => ['SUPER_ADMIN'] };
    const guard = new RoleGuard(reflector as unknown as Reflector);
    expect(guard.canActivate(contextWithHeaders(bypassHeaders))).toBe(false);
  });
});
