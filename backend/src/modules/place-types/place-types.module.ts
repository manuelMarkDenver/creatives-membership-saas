import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { PlaceFeaturesController } from './place-features.controller';
import { PlaceFeaturesService } from './place-features.service';
import { PlaceTypesController } from './place-types.controller';

@Module({
  imports: [PrismaModule],
  controllers: [PlaceTypesController, PlaceFeaturesController],
  providers: [PlaceFeaturesService],
})
export class PlaceTypesModule {}
