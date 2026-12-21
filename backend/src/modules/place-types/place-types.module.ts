import { Module } from '@nestjs/common';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { PlaceTypesController } from './place-types.controller';

@Module({
  imports: [PrismaModule],
  controllers: [PlaceTypesController],
})
export class PlaceTypesModule {}
