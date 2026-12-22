import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { STORAGE_PROVIDER } from '../../core/storage/storage.module';
import type { StorageProvider } from '../../core/storage/storage-provider.interface';
import type { SyncPhoto } from './sync.types';

/** Per request. A slow tablet on a slow line asks again for the rest. */
export const MAX_PHOTOS = 5;
/** The website makes photos small before sending them. A bigger, older one is left out. */
const MAX_BYTES = 1024 * 1024;

/** Photos for the tap screen. The tablet keeps its own copies, so this is asked once per photo. */
@Injectable()
export class SyncPhotosService {
  private readonly logger = new Logger(SyncPhotosService.name);

  constructor(
    private prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private storage: StorageProvider,
  ) {}

  /**
   * Only people of this place, and only while it shows photos. `data` is null when there is nothing
   * to show for this version: the tablet doesn't ask for it again. Someone left out (storage had a
   * problem) is asked for at a later sync.
   */
  async photos(tenantId: string, ids: string[]): Promise<{ photos: SyncPhoto[] }> {
    const wanted = [...new Set(ids)].slice(0, MAX_PHOTOS);
    const profiles = await this.prisma.gymMemberProfile.findMany({
      where: {
        tenantId,
        userId: { in: wanted },
        deletedAt: null,
        photoVersion: { not: null },
        tenant: { tabletPhotosEnabled: true },
      },
      select: { userId: true, photoVersion: true },
    });
    const photos = await Promise.all(
      profiles.map(async ({ userId, photoVersion }): Promise<SyncPhoto | null> => {
        try {
          const photo = await this.storage.readMemberPhoto(`${tenantId}/${userId}/profile.jpg`, MAX_BYTES);
          return {
            memberId: userId,
            version: photoVersion!,
            type: photo?.type ?? null,
            data: photo?.data.toString('base64') ?? null,
          };
        } catch (error) {
          this.logger.warn(`Photo of ${userId} not read: ${(error as Error).message}`);
          return null;
        }
      }),
    );
    return { photos: photos.filter((p): p is SyncPhoto => p !== null) };
  }
}
