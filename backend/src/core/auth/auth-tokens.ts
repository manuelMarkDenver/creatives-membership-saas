import * as jwt from 'jsonwebtoken';
import { getJwtSecret } from './jwt-secret';

const ALGORITHM = 'HS256';
const LOGIN_TYPE = 'login';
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
