import * as jwt from 'jsonwebtoken';
import { getJwtSecret } from './jwt-secret';

const ALGORITHM = 'HS256';
const LOGIN_TYPE = 'login';
const VIEW_AS_TYPE = 'view_as';
const EMAIL_VERIFICATION_TYPE = 'email_verification';

export const LOGIN_TOKEN_LIFETIME = '7d';

export interface LoginTokenClaims {
  userId: string;
  email: string;
}

/**
 * Signed login token (the web's bearer token). It only says who the user is: role, tenant and
 * branches are read from the database on every request.
 */
export function signLoginToken(user: {
  id: string;
  email: string | null;
}): string {
  return jwt.sign(
    { type: LOGIN_TYPE, userId: user.id, email: user.email },
    getJwtSecret(),
    { algorithm: ALGORITHM, expiresIn: LOGIN_TOKEN_LIFETIME },
  );
}

/** Throws unless the token is ours, unexpired and a login token. */
export function verifyLoginToken(token: string): LoginTokenClaims {
  const claims = jwt.verify(token, getJwtSecret(), {
    algorithms: [ALGORITHM],
    maxAge: LOGIN_TOKEN_LIFETIME,
  });
  if (
    typeof claims === 'string' ||
    claims.type !== LOGIN_TYPE ||
    typeof claims.userId !== 'string' ||
    typeof claims.email !== 'string'
  ) {
    throw new jwt.JsonWebTokenError('Not a login token');
  }
  return { userId: claims.userId, email: claims.email };
}

export interface ViewAsTokenClaims extends LoginTokenClaims {
  sessionId: string;
}

/** For a super admin viewing a place as its owner. Works only while that session is open. */
export function signViewAsToken(
  admin: { id: string; email: string | null },
  sessionId: string,
): string {
  return jwt.sign(
    { type: VIEW_AS_TYPE, userId: admin.id, email: admin.email, sessionId },
    getJwtSecret(),
    { algorithm: ALGORITHM, expiresIn: '12h' },
  );
}

/** The claims, or null when it is another kind of token. Throws when ours but no longer valid. */
export function readViewAsToken(token: string): ViewAsTokenClaims | null {
  const unverified = jwt.decode(token);
  if (
    !unverified ||
    typeof unverified === 'string' ||
    unverified.type !== VIEW_AS_TYPE
  ) {
    return null;
  }
  const claims = jwt.verify(token, getJwtSecret(), {
    algorithms: [ALGORITHM],
  }) as jwt.JwtPayload & ViewAsTokenClaims;
  return {
    userId: claims.userId,
    email: claims.email,
    sessionId: claims.sessionId,
  };
}

export function signEmailVerificationToken(email: string): string {
  return jwt.sign({ email, type: EMAIL_VERIFICATION_TYPE }, getJwtSecret(), {
    algorithm: ALGORITHM,
    expiresIn: '24h',
  });
}

/** Throws unless the token is ours, unexpired and an email-verification token. */
export function verifyEmailVerificationToken(token: string): { email: string } {
  const claims = jwt.verify(token, getJwtSecret(), {
    algorithms: [ALGORITHM],
  });
  if (
    typeof claims === 'string' ||
    claims.type !== EMAIL_VERIFICATION_TYPE ||
    typeof claims.email !== 'string'
  ) {
    throw new jwt.JsonWebTokenError('Not an email verification token');
  }
  return { email: claims.email };
}
