import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { AuthenticatedUser, RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import { PrismaService } from '../../core/prisma/prisma.service';
import { TerminalAuthGuard } from '../access/guards/terminal-auth.guard';
import { hashKioskPin, isValidKioskPin } from './kiosk-pin';
import { SyncPullService } from './sync-pull.service';
import { SyncPushService } from './sync-push.service';
import { SyncRateLimitGuard } from './sync-rate-limit.guard';
import { MAX_PUSH_BATCH, PullResult, PushResult } from './sync.types';

/** The tenant a terminal belongs to (older terminals only carry it on their branch). */
function terminalTenantId(terminal: any): string {
  return terminal.tenantId ?? terminal.gym?.tenantId;
}

/** Offline-first sync for the Android app. Auth: x-terminal-id-encoded + x-terminal-secret-encoded. */
@Controller('sync')
@UseGuards(TerminalAuthGuard, SyncRateLimitGuard)
export class SyncController {
  constructor(
    private pullService: SyncPullService,
    private pushService: SyncPushService,
  ) {}

  @Get('pull')
  pull(@Req() req: any, @Query('cursor') cursor?: string): Promise<PullResult> {
    return this.pullService.pull(terminalTenantId(req.terminal), cursor || null);
  }

  @Post('push')
  @HttpCode(200)
  push(@Req() req: any, @Body() body: { events?: unknown }): Promise<PushResult> {
    if (!Array.isArray(body?.events)) throw new BadRequestException('Body must be { events: [...] }');
    if (body.events.length > MAX_PUSH_BATCH) {
      throw new BadRequestException(`At most ${MAX_PUSH_BATCH} events per push`);
    }
    return this.pushService.push(
      { tenantId: terminalTenantId(req.terminal), terminalId: req.terminalId },
      body.events,
    );
  }
}

/** Owners set the front-desk PIN staff use to open admin mode on the Android app. */
@Controller('admin/staff')
@UseGuards(AuthGuard, RBACGuard)
export class KioskPinAdminController {
  constructor(private prisma: PrismaService) {}

  private async target(req: { user: AuthenticatedUser }, userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true, role: true, deletedAt: true },
    });
    if (!user || user.deletedAt || !['OWNER', 'MANAGER', 'STAFF'].includes(String(user.role))) {
      throw new NotFoundException('Staff member not found');
    }
    if (req.user.role !== Role.SUPER_ADMIN && user.tenantId !== req.user.tenantId) {
      throw new ForbiddenException('Staff member is not in your gym');
    }
    return user;
  }

  @Put(':userId/kiosk-pin')
  @RequiredRoles(Role.SUPER_ADMIN, Role.OWNER)
  async setPin(@Req() req: any, @Param('userId') userId: string, @Body() body: { pin?: unknown }) {
    if (!isValidKioskPin(body?.pin)) throw new BadRequestException('PIN must be 4 to 8 digits');
    const user = await this.target(req, userId);
    await this.prisma.user.update({ where: { id: user.id }, data: { kioskPinHash: hashKioskPin(body.pin) } });
    return { success: true };
  }

  @Delete(':userId/kiosk-pin')
  @RequiredRoles(Role.SUPER_ADMIN, Role.OWNER)
  async clearPin(@Req() req: any, @Param('userId') userId: string) {
    const user = await this.target(req, userId);
    await this.prisma.user.update({ where: { id: user.id }, data: { kioskPinHash: null } });
    return { success: true };
  }
}
