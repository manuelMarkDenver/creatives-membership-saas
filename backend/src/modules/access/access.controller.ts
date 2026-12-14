import {
  Controller,
  Post,
  Body,
  Headers,
  UseGuards,
  Param,
  Patch,
  Req,
} from '@nestjs/common';
import { AccessService } from './access.service';
import { TerminalsService } from './terminals.service';
import { TerminalAuthGuard } from './guards/terminal-auth.guard';
import { AccessRateLimitGuard } from './guards/access-rate-limit.guard';
import { PairingClaimRateLimitGuard } from './guards/pairing-claim-rate-limit.guard';
import { TerminalPairingService } from './terminal-pairing.service';
import { CardAssignmentService } from './card-assignment.service';
import {
  CheckAccessDto,
  CheckAccessResponseDto,
  PingResponseDto,
} from './dto/access.dto';

@Controller('access')
export class AccessController {
  constructor(
    private accessService: AccessService,
    private terminalsService: TerminalsService,
    private pairingService: TerminalPairingService,
  ) {}

  /** A new tablet exchanges a short pairing code (from the admin web or its QR) for terminal credentials. */
  @Post('terminals/claim')
  @UseGuards(PairingClaimRateLimitGuard)
  claimPairingCode(@Body() body: { code?: unknown }) {
    return this.pairingService.claim(body?.code);
  }

  @Post('check')
  @UseGuards(TerminalAuthGuard, AccessRateLimitGuard)
  async checkCardAccess(
    @Body() body: CheckAccessDto,
    @Req() req: any,
  ): Promise<CheckAccessResponseDto> {
    const terminalId = req.terminalId;
    return this.accessService.checkAccess(terminalId, body.cardUid);
  }

  @Post('terminals/ping')
  @UseGuards(TerminalAuthGuard, AccessRateLimitGuard)
  async pingTerminal(@Req() req: any): Promise<PingResponseDto> {
    const terminal = req.terminal;
    return {
      id: terminal.id,
      name: terminal.name,
      gymId: terminal.gymId,
      gymName: terminal.gym.name,
      tenantId: terminal.tenantId ?? terminal.gym.tenantId,
      serverTime: Date.now(),
    };
  }
}
