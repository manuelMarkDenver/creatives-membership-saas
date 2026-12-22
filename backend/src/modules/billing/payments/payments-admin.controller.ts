import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { IsString, MaxLength, ValidateIf } from 'class-validator';
import { AuthGuard } from '../../../core/auth/auth.guard';
import { GetUser } from '../../../core/auth/decorators/get-user.decorator';
import { RBACGuard, RequiredRoles } from '../../../core/guard/rbac.guard';
import type { AuthenticatedUser } from '../../../core/guard/rbac.guard';
import { PaymentsService } from './payments.service';

export class PaymentLinkDto {
  /** null takes the link away. */
  @ValidateIf((o: PaymentLinkDto) => o.link !== null)
  @IsString()
  @MaxLength(1000)
  link: string | null;
}

export class HowToPayDto {
  @IsString()
  @MaxLength(1000)
  text: string;
}

/** Super admins only. */
@Controller('admin/billing')
@UseGuards(AuthGuard, RBACGuard)
@RequiredRoles(Role.SUPER_ADMIN)
export class PaymentsAdminController {
  constructor(private payments: PaymentsService) {}

  @Get('how-to-pay')
  async howToPay() {
    return { text: await this.payments.howToPay() };
  }

  @Put('how-to-pay')
  setHowToPay(@GetUser() user: AuthenticatedUser, @Body() body: HowToPayDto) {
    return this.payments.setHowToPay(body.text, user.id);
  }

  @Put('invoices/:id/payment-link')
  setLink(
    @GetUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: PaymentLinkDto,
  ) {
    return this.payments.setPaymentLink(id, body.link, user.id);
  }

  @Get('payment-problems')
  problems() {
    return this.payments.problems();
  }

  @Post('payment-problems/:id/resolve')
  @HttpCode(200)
  resolve(
    @GetUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.payments.resolveProblem(id, user.id);
  }
}
