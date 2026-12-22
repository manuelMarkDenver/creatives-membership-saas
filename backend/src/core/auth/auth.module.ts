import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { AuthEventsService } from './auth-events.service';
import { GoogleStrategy } from './google.strategy';
import { PayPermissionController } from './pay-permission.controller';
import { PayPermissionService } from './pay-permission.service';
import { PrismaModule } from '../prisma/prisma.module';
import { EmailModule } from '../email/email.module';
import { SystemSettingsModule } from '../system-settings/system-settings.module';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    PrismaModule,
    EmailModule,
    SystemSettingsModule,
  ],
  controllers: [AuthController, PayPermissionController],
  providers: [
    AuthService,
    AuthGuard,
    AuthEventsService,
    GoogleStrategy,
    PayPermissionService,
  ],
  exports: [AuthService, AuthGuard, AuthEventsService],
})
export class AuthModule {}
