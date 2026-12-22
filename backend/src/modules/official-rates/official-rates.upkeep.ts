import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { isLocalEnvironment } from '../../core/auth/runtime-env';
import { RatePagesService } from './rate-pages.service';

const HOUR = 60 * 60 * 1000;
/** Whoever woke the server up goes first. */
const AFTER_START = 30 * 1000;

/**
 * A weekly look at pages of others. The server sleeps when nobody uses it, so "weekly" is kept in the
 * database, not in a timer: it looks for pages that are due soon after every start and then every hour. The
 * outside cron of billing-upkeep.ts wakes the server a few times a day, which is a start too.
 * Not on a developer's computer or in tests, so those never visit the official sites by themselves.
 */
export abstract class WeeklyLook implements OnApplicationBootstrap, OnModuleDestroy {
  private timers: NodeJS.Timeout[] = [];

  /** Looks at what is due. Never throws. */
  protected abstract look(): Promise<void>;

  onApplicationBootstrap() {
    if (isLocalEnvironment()) return;
    const run = () => void this.look();
    this.timers = [setTimeout(run, AFTER_START), setInterval(run, HOUR)];
    for (const t of this.timers) t.unref();
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }
}

/** The official pages of SSS, PhilHealth and Pag-IBIG. */
@Injectable()
export class OfficialRatesUpkeep extends WeeklyLook {
  constructor(private pages: RatePagesService) {
    super();
  }

  protected look() {
    return this.pages.checkDue();
  }
}
