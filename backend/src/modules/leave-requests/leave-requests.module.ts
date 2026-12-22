import { Module } from '@nestjs/common';
import { EmailModule } from '../../core/email/email.module';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { WorkDaysModule } from '../work-days/work-days.module';
import { LeaveAccessService } from './leave-access.service';
import { LeavePageLimits } from './leave-page-security';
import { LeavePageController } from './leave-page.controller';
import { LeavePageService } from './leave-page.service';
import { LeaveRequestsController } from './leave-requests.controller';
import { LeaveRequestsService } from './leave-requests.service';

@Module({
  imports: [PrismaModule, EmailModule, WorkDaysModule],
  controllers: [LeavePageController, LeaveRequestsController],
  providers: [LeavePageLimits, LeavePageService, LeaveRequestsService, LeaveAccessService],
})
export class LeaveRequestsModule {}
