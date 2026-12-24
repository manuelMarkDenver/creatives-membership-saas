import { Module, forwardRef } from '@nestjs/common';
import { AccessController } from './access.controller';
import { InventoryCardsController } from './inventory-cards.controller';
import { TerminalsAdminController } from './terminals-admin.controller';
import { InventoryOwnerController } from './inventory-owner.controller';
import { AccessService } from './access.service';
import { TerminalsService } from './terminals.service';
import { EventsService } from './events.service';
import { CardAssignmentService } from './card-assignment.service';
import { TapCooldownRepository } from './tap-cooldown.repository';
import { TapCooldownService } from './tap-cooldown.service';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { DailyModule } from '../daily/daily.module';
import { InventoryCardsService } from './inventory-cards.service';
import { AccessRateLimitGuard } from './guards/access-rate-limit.guard';
import { PairingClaimRateLimitGuard } from './guards/pairing-claim-rate-limit.guard';
import { TerminalPairingService } from './terminal-pairing.service';
import { HoursController } from './hours.controller';
import { HoursService } from './hours.service';
import { HoursCorrectionsService } from './hours-corrections.service';
import { TapsController } from './taps.controller';
import { TapsService } from './taps.service';

@Module({
  imports: [PrismaModule, forwardRef(() => DailyModule)],
  controllers: [
    AccessController,
    InventoryCardsController,
    TerminalsAdminController,
    InventoryOwnerController,
    HoursController,
    TapsController,
  ],
  providers: [
    AccessService,
    TerminalsService,
    EventsService,
    CardAssignmentService,
    TapCooldownRepository,
    TapCooldownService,
    InventoryCardsService,
    AccessRateLimitGuard,
    PairingClaimRateLimitGuard,
    TerminalPairingService,
    HoursService,
    HoursCorrectionsService,
    TapsService,
  ],
  exports: [TerminalsService, EventsService, CardAssignmentService, TerminalPairingService],
})
export class AccessModule {
}
