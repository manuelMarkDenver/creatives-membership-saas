import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { R2StorageService } from './r2-storage.service';

// Export a token for dependency injection
export const STORAGE_PROVIDER = 'STORAGE_PROVIDER';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: STORAGE_PROVIDER,
      useClass: R2StorageService, // Cloudflare R2 (private bucket, signed URLs)
    },
  ],
  exports: [STORAGE_PROVIDER],
})
export class StorageModule {}
