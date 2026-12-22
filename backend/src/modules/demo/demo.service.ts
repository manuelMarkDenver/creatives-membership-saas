import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { payPlace } from '../pay/pay-hours';
import { holdForLocking } from '../pay/pay-lock';
import { PayPremiumsService } from '../pay/pay-premiums.service';
import { PayService } from '../pay/pay.service';
import { PayThirteenthService } from '../pay/pay-thirteenth.service';
import { countingLists } from '../work-days/holidays';
import { DemoRebuildResult, rebuildDemoHistory } from './demo-history';
import { resetDemoMoney } from './demo-money';
import { finishDemoPay, resetDemoPay } from './demo-pay';
import { ensureDemoPeople } from './demo-people';

export interface DemoResetResult extends DemoRebuildResult {
  /** Pay periods locked again. */
  lockedPeriods: number;
  /** Passes sold and walk-ins, at a sample gym. */
  passes: number;
  walkIns: number;
  /** Years in it whose holidays no super admin confirmed yet: those days pay nothing. A reset never confirms them. */
  holidaysToConfirm: number[];
}

@Injectable()
export class DemoService {
  constructor(
    private prisma: PrismaService,
    readonly pay: PayService,
    readonly premiums: PayPremiumsService,
    readonly thirteenth: PayThirteenthService,
  ) {}

  /**
   * Fills a demo place so that no page is empty, the same way every time (Reset demo data): people and passes,
   * payments and walk-ins, schedules and leave, taps, and payroll. Refuses any place not flagged isDemo, so
   * nothing of a real customer can ever be wiped this way. All of it or nothing; only the ticks, typed
   * amounts and locks of a payday, and a 13th month payment, come after, and running it again puts everything right.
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
        await resetDemoPay(tx, tenantId, now, place);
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
    const lockedPeriods = isOn ? await finishDemoPay(this.prisma, this, tenantId, now) : 0;
    return { ...result, lockedPeriods, holidaysToConfirm: isOn ? await this.holidaysToConfirm(result) : [] };
  }

  private async holidaysToConfirm({ from, to }: Pick<DemoRebuildResult, 'from' | 'to'>): Promise<number[]> {
    const years = [...new Set([from, to].map((d) => Number(d.slice(0, 4))))];
    const confirmed = countingLists(await this.prisma.holidayList.findMany({ where: { status: 'CONFIRMED', year: { in: years } } }));
    return years.filter((y) => !confirmed.has(y));
  }
}
