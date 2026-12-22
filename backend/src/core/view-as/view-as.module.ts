import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ViewAsController } from './view-as.controller';
import { ViewAsService } from './view-as.service';

@Module({
  imports: [PrismaModule],
  controllers: [ViewAsController],
  providers: [ViewAsService],
})
export class ViewAsModule {}
