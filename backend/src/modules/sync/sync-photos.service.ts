import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { STORAGE_PROVIDER } from '../../core/storage/storage.module';
import type { StorageProvider } from '../../core/storage/storage-provider.interface';
import { picturePath } from '../activities/activities.service';
import type { SyncActivityPicture, SyncPhoto } from './sync.types';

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
        const photo = await this.read(`${tenantId}/${userId}/profile.jpg`);
        return photo && { memberId: userId, version: photoVersion!, ...photo };
      }),
    );
    return { photos: photos.filter((p) => p !== null) };
  }

  /** The same for activity buttons. The switch for photos is about people, so it doesn't count here. */
  async activityPictures(tenantId: string, ids: string[]): Promise<{ pictures: SyncActivityPicture[] }> {
    const activities = await this.prisma.activity.findMany({
      where: { tenantId, id: { in: [...new Set(ids)].slice(0, MAX_PHOTOS) }, pictureVersion: { not: null } },
      select: { id: true, pictureVersion: true },
    });
    const pictures = await Promise.all(
      activities.map(async ({ id, pictureVersion }): Promise<SyncActivityPicture | null> => {
        const picture = await this.read(picturePath(tenantId, id));
        return picture && { activityId: id, version: pictureVersion!, ...picture };
      }),
    );
    return { pictures: pictures.filter((p) => p !== null) };
  }

  /** null = storage had a problem. */
  private async read(path: string): Promise<{ type: string | null; data: string | null } | null> {
    try {
      const file = await this.storage.readMemberPhoto(path, MAX_BYTES);
      return { type: file?.type ?? null, data: file?.data.toString('base64') ?? null };
    } catch (error) {
      this.logger.warn(`Picture ${path} not read: ${(error as Error).message}`);
      return null;
    }
  }
}
