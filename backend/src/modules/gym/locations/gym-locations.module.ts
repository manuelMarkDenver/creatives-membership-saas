import { Module } from '@nestjs/common';
import { GymLocationsController } from './gym-locations.controller';
import { BranchesModule } from '../../branches/branches.module';
import { PrismaModule } from '../../../core/prisma/prisma.module';
import { SubscriptionsModule } from '../../subscriptions/subscriptions.module';

@Module({
  imports: [PrismaModule, SubscriptionsModule, BranchesModule],
  controllers: [GymLocationsController],
  providers: [],
  exports: [],
})
export class GymLocationsModule {}
