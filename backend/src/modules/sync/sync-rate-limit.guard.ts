import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

/**
 * Per-terminal limit for /sync, separate from /access/check's tap limit.
 * A device syncs every minute or so plus retries; 30 requests a minute is generous.
 */
@Injectable()
export class SyncRateLimitGuard implements CanActivate {
  private readonly windowMs = 60_000;
  private readonly max = Number(process.env.SYNC_RATE_LIMIT_MAX) || 30;
  private buckets = new Map<string, { count: number; resetAtMs: number }>();

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const terminalId = req.terminalId as string | undefined;
    if (!terminalId) return true; // TerminalAuthGuard runs first and rejects unauthenticated calls

    const now = Date.now();
    const bucket = this.buckets.get(terminalId);
    if (!bucket || now >= bucket.resetAtMs) {
      this.buckets.set(terminalId, { count: 1, resetAtMs: now + this.windowMs });
      return true;
    }
    bucket.count += 1;
    if (bucket.count > this.max) {
      throw new HttpException(
        `Too many sync requests. Try again in ${Math.ceil((bucket.resetAtMs - now) / 1000)}s.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
