import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { BillingAdminController } from './billing-admin.controller';
import { BillingCronController, BillingUpkeep } from './billing-upkeep';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { BillingEventsService } from './events/billing-events.service';
import {
  PayController,
  PaymentWebhookController,
} from './payments/pay.controller';
import { PaymentsAdminController } from './payments/payments-admin.controller';
import { PaymentsService } from './payments/payments.service';
import { PaymongoProvider } from './payments/paymongo.provider';
import { ProviderRegistry } from './payments/provider-registry';

@Module({
  imports: [PrismaModule],
  controllers: [
    BillingController,
    BillingAdminController,
    PaymentsAdminController,
    PayController,
    PaymentWebhookController,
    BillingCronController,
  ],
  providers: [
    BillingService,
    BillingEventsService,
    PaymentsService,
    PaymongoProvider,
    ProviderRegistry,
    BillingUpkeep,
  ],
  exports: [BillingService],
})
export class BillingModule {}
