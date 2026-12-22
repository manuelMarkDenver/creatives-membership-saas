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
import { lockDemoPeriods, resetDemoPay } from './demo-pay';

export interface DemoResetResult extends DemoRebuildResult {
  /** Pay periods locked again. */
  lockedPeriods: number;
}

@Injectable()
export class DemoService {
  constructor(
    private prisma: PrismaService,
    private pay: PayService,
  ) {}

  /**
   * Resets a demo place's history and payroll (Reset demo data). Refuses any place not flagged isDemo, so a
   * real customer's taps and pay records can never be wiped this way. Taps, rates and benefits are all or
   * nothing; locking the finished pay periods comes after, and running it again puts everything right.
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
        await resetDemoPay(tx, tenantId, now);
        return rebuildDemoHistory(tx, tenantId, { ...opts, now });
      },
      {
        timeout: 60_000,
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
