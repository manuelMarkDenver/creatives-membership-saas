import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DemoRebuildResult, rebuildDemoHistory } from './demo-history';

@Injectable()
export class DemoService {
  constructor(private prisma: PrismaService) {}

  /**
   * Resets a demo place's history (Reset demo data). Refuses any place not flagged isDemo, so a
   * real customer's taps can never be wiped this way. All or nothing.
   */
  async reset(
    tenantId: string,
    opts: { now?: Date; seed?: number } = {},
  ): Promise<DemoRebuildResult> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, isDemo: true },
    });
    if (!tenant) throw new NotFoundException('Place not found');
    if (!tenant.isDemo) {
      throw new ForbiddenException('Only demo places can be reset');
    }
    return this.prisma.$transaction(
      (tx) => rebuildDemoHistory(tx, tenantId, opts),
      {
        timeout: 60_000,
        maxWait: 10_000,
      },
    );
  }
}
