import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { StorageModule } from '../../core/storage/storage.module';
import { AccessModule } from '../access/access.module';
import {
  CrossBranchAdminController,
  KioskPinAdminController,
  MemberBranchAccessController,
  SyncController,
} from './sync.controller';
import { TabletsBehindController } from './tablets-behind.controller';
import { TabletsBehindService } from './tablets-behind.service';
import { SyncFixesService } from './sync-fixes.service';
import { SyncHistoryService } from './sync-history.service';
import { SyncPhotosService } from './sync-photos.service';
import { SyncPullService } from './sync-pull.service';
import { SyncPushService } from './sync-push.service';
import { SyncRateLimitGuard } from './sync-rate-limit.guard';

@Module({
  imports: [PrismaModule, AccessModule, StorageModule], // AccessModule exports TerminalsService for TerminalAuthGuard
  controllers: [SyncController, KioskPinAdminController, CrossBranchAdminController, MemberBranchAccessController, TabletsBehindController],
  providers: [TabletsBehindService, SyncFixesService, SyncHistoryService, SyncPhotosService, SyncPullService, SyncPushService, SyncRateLimitGuard],
})
export class SyncModule {}
