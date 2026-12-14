import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { AccessModule } from '../access/access.module';
import {
  CrossBranchAdminController,
  KioskPinAdminController,
  MemberBranchAccessController,
  SyncController,
} from './sync.controller';
import { SyncPullService } from './sync-pull.service';
import { SyncPushService } from './sync-push.service';
import { SyncRateLimitGuard } from './sync-rate-limit.guard';

@Module({
  imports: [PrismaModule, AccessModule], // AccessModule exports TerminalsService for TerminalAuthGuard
  controllers: [SyncController, KioskPinAdminController, CrossBranchAdminController, MemberBranchAccessController],
  providers: [SyncPullService, SyncPushService, SyncRateLimitGuard],
})
export class SyncModule {}
