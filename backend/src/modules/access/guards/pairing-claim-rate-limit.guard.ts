import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';

const WINDOW_MS = 10 * 60 * 1000;
const PER_IP = 10;
const GLOBAL = 200; // bounds brute force across many addresses

/** Pairing-code claims are unauthenticated: limit guesses per address and overall. */
@Injectable()
export class PairingClaimRateLimitGuard implements CanActivate {
  private byIp = new Map<string, { count: number; resetAt: number }>();
  private global = { count: 0, resetAt: 0 };

  private clientIp(req: any): string {
    // Behind Render's proxy the real client is the LAST x-forwarded-for entry (earlier ones are client-supplied).
    const xff = req.headers?.['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const parts = xff.split(',').map((p) => p.trim()).filter(Boolean);
      if (parts.length) return parts[parts.length - 1];
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  canActivate(context: ExecutionContext): boolean {
    const now = Date.now();
    if (now >= this.global.resetAt) this.global = { count: 0, resetAt: now + WINDOW_MS };
    const ip = this.clientIp(context.switchToHttp().getRequest());
    let bucket = this.byIp.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + WINDOW_MS };
      this.byIp.set(ip, bucket);
    }
    bucket.count += 1;
    this.global.count += 1;
    if (bucket.count > PER_IP || this.global.count > GLOBAL) {
      throw new HttpException('Too many pairing attempts. Wait a few minutes and try again.', HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
