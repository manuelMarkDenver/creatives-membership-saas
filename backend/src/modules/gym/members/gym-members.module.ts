import { Module } from '@nestjs/common';
import { GymMembersController } from './gym-members.controller';
import { AdminMembersController } from './admin-members.controller';
import { GymMembersService } from './gym-members.service';
import { PrismaModule } from '../../../core/prisma/prisma.module';
import { SupabaseModule } from '../../../core/supabase/supabase.module';
import { EmailModule } from '../../../core/email/email.module';
import { AccessModule } from '../../access/access.module';
import { BillingModule } from '../../billing/billing.module';

@Module({
  imports: [PrismaModule, SupabaseModule, EmailModule, AccessModule, BillingModule],
  controllers: [GymMembersController, AdminMembersController],
  providers: [GymMembersService],
  exports: [GymMembersService],
})
export class GymMembersModule {}
