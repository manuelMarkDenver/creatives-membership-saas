import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { OfficialRatesModule } from '../official-rates/official-rates.module';
import { WorkDaysModule } from '../work-days/work-days.module';
import { HolidayWatchService, HolidayWatchUpkeep } from './holiday-watch.service';
import { OfficialUpdatesController } from './official-updates.controller';
import { OfficialUpdatesService } from './official-updates.service';

@Module({
  imports: [PrismaModule, OfficialRatesModule, WorkDaysModule],
  controllers: [OfficialUpdatesController],
  providers: [OfficialUpdatesService, HolidayWatchService, HolidayWatchUpkeep],
})
export class OfficialUpdatesModule {}
