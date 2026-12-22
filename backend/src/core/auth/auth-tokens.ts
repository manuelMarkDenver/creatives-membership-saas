import * as jwt from 'jsonwebtoken';
import { getJwtSecret } from './jwt-secret';

const ALGORITHM = 'HS256';
const LOGIN_TYPE = 'login';
const VIEW_AS_TYPE = 'view_as';
const LEAVE_PAGE_TYPE = 'leave_page';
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

export const LEAVE_PAGE_MINUTES = 15;

/** Whoever signed in on a place's leave page. Not a login: AuthGuard refuses it (another type). */
export interface LeavePageClaims {
  /** LeaveAccess.id, and its session at that moment. */
  accessId: string;
  session: string;
  /** LeavePage.round at that moment. */
  round: number;
}

export function signLeavePageToken(claims: LeavePageClaims): string {
  return jwt.sign({ type: LEAVE_PAGE_TYPE, ...claims }, getJwtSecret(), {
    algorithm: ALGORITHM,
    expiresIn: LEAVE_PAGE_MINUTES * 60,
  });
}

/** Throws unless the token is ours, unexpired and from the leave page. Its claims still have to be compared. */
export function verifyLeavePageToken(token: string): LeavePageClaims {
  const claims = jwt.verify(token, getJwtSecret(), {
    algorithms: [ALGORITHM],
    maxAge: LEAVE_PAGE_MINUTES * 60,
  });
  if (
    typeof claims === 'string' ||
    claims.type !== LEAVE_PAGE_TYPE ||
    typeof claims.accessId !== 'string' ||
    typeof claims.session !== 'string' ||
    typeof claims.round !== 'number'
  ) {
    throw new jwt.JsonWebTokenError('Not a leave page token');
  }
  return { accessId: claims.accessId, session: claims.session, round: claims.round };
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
