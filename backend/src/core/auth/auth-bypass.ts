import { isHosted } from './runtime-env';

/**
 * The x-bypass-auth header lets local tools (dev-login.html, e2e tests, Postman)
 * act as a user without a token. It must never work outside local development:
 * anything other than an explicit NODE_ENV=development (including unset) refuses it, and so does
 * running on a hosting platform, whatever NODE_ENV says.
 */
export function isAuthBypassAllowed(): boolean {
  return process.env.NODE_ENV === 'development' && !isHosted();
}

export function hasAuthBypassHeader(request: any): boolean {
  return Boolean(
    request?.headers?.['x-bypass-auth'] || request?.headers?.['X-Bypass-Auth'],
  );
}
