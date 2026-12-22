import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { PayModule } from '../pay/pay.module';
import { DemoController } from './demo.controller';
import { DemoService } from './demo.service';

@Module({
  imports: [PrismaModule, PayModule],
  controllers: [DemoController],
  providers: [DemoService],
})
export class DemoModule {}
