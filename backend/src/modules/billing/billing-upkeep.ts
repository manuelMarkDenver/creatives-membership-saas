import {
  Controller,
  Headers,
  HttpCode,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { BillingEventsService } from './events/billing-events.service';
import { PaymentsService } from './payments/payments.service';

const EVERY_MS = 15 * 60 * 1000;

/**
 * The work that goes by the clock: notices about periods that end, events that need another try, and
 * checkouts that should be closed. The server sleeps when nobody uses it, so its own timer is not
 * enough: an outside cron calls POST /api/v1/cron/billing a few times a day, which also wakes it.
 * It runs once at every start too, so whatever was missed is caught up. Running it often is harmless.
 */
@Injectable()
export class BillingUpkeep implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BillingUpkeep.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private events: BillingEventsService,
    private payments: PaymentsService,
  ) {}

  onApplicationBootstrap() {
    void this.run();
    this.timer = setInterval(() => void this.run(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Never throws. Sending and closing go on after it returns. */
  async run(now = new Date()): Promise<{ notices: number }> {
    let notices = 0;
    try {
      notices = await this.events.writeNotices(now);
    } catch (error) {
      this.logger.error(`Billing notices failed: ${String(error)}`);
    }
    this.events.kick();
    void this.payments
      .closeLeftovers()
      .catch((error) =>
        this.logger.error(`Closing checkouts failed: ${String(error)}`),
      );
    return { notices };
  }
}

const digest = (text: string) => createHash('sha256').update(text).digest();

@Controller('cron')
export class BillingCronController {
  constructor(private upkeep: BillingUpkeep) {}

  /** Refuses everyone while CRON_SECRET is unset. */
  @Post('billing')
  @HttpCode(200)
  run(@Headers('x-cron-secret') given?: string) {
    const secret = process.env.CRON_SECRET?.trim();
    if (!secret || !given || !timingSafeEqual(digest(given), digest(secret))) {
      throw new UnauthorizedException('Refused');
    }
    return this.upkeep.run();
  }
}
