import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { OfficialRatesModule } from '../official-rates/official-rates.module';
import { OfficialRatesService } from '../official-rates/official-rates.service';
import { OfficialRules } from './official-rules';
import { PayBenefitsService } from './pay-benefits.service';
import { PayController } from './pay.controller';
import { PayService } from './pay.service';

@Module({
  imports: [PrismaModule, OfficialRatesModule],
  controllers: [PayController],
  providers: [PayService, PayBenefitsService, { provide: OfficialRules, useExisting: OfficialRatesService }],
  exports: [PayService],
})
export class PayModule {}
