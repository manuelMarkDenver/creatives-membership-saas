import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { OfficialRules } from './official-rules';
import { PayBenefitsService } from './pay-benefits.service';
import { PayController } from './pay.controller';
import { PayService } from './pay.service';

@Module({
  imports: [PrismaModule],
  controllers: [PayController],
  providers: [PayService, PayBenefitsService, OfficialRules],
})
export class PayModule {}
