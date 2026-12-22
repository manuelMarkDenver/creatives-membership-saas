import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { HolidaysController, PlaceHolidaysController } from './holidays.controller';
import { HolidaysService } from './holidays.service';
import { SchedulesController } from './schedules.controller';
import { SchedulesService } from './schedules.service';
import { LeaveService } from './leave.service';
import { WorkDaysController } from './work-days.controller';
import { WorkDaysService } from './work-days.service';

@Module({
  imports: [PrismaModule],
  controllers: [SchedulesController, HolidaysController, PlaceHolidaysController, WorkDaysController],
  providers: [SchedulesService, HolidaysService, LeaveService, WorkDaysService],
  exports: [WorkDaysService, HolidaysService, LeaveService],
})
export class WorkDaysModule {}
