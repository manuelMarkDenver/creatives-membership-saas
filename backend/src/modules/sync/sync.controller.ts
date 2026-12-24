import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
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
import { hashKioskPin, isValidKioskPin, verifyKioskPinAsync } from './kiosk-pin';
import { SyncHistoryService } from './sync-history.service';
import { TabletsBehindService } from './tablets-behind.service';
import { SyncFixesService } from './sync-fixes.service';
import { SyncPhotosService } from './sync-photos.service';
import { SyncPullService } from './sync-pull.service';
import { SyncPushService } from './sync-push.service';
import { SyncRateLimitGuard } from './sync-rate-limit.guard';
import { HistoryPage, MAX_PUSH_BATCH, PullResult, PushResult } from './sync.types';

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
    private photosService: SyncPhotosService,
    private historyService: SyncHistoryService,
    private fixesService: SyncFixesService,
    private behind: TabletsBehindService,
  ) {}

  /** ?ids=a,b,c: at most 5 are answered. Never 403 here: a tablet takes that as being unpaired. */
  @Get('photos')
  photos(@Req() req: any, @Query('ids') ids?: string) {
    return this.photosService.photos(terminalTenantId(req.terminal), String(ids ?? '').split(',').filter(Boolean));
  }

  /** Same rules as photos. */
  @Get('activity-pictures')
  activityPictures(@Req() req: any, @Query('ids') ids?: string) {
    return this.photosService.activityPictures(terminalTenantId(req.terminal), String(ids ?? '').split(',').filter(Boolean));
  }

  @Get('pull')
  async pull(@Req() req: any, @Query('cursor') cursor?: string, @Query('others') others?: string, @Query('fixes') fixes?: string): Promise<PullResult> {
    const tenantId = terminalTenantId(req.terminal);
    const res = await this.pullService.pull(tenantId, cursor || null);
    await this.behind.synced(req.terminalId, res.serverTime);
    if (others === undefined) return res; // older tablets
    const branchId = req.terminal.gymId;
    // Extras: a problem with them must never stop a sync. Left out, the tablet asks again next time.
    const [otherTaps, cardWaitUntil, webFixes] = await Promise.all([
      this.historyService.others(tenantId, branchId, req.terminalId, String(others)).catch(() => undefined),
      this.historyService.cardWaitUntil(branchId).catch(() => undefined),
      // Tablets before 0.1.45 don't ask.
      fixes === undefined ? undefined : this.fixesService.fixes(tenantId, branchId, String(fixes)).catch(() => undefined),
    ]);
    return { ...res, others: otherTaps, cardWaitUntil, ...(webFixes && { fixes: webFixes }) };
  }

  /** Asked once after pairing. Only the branch this terminal belongs to. */
  @Get('history')
  history(@Req() req: any, @Query('before') before?: string): Promise<HistoryPage> {
    return this.historyService.history(terminalTenantId(req.terminal), req.terminal.gymId, before);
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
    // The tablet identifies the person (and their role) by PIN alone, so PINs must be unique within a gym.
    if (user.tenantId) {
      const others = await this.prisma.user.findMany({
        where: {
          tenantId: user.tenantId,
          id: { not: user.id },
          deletedAt: null,
          kioskPinHash: { not: null },
          role: { in: ['OWNER', 'MANAGER', 'STAFF'] },
        },
        select: { kioskPinHash: true },
      });
      for (const o of others) {
        if (await verifyKioskPinAsync(body.pin, o.kioskPinHash!)) {
          throw new ConflictException('That PIN is already in use by someone else in this gym. Choose another.');
        }
      }
    }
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

/**
 * Cross-branch access is a paid add-on: only a super admin turns it on for a gym.
 * Owners then choose, per member, which branches they may use.
 */
@Controller('admin/tenants')
@UseGuards(AuthGuard, RBACGuard)
export class CrossBranchAdminController {
  constructor(private prisma: PrismaService) {}

  @Get(':tenantId/cross-branch')
  @RequiredRoles(Role.SUPER_ADMIN, Role.OWNER)
  async get(@Req() req: any, @Param('tenantId') tenantId: string) {
    if (req.user.role !== Role.SUPER_ADMIN && req.user.tenantId !== tenantId) {
      throw new ForbiddenException('Not your gym');
    }
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { crossBranchAccessEnabled: true },
    });
    if (!tenant) throw new NotFoundException('Gym not found');
    return { enabled: tenant.crossBranchAccessEnabled };
  }

  @Patch(':tenantId/cross-branch')
  @RequiredRoles(Role.SUPER_ADMIN)
  async set(@Param('tenantId') tenantId: string, @Body() body: { enabled?: unknown }) {
    if (typeof body?.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
    const enabled = body.enabled;
    await this.prisma.$transaction([
      this.prisma.tenant.update({ where: { id: tenantId }, data: { crossBranchAccessEnabled: enabled } }),
      // Members' effective scope changes with the add-on: touch them so devices re-pull them.
      this.prisma.gymMemberProfile.updateMany({ where: { tenantId }, data: { updatedAt: new Date() } }),
    ]);
    return { enabled };
  }
}

/** Which branches a member may enter. Anything beyond the home branch needs the gym's cross-branch add-on. */
@Controller('admin/members')
@UseGuards(AuthGuard, RBACGuard)
export class MemberBranchAccessController {
  constructor(private prisma: PrismaService) {}

  @Patch(':userId/branch-access')
  @RequiredRoles(Role.SUPER_ADMIN, Role.OWNER)
  async set(
    @Req() req: any,
    @Param('userId') userId: string,
    @Body() body: { scope?: unknown; allowedBranchIds?: unknown },
  ) {
    const scope = body?.scope;
    if (scope !== 'HOME' && scope !== 'ALL' && scope !== 'SELECTED') {
      throw new BadRequestException('scope must be HOME, ALL or SELECTED');
    }
    const profile = await this.prisma.gymMemberProfile.findUnique({
      where: { userId },
      include: { tenant: { select: { crossBranchAccessEnabled: true } } },
    });
    if (!profile || profile.deletedAt) throw new NotFoundException('Member not found');
    if (req.user.role !== Role.SUPER_ADMIN && req.user.tenantId !== profile.tenantId) {
      throw new ForbiddenException('Member is not in your gym');
    }
    if (scope !== 'HOME' && !profile.tenant.crossBranchAccessEnabled) {
      throw new BadRequestException('Cross-branch access is an add-on that is not enabled for this gym');
    }

    let allowed: string[] = [];
    if (scope === 'SELECTED') {
      allowed = Array.isArray(body.allowedBranchIds)
        ? [...new Set(body.allowedBranchIds.filter((x): x is string => typeof x === 'string'))]
        : [];
      const found = await this.prisma.branch.count({
        where: { id: { in: allowed }, tenantId: profile.tenantId, deletedAt: null },
      });
      if (allowed.length === 0 || found !== allowed.length) {
        throw new BadRequestException('Pick one or more branches of this gym');
      }
    }

    await this.prisma.gymMemberProfile.update({
      where: { id: profile.id },
      data: {
        accessLevel: scope === 'ALL' ? 'ALL_BRANCHES' : scope === 'SELECTED' ? 'MULTI_BRANCH' : 'SINGLE_BRANCH',
        profileMetadata: { ...((profile.profileMetadata as object) ?? {}), allowedBranchIds: allowed },
      },
    });
    return { scope, allowedBranchIds: allowed };
  }
}
