import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Front-desk PINs for the Android app's admin mode. Format agreed with the app:
 * "pbkdf2-sha256$<iterations>$<saltB64>$<hashB64>". The server hashes, the device only verifies.
 */
export const KIOSK_PIN_ITERATIONS = 100_000;
const KEY_LENGTH = 32;
const SALT_BYTES = 16;

export function isValidKioskPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4,8}$/.test(pin);
}

export function hashKioskPin(pin: string): string {
  const salt = randomBytes(SALT_BYTES);
  const hash = pbkdf2Sync(pin, salt, KIOSK_PIN_ITERATIONS, KEY_LENGTH, 'sha256');
  return `pbkdf2-sha256$${KIOSK_PIN_ITERATIONS}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyKioskPin(pin: string, stored: string): boolean {
  const [scheme, iterations, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'pbkdf2-sha256' || !iterations || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = pbkdf2Sync(pin, Buffer.from(saltB64, 'base64'), Number(iterations), expected.length, 'sha256');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
