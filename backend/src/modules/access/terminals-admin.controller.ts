import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../../core/auth/auth.guard';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { Role } from '@prisma/client';
import { TerminalsService } from './terminals.service';
import { TerminalPairingService } from './terminal-pairing.service';

@Controller('admin/terminals')
@UseGuards(AuthGuard, RBACGuard)
export class TerminalsAdminController {
  constructor(
    private terminalsService: TerminalsService,
    private pairingService: TerminalPairingService,
  ) {}

  @Get()
  @RequiredRoles(Role.SUPER_ADMIN)
  async list(
    @Query('tenantId') tenantId: string,
    @Query('branchId') branchId?: string,
  ) {
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return this.terminalsService.listTerminals({ tenantId, branchId });
  }

  @Post()
  @RequiredRoles(Role.SUPER_ADMIN)
  async create(
    @Body() body: { tenantId: string; branchId: string; name: string },
  ) {
    const terminal = await this.terminalsService.createTerminal({
      tenantId: body.tenantId,
      branchId: body.branchId,
      name: body.name,
    });
    const pairing = await this.pairingService.createCode({ tenantId: body.tenantId, terminalId: terminal.id });
    return { ...terminal, pairingCode: pairing.code, pairingCodeExpiresAt: pairing.expiresAt };
  }

  /** A fresh short code (valid 15 minutes) for pairing a tablet with this terminal. */
  @Post(':terminalId/pairing-code')
  @RequiredRoles(Role.SUPER_ADMIN)
  async pairingCode(@Param('terminalId') terminalId: string, @Body() body: { tenantId: string }) {
    if (!body?.tenantId) throw new BadRequestException('tenantId is required');
    return this.pairingService.createCode({ tenantId: body.tenantId, terminalId });
  }

  @Post(':terminalId/rotate-secret')
  @RequiredRoles(Role.SUPER_ADMIN)
  async rotateSecret(
    @Param('terminalId') terminalId: string,
    @Body() body: { tenantId: string },
  ) {
    return this.terminalsService.rotateTerminalSecret({
      tenantId: body.tenantId,
      terminalId,
    });
  }

  @Delete(':terminalId')
  @RequiredRoles(Role.SUPER_ADMIN)
  async remove(@Param('terminalId') terminalId: string, @Query('tenantId') tenantId: string) {
    if (!tenantId) throw new BadRequestException('tenantId is required');
    return this.terminalsService.removeTerminal({ tenantId, terminalId });
  }

  @Patch(':terminalId')
  @RequiredRoles(Role.SUPER_ADMIN)
  async update(
    @Param('terminalId') terminalId: string,
    @Body()
    body: {
      tenantId: string;
      name?: string;
      isActive?: boolean;
      branchId?: string;
    },
  ) {
    return this.terminalsService.updateTerminal({
      tenantId: body.tenantId,
      terminalId,
      name: body.name,
      isActive: body.isActive,
      branchId: body.branchId,
    });
  }
}
