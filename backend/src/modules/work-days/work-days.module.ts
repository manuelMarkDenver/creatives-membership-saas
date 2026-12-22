import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { HolidaysController, PlaceHolidaysController } from './holidays.controller';
import { HolidaysService } from './holidays.service';
import { SchedulesController } from './schedules.controller';
import { SchedulesService } from './schedules.service';

@Module({
  imports: [PrismaModule],
  controllers: [SchedulesController, HolidaysController, PlaceHolidaysController],
  providers: [SchedulesService, HolidaysService],
})
export class WorkDaysModule {}
