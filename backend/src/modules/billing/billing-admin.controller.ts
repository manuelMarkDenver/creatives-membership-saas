import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthGuard } from '../../core/auth/auth.guard';
import { GetUser } from '../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../core/guard/rbac.guard';
import type { AuthenticatedUser } from '../../core/guard/rbac.guard';
import { BillingService } from './billing.service';
import { PaymentsService } from './payments/payments.service';
import {
  ExtendPeriodDto,
  MarkPaidDto,
  UpdateBillingDto,
} from './dto/billing.dto';

/** Billing of any place. Super admins only. */
@Controller('admin/billing')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.SUPER_ADMIN)
export class BillingAdminController {
  constructor(
    private billing: BillingService,
    private payments: PaymentsService,
  ) {}

  @Get()
  list() {
    return this.billing.listForSuperAdmin();
  }

  @Patch(':tenantId')
  async update(
    @GetUser() user: AuthenticatedUser,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() body: UpdateBillingDto,
  ) {
    await this.billing.updateByAdmin(tenantId, body, user.id);
    return this.billing.overview(tenantId, true);
  }

  @Post(':tenantId/extend')
  @HttpCode(200)
  async extend(
    @GetUser() user: AuthenticatedUser,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() body: ExtendPeriodDto,
  ) {
    await this.billing.extendPeriod(tenantId, body.lastDay, user.id);
    return this.billing.overview(tenantId, true);
  }

  @Post('invoices/:id/mark-paid')
  @HttpCode(200)
  markPaid(
    @GetUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: MarkPaidDto,
  ) {
    return this.payments.markPaidByHand(id, {
      method: body.method,
      reference: body.reference,
      paidById: user.id,
    });
  }
}
