import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { OfficialRatesModule } from '../official-rates/official-rates.module';
import { OfficialRatesService } from '../official-rates/official-rates.service';
import { OfficialRules } from './official-rules';
import { WorkDaysModule } from '../work-days/work-days.module';
import { PayBenefitsService } from './pay-benefits.service';
import { PayPremiumsService } from './pay-premiums.service';
import { PayThirteenthService } from './pay-thirteenth.service';
import { PayTaxService } from './pay-tax.service';
import { PayController } from './pay.controller';
import { PayService } from './pay.service';

@Module({
  imports: [PrismaModule, OfficialRatesModule, WorkDaysModule],
  controllers: [PayController],
  providers: [PayService, PayBenefitsService, PayPremiumsService, PayThirteenthService, PayTaxService, { provide: OfficialRules, useExisting: OfficialRatesService }],
  // For code that sets up a place, such as the demo data
  exports: [PayService, PayPremiumsService, PayThirteenthService, PayTaxService],
})
export class PayModule {}
