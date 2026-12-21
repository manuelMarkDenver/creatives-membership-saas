import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { AuthGuard } from './auth.guard';
import { isAuthBypassAllowed } from './auth-bypass';
import {
  signEmailVerificationToken,
  signLoginToken,
  verifyEmailVerificationToken,
  verifyLoginToken,
} from './auth-tokens';
import { getJwtSecret } from './jwt-secret';

const SECRET = 'unit-test-secret-unit-test-secret-0123456789';
const savedEnv = { ...process.env };

beforeEach(() => {
  process.env = { ...savedEnv, NODE_ENV: 'test', JWT_SECRET: SECRET };
});
afterAll(() => {
  process.env = savedEnv;
});

const dbUser = {
  id: 'u1',
  email: 'owner@example.test',
  role: 'OWNER',
  tenantId: 't1',
  deletedAt: null as Date | null,
  gymUserBranches: [],
  gymMemberProfile: null,
};
const claims = { type: 'login', userId: dbUser.id, email: dbUser.email };

function guardFor(token: string | undefined, user: unknown = dbUser) {
  const request: any = {
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const findUnique = jest.fn().mockResolvedValue(user);
  const guard = new AuthGuard({ user: { findUnique } } as any);
  return { run: () => guard.canActivate(context), request, findUnique };
}

describe('AuthGuard login tokens', () => {
  it('accepts a valid login token and takes role and tenant from the database', async () => {
    const { run, request } = guardFor(signLoginToken(dbUser));
    await expect(run()).resolves.toBe(true);
    expect(request.user).toMatchObject({
      id: 'u1',
      role: 'OWNER',
      tenantId: 't1',
    });
  });

  it('issues tokens that last 7 days', () => {
    const decoded = jwt.decode(signLoginToken(dbUser)) as jwt.JwtPayload;
    expect(decoded.exp! - decoded.iat!).toBe(7 * 24 * 60 * 60);
  });

  const unsigned = Buffer.from(
    JSON.stringify({
      userId: dbUser.id,
      email: dbUser.email,
      timestamp: Date.now(),
    }),
  ).toString('base64');

  it.each<[string, () => string]>([
    ['the old unsigned format', () => unsigned],
    [
      'a wrong secret',
      () => jwt.sign(claims, `${SECRET}-other`, { expiresIn: '7d' }),
    ],
    [
      'algorithm none',
      () => jwt.sign(claims, '', { algorithm: 'none', expiresIn: '7d' }),
    ],
    [
      'another HMAC algorithm',
      () => jwt.sign(claims, SECRET, { algorithm: 'HS512', expiresIn: '7d' }),
    ],
    ['an expired token', () => jwt.sign(claims, SECRET, { expiresIn: -1 })],
    [
      'an email-verification token',
      () => signEmailVerificationToken(dbUser.email),
    ],
    [
      'a token with no type',
      () =>
        jwt.sign({ userId: dbUser.id, email: dbUser.email }, SECRET, {
          expiresIn: '7d',
        }),
    ],
    ['garbage', () => 'not-a-token'],
  ])('refuses %s without looking the user up', async (_name, make) => {
    const { run, findUnique } = guardFor(make());
    await expect(run()).rejects.toBeInstanceOf(UnauthorizedException);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('refuses a login token with no expiry once it is 7 days old', () => {
    const eightDaysAgo = Math.floor(Date.now() / 1000) - 8 * 24 * 60 * 60;
    const token = jwt.sign({ ...claims, iat: eightDaysAgo }, SECRET);
    expect(() => verifyLoginToken(token)).toThrow();
  });

  it.each<[string, unknown]>([
    ['a deactivated user', { ...dbUser, deletedAt: new Date() }],
    ['a user that no longer exists', null],
    ['a user whose email changed', { ...dbUser, email: 'new@example.test' }],
  ])('refuses %s', async (_name, user) => {
    await expect(
      guardFor(signLoginToken(dbUser), user).run(),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses a request with no token', async () => {
    await expect(guardFor(undefined).run()).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('does not turn a database failure into a sign-out', async () => {
    const { run, findUnique } = guardFor(signLoginToken(dbUser));
    findUnique.mockRejectedValue(new Error('database down'));
    await expect(run()).rejects.not.toBeInstanceOf(UnauthorizedException);
  });
});

describe('email-verification tokens', () => {
  it('round-trips, and refuses a login token in its place', () => {
    const token = signEmailVerificationToken(dbUser.email);
    expect(verifyEmailVerificationToken(token)).toEqual({
      email: dbUser.email,
    });
    expect(() =>
      verifyEmailVerificationToken(signLoginToken(dbUser)),
    ).toThrow();
  });
});

describe('JWT secret', () => {
  const PLATFORM_VARS = [
    'RENDER',
    'RAILWAY_ENVIRONMENT',
    'RAILWAY_ENVIRONMENT_NAME',
    'VERCEL',
  ];
  beforeEach(() => PLATFORM_VARS.forEach((k) => delete process.env[k]));

  it.each([
    undefined,
    '',
    '   ',
    'default-secret-change-me',
    'your-production-jwt-secret-change-this-in-production',
    'your-super-secure-jwt-secret-change-this-in-production',
    'short-but-random-9f2c',
  ])('refuses %p in production', (secret) => {
    process.env.NODE_ENV = 'production';
    if (secret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = secret;
    expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);
  });

  it('treats an unset or unknown NODE_ENV as production', () => {
    delete process.env.JWT_SECRET;
    process.env.NODE_ENV = '';
    expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);
    process.env.NODE_ENV = 'staging';
    expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);
  });

  it('accepts a long random secret in production', () => {
    process.env.NODE_ENV = 'production';
    expect(getJwtSecret()).toBe(SECRET);
  });

  it.each(['development', 'test'])('needs no setup in %s', (env) => {
    process.env.NODE_ENV = env;
    delete process.env.JWT_SECRET;
    expect(getJwtSecret()).toBeTruthy();
  });

  it.each(PLATFORM_VARS)(
    'NODE_ENV=development on a hosting platform (%s) allows neither the bypass nor a default secret',
    (name) => {
      process.env.NODE_ENV = 'development';
      expect(isAuthBypassAllowed()).toBe(true);
      process.env[name] = 'true';
      delete process.env.JWT_SECRET;
      expect(isAuthBypassAllowed()).toBe(false);
      expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);
    },
  );
});
