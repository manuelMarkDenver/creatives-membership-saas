/**
 * True only on a developer's machine or in tests: NODE_ENV is explicitly development or test, and the
 * process isn't on a hosting platform. Anything else (including unset) is treated as production, so a
 * mistyped or missing NODE_ENV on a server never turns the local shortcuts on.
 */
export function isLocalEnvironment(): boolean {
  if (isHosted()) return false;
  return (
    process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'
  );
}

/** Set by the platforms themselves (Render, Railway, Vercel), not by our own configuration. */
export function isHosted(): boolean {
  return Boolean(
    process.env.RENDER ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_ENVIRONMENT_NAME ||
      process.env.VERCEL,
  );
}
