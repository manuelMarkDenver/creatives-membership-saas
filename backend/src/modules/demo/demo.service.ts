import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { payPlace } from '../pay/pay-hours';
import { holdForLocking } from '../pay/pay-lock';
import { PayService } from '../pay/pay.service';
import { DemoRebuildResult, rebuildDemoHistory } from './demo-history';
import { resetDemoMoney } from './demo-money';
import { lockDemoPeriods, resetDemoPay } from './demo-pay';
import { ensureDemoPeople } from './demo-people';

export interface DemoResetResult extends DemoRebuildResult {
  /** Pay periods locked again. */
  lockedPeriods: number;
  /** Passes sold and walk-ins, at a sample gym. */
  passes: number;
  walkIns: number;
}

@Injectable()
export class DemoService {
  constructor(
    private prisma: PrismaService,
    private pay: PayService,
  ) {}

  /**
   * Fills a demo place so that no page is empty, the same way every time (Reset demo data): people and passes,
   * payments and walk-ins, schedules and leave, taps, and payroll. Refuses any place not flagged isDemo, so
   * nothing of a real customer can ever be wiped this way. All of it or nothing; only locking the finished pay
   * periods comes after, and running it again puts everything right.
   */
  async reset(
    tenantId: string,
    opts: { now?: Date; seed?: number } = {},
  ): Promise<DemoResetResult> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, isDemo: true },
    });
    if (!tenant) throw new NotFoundException('Place not found');
    if (!tenant.isDemo) {
      throw new ForbiddenException('Only demo places can be reset');
    }
    const now = opts.now ?? new Date();
    const result = await this.prisma.$transaction(
      async (tx) => {
        await holdForLocking(tx, tenantId);
        // Again, with the delete itself: locked pay of a real place must never go.
        const still = await tx.tenant.findUnique({
          where: { id: tenantId },
          select: { isDemo: true },
        });
        if (!still?.isDemo) throw new ForbiddenException('Only demo places can be reset');
        const place = await ensureDemoPeople(tx, tenantId, now);
        const money = place?.isGym ? await resetDemoMoney(tx, place, now) : null;
        await resetDemoPay(tx, tenantId, now);
        const history = await rebuildDemoHistory(tx, tenantId, {
          ...opts,
          now,
          ...(place && { sample: { tx, place, money } }),
        });
        return { ...history, passes: money?.passes.length ?? 0, walkIns: money?.walkIns ?? 0 };
      },
      {
        timeout: 120_000,
        maxWait: 10_000,
      },
    );
    const { isOn } = await payPlace(this.prisma, tenantId);
    const lockedPeriods = isOn
      ? await lockDemoPeriods(this.prisma, this.pay, tenantId, now)
      : 0;
    return { ...result, lockedPeriods };
  }
}
