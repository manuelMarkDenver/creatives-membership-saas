import { Global, Module } from '@nestjs/common';
import { TenantsService } from './tenants.service';
import { TenantsController } from './tenants.controller';
import { OwnerTenantsController } from './owner-tenants.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { EmailModule } from '../email/email.module';
import { BillingModule } from '../../modules/billing/billing.module';

@Global()
@Module({
  imports: [
    PrismaModule,
    AuthModule,
    EmailModule,
    BillingModule,
  ],
  controllers: [OwnerTenantsController, TenantsController],
  providers: [TenantsService],
  exports: [TenantsService],
})
export class TenantsModule {}
