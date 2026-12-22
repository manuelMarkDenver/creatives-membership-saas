import { HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomBytes, randomInt } from 'crypto';
import type { Request } from 'express';
import { isIP } from 'net';
import { getJwtSecret } from '../../core/auth/jwt-secret';
import type { PrismaService } from '../../core/prisma/prisma.service';

/** What keeps strangers out of the leave page: anyone on the internet can call it. */

const MINUTE = 60 * 1000;
export const MAX_TRIES = 5;
export const BLOCK_MINUTES = 15;
export const CODE_HOURS = 24;

// ---- Where a request comes from

/**
 * The caller's address, for limits. Render's proxy adds to X-Forwarded-For what the caller sent, so that header is
 * never read. Cloudflare, which is in front of every Render service, sets CF-Connecting-IP itself and drops one
 * the caller sent. Anywhere else nobody guarantees that, so only the connection counts.
 */
export function callerAddress(req: Pick<Request, 'headers' | 'socket'>): string {
  const set = process.env.RENDER ? req.headers['cf-connecting-ip'] : undefined;
  const address = typeof set === 'string' && isIP(set.trim()) ? set.trim() : (req.socket?.remoteAddress ?? 'unknown');
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (v4 || isIP(address) !== 6) return v4 ?? address;
  // One IPv6 customer has at least a /64 of addresses to pick from
  const [head, tail] = address.toLowerCase().split('%')[0].split('::');
  const groups = head ? head.split(':') : [];
  const rest = tail ? tail.split(':') : [];
  const all = tail === undefined ? groups : [...groups, ...Array<string>(Math.max(0, 8 - groups.length - rest.length)).fill('0'), ...rest];
  return `${all.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// ---- Limits per address and per place, in memory: one server, and the count per employee code is in the database

class Limit {
  private counts = new Map<string, { n: number; until: number }>();
  constructor(
    private max: number,
    private windowMs: number,
  ) {}

  take(key: string): boolean {
    const now = Date.now();
    if (this.counts.size > 10_000) for (const [k, c] of this.counts) if (c.until <= now) this.counts.delete(k);
    let c = this.counts.get(key);
    if (!c || c.until <= now) this.counts.set(key, (c = { n: 0, until: now + this.windowMs }));
    c.n += 1;
    return c.n <= this.max;
  }

  /** It was not a wrong try after all. */
  giveBack(key: string) {
    const c = this.counts.get(key);
    if (c && c.n > 0) c.n -= 1;
  }

  clear() {
    this.counts.clear();
  }
}

@Injectable()
export class LeavePageLimits {
  /** Everything on the page. A whole office can share one address. */
  private calls = new Limit(600, 10 * MINUTE);
  private wrongPerAddress = new Limit(30, 10 * MINUTE);
  private wrongPerPlace = new Limit(60, 10 * MINUTE);

  call(address: string) {
    if (!this.calls.take(address)) throw tooMany();
  }

  /** Counted before looking, so many at once can't get past it. Right ones are given back. */
  tryToSignIn(address: string, tenantId: string): () => void {
    const [a, b] = [this.wrongPerAddress.take(address), this.wrongPerPlace.take(tenantId)];
    if (!a || !b) throw tooMany();
    return () => {
      this.wrongPerAddress.giveBack(address);
      this.wrongPerPlace.giveBack(tenantId);
    };
  }

  /** For tests, which all come from one address. */
  clear() {
    for (const l of [this.calls, this.wrongPerAddress, this.wrongPerPlace]) l.clear();
  }
}

// ---- Tries with one employee code

/** Case and spaces around it don't matter. The same here and in the search, or a code would get more tries. */
export const plainCode = (typed: string) => typed.trim().toLowerCase();

export const codeKey = (tenantId: string, typed: string) =>
  createHmac('sha256', getJwtSecret()).update(`leave-try:${tenantId}:${plainCode(typed)}`).digest('hex');

/**
 * Takes one of the tries of an employee code, in one statement, before anything is compared. Guesses sent together
 * each take their own. False once they are used up: then nothing is compared for 15 minutes, right or wrong.
 */
export async function takeTry(prisma: PrismaService, tenantId: string, key: string): Promise<{ allowed: boolean; isLast: boolean }> {
  const now = new Date().toISOString();
  const until = new Date(Date.now() + BLOCK_MINUTES * MINUTE).toISOString();
  const old = new Date(Date.now() - BLOCK_MINUTES * MINUTE).toISOString();
  const [{ tries }] = await prisma.$queryRaw<{ tries: number }[]>`
    INSERT INTO "LeaveSignInTry" AS t ("tenantId", "codeKey", "tries", "lastTryAt")
    VALUES (${tenantId}, ${key}, 1, ${now}::timestamp)
    ON CONFLICT ("tenantId", "codeKey") DO UPDATE SET
      "tries" = CASE
        WHEN t."blockedUntil" <= ${now}::timestamp OR (t."blockedUntil" IS NULL AND t."lastTryAt" <= ${old}::timestamp) THEN 1
        ELSE LEAST(t."tries" + 1, 1000) END,
      "blockedUntil" = CASE
        WHEN t."blockedUntil" <= ${now}::timestamp THEN NULL
        WHEN t."blockedUntil" IS NULL AND t."lastTryAt" > ${old}::timestamp AND t."tries" + 1 >= ${MAX_TRIES} THEN ${until}::timestamp
        ELSE t."blockedUntil" END,
      "lastTryAt" = ${now}::timestamp
    RETURNING "tries"`;
  return { allowed: tries <= MAX_TRIES, isLast: tries === MAX_TRIES };
}

// ---- PINs and one-time codes

/** Six digits that aren't among the first anyone would try. */
export function isWeakPin(pin: string): boolean {
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((n, i) => (n - d[i] + 10) % 10);
  return (
    steps.every((s) => s === steps[0]) || // 000000, 123456, 987654, 246802
    /^(\d\d)\1\1$/.test(pin) || // 121212
    /^(\d{3})\1$/.test(pin) || // 123123
    /^(\d)\1\1(\d)\2\2$/.test(pin) || // 111222
    /^(\d)\1(\d)\2(\d)\3$/.test(pin) // 112233
  );
}

/** Without letters and digits that look alike. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const makeOneTimeCode = () => {
  const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  return `${code.slice(0, 4)}-${code.slice(4)}`;
};
export const plainOneTimeCode = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const makeLink = () => randomBytes(32).toString('hex');

// ---- Refusals. None says whether a code exists

const refuse = (statusCode: HttpStatus, code: string, message: string) => new HttpException({ statusCode, code, message }, statusCode);

const tooMany = () => refuse(HttpStatus.TOO_MANY_REQUESTS, 'TOO_MANY', 'Too many tries. Wait 10 minutes, then try again.');
export const blocked = () =>
  refuse(
    HttpStatus.TOO_MANY_REQUESTS,
    'BLOCKED',
    `Too many wrong tries with this employee code. Wait ${BLOCK_MINUTES} minutes, then try again.`,
  );
export const wrongSignIn = (isOneTime: boolean) =>
  refuse(
    HttpStatus.UNAUTHORIZED,
    'WRONG',
    isOneTime
      ? 'That did not work. Check your employee code and the one-time code. If it is old, ask for a new one.'
      : 'That did not work. Check your employee code and PIN.',
  );
export const signedOut = () => new UnauthorizedException({ statusCode: 401, code: 'SIGNED_OUT', message: 'Please sign in again.' });
export const noPage = () => new NotFoundException('This page is not in use. Ask your manager for the right link.');
