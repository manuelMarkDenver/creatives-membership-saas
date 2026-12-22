import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { OfficialRatesController } from './official-rates.controller';
import { OfficialRatesService } from './official-rates.service';
import { OfficialRatesUpkeep } from './official-rates.upkeep';
import { PageReader } from './page-reader';
import { RatePagesService } from './rate-pages.service';

@Module({
  imports: [PrismaModule],
  controllers: [OfficialRatesController],
  providers: [OfficialRatesService, RatePagesService, PageReader, OfficialRatesUpkeep],
  exports: [OfficialRatesService, RatePagesService, PageReader],
})
export class OfficialRatesModule {}
