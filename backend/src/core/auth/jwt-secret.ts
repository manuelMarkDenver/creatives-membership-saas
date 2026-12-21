import { isLocalEnvironment } from './runtime-env';

/** HS256 needs a key at least as long as its 256-bit output. */
export const MIN_JWT_SECRET_LENGTH = 32;

/** Used only for local development and tests, when JWT_SECRET isn't set. */
const LOCAL_JWT_SECRET = 'local-development-only-jwt-secret';

/** The values shipped in the .env examples, and the usual placeholders. */
const PLACEHOLDER = /change[-_ ]?(me|this)|local-development-only|^your[-_ ]/i;

/**
 * The one place the JWT secret is read. Outside local development a missing, placeholder or short
 * secret is an error; main.ts calls this before the server starts.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim() ?? '';
  if (isLocalEnvironment()) return secret || LOCAL_JWT_SECRET;

  if (!secret) {
    throw new Error('JWT_SECRET is not set. Set it to a long random value.');
  }
  if (PLACEHOLDER.test(secret)) {
    throw new Error(
      'JWT_SECRET is still a placeholder. Set it to a long random value.',
    );
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET is too short. Use at least ${MIN_JWT_SECRET_LENGTH} characters.`,
    );
  }
  return secret;
}
