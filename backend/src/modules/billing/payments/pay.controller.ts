import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { WebhookRefused } from './payment-provider';
import { PaymentsService } from './payments.service';

/** The pay page at /pay/<token>. No login: whoever has the address can see it and pay. */
@Controller('pay')
export class PayController {
  constructor(private payments: PaymentsService) {}

  @Get(':token')
  @Header('Cache-Control', 'no-store')
  view(@Param('token') token: string) {
    return this.payments.publicView(token);
  }

  @Post(':token/checkout')
  @HttpCode(200)
  checkout(@Param('token') token: string) {
    return this.payments.payAddress(token);
  }
}

/** Where payment providers report payments: /api/v1/webhooks/payments/paymongo */
@Controller('webhooks/payments')
export class PaymentWebhookController {
  constructor(private payments: PaymentsService) {}

  @Post(':provider')
  @HttpCode(200)
  async receive(
    @Param('provider') provider: string,
    @Req() req: RawBodyRequest<Request>,
  ) {
    try {
      await this.payments.webhook(provider, {
        rawBody: req.rawBody ?? Buffer.alloc(0),
        header: (name) => req.get(name),
        now: new Date(),
      });
    } catch (error) {
      if (!(error instanceof WebhookRefused)) throw error;
      throw error.theirFault
        ? new UnauthorizedException('Refused')
        : new ServiceUnavailableException('Not set up');
    }
    return { received: true };
  }
}
