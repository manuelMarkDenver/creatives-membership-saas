import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import type { AuthenticatedUser } from '../../core/guard/rbac.guard';
import { ReadOnlyInViewAs } from '../../core/view-as/view-as';
import { BillingService } from './billing.service';
import { PaymentsService } from './payments/payments.service';
import { AddBlocksDto, NextBlocksDto, RenewalDto } from './dto/billing.dto';

const OptionalUuid = new ParseUUIDPipe({ optional: true });

/**
 * What this place pays Tap1k. Owners get their own place, always. A super admin names the place
 * with ?tenantId=. The x-tenant-id header is never used here.
 */
@Controller('billing')
@ReadOnlyInViewAs()
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.OWNER, Role.SUPER_ADMIN)
export class BillingController {
  constructor(
    private billing: BillingService,
    private payments: PaymentsService,
  ) {}

  @Get()
  overview(
    @GetUser() user: AuthenticatedUser,
    @Query('tenantId', OptionalUuid) tenantId?: string,
  ) {
    return this.billing.overview(
      this.placeOf(user, tenantId),
      user.role === Role.SUPER_ADMIN,
    );
  }

  /** For the banner managers and staff see too: state and dates, no amounts. */
  @Get('status')
  @RequiredRoles(Role.OWNER, Role.MANAGER, Role.STAFF, Role.SUPER_ADMIN)
  status(
    @GetUser() user: AuthenticatedUser,
    @Query('tenantId', OptionalUuid) tenantId?: string,
  ) {
    return this.billing.status(this.placeOf(user, tenantId));
  }

  /** The exact amount for adding blocks today, before asking for them. */
  @Post('add-blocks/quote')
  @HttpCode(200)
  quoteAddBlocks(
    @GetUser() user: AuthenticatedUser,
    @Body() body: AddBlocksDto,
    @Query('tenantId', OptionalUuid) tenantId?: string,
  ) {
    return this.billing.quoteAddBlocks(this.placeOf(user, tenantId), body.add);
  }

  @Post('add-blocks')
  addBlocks(
    @GetUser() user: AuthenticatedUser,
    @Body() body: AddBlocksDto,
    @Query('tenantId', OptionalUuid) tenantId?: string,
  ) {
    return this.billing.requestAddBlocks(
      this.placeOf(user, tenantId),
      body.add,
      user.id,
    );
  }

  @Post('renewal/quote')
  @HttpCode(200)
  quoteRenewal(
    @GetUser() user: AuthenticatedUser,
    @Body() body: RenewalDto,
    @Query('tenantId', OptionalUuid) tenantId?: string,
  ) {
    return this.billing.quoteRenewal(
      this.placeOf(user, tenantId),
      body.cycle,
      body.blocks,
    );
  }

  @Post('renewal')
  renew(
    @GetUser() user: AuthenticatedUser,
    @Body() body: RenewalDto,
    @Query('tenantId', OptionalUuid) tenantId?: string,
  ) {
    return this.billing.requestRenewal(
      this.placeOf(user, tenantId),
      body.cycle,
      body.blocks,
      user.id,
    );
  }

  @Put('next-blocks')
  setNextBlocks(
    @GetUser() user: AuthenticatedUser,
    @Body() body: NextBlocksDto,
    @Query('tenantId', OptionalUuid) tenantId?: string,
  ) {
    return this.billing.setNextBlocks(
      this.placeOf(user, tenantId),
      body.blocks,
    );
  }

  @Post('invoices/:id/cancel')
  @HttpCode(200)
  cancelInvoice(
    @GetUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('tenantId', OptionalUuid) tenantId?: string,
  ) {
    return this.payments.cancelInvoice(
      this.placeOf(user, tenantId),
      id,
      user.id,
    );
  }

  private placeOf(user: AuthenticatedUser, tenantId?: string): string {
    if (user.role === Role.SUPER_ADMIN) {
      if (!tenantId) throw new BadRequestException('Pick a place first');
      return tenantId;
    }
    if (!user.tenantId || (tenantId && tenantId !== user.tenantId)) {
      throw new ForbiddenException('Access denied: not your place');
    }
    return user.tenantId;
  }
}
