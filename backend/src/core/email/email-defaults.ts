/**
 * Sender used when no fromEmail is saved in the email settings.
 * Set EMAIL_FROM to an address on a domain your mail provider has verified.
 * The local fallback suits Mailpit in development; it will not deliver in production.
 */
export function defaultFromEmail(): string {
  return process.env.EMAIL_FROM || 'noreply@localhost';
}
