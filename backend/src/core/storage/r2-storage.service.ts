import {
  Injectable,
  Logger,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageProvider } from './storage-provider.interface';

const SIGNED_URL_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days, the S3 presign maximum

/**
 * Member photos in a private Cloudflare R2 bucket (S3-compatible API).
 * Photos are never public: clients get time-limited signed URLs, refreshed when a user is read.
 *
 * Env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME
 */
@Injectable()
export class R2StorageService implements StorageProvider {
  private readonly logger = new Logger(R2StorageService.name);
  private s3Client: S3Client | null = null;
  private readonly bucketName: string;
  // Path-style base of every object URL: https://<account>.r2.cloudflarestorage.com/<bucket>
  private readonly bucketUrl: string;

  constructor(private configService: ConfigService) {
    const accountId = this.configService.get<string>('R2_ACCOUNT_ID');
    const accessKeyId = this.configService.get<string>('R2_ACCESS_KEY_ID');
    const secretAccessKey = this.configService.get<string>(
      'R2_SECRET_ACCESS_KEY',
    );
    this.bucketName =
      this.configService.get<string>('R2_BUCKET_NAME') ||
      'gymbosslab-member-photos';

    const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
    this.bucketUrl = `${endpoint}/${this.bucketName}`;

    if (accountId && accessKeyId && secretAccessKey) {
      this.s3Client = new S3Client({
        endpoint,
        region: 'auto',
        credentials: { accessKeyId, secretAccessKey },
        forcePathStyle: true,
      });
      this.logger.log(`R2 storage ready (bucket: ${this.bucketName})`);
    } else {
      this.logger.warn(
        'R2 credentials not configured - member photo uploads are disabled',
      );
    }
  }

  private requireClient(): S3Client {
    if (!this.s3Client) {
      throw new InternalServerErrorException(
        'Photo storage is not configured',
      );
    }
    return this.s3Client;
  }

  private signedUrlFor(key: string): Promise<string> {
    return getSignedUrl(
      this.requireClient(),
      new GetObjectCommand({ Bucket: this.bucketName, Key: key }),
      { expiresIn: SIGNED_URL_TTL_SECONDS },
    );
  }

  async uploadMemberPhoto(
    memberId: string,
    tenantId: string,
    file: Express.Multer.File,
  ): Promise<{ url: string; path: string }> {
    const client = this.requireClient();

    if (!file.mimetype.startsWith('image/')) {
      throw new BadRequestException('File must be an image');
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException('File size must be less than 5MB');
    }

    // One photo per member; a new upload overwrites the old one.
    const key = `${tenantId}/${memberId}/profile.jpg`;

    try {
      await client.send(
        new PutObjectCommand({
          Bucket: this.bucketName,
          Key: key,
          Body: file.buffer,
          ContentType: file.mimetype,
          CacheControl: 'max-age=3600',
        }),
      );
      return { url: await this.signedUrlFor(key), path: key };
    } catch (error) {
      this.logger.error(`R2 upload failed: ${error.message}`, error.stack);
      throw new InternalServerErrorException(
        `Failed to upload photo: ${error.message}`,
      );
    }
  }

  async deleteMemberPhoto(photoPath: string): Promise<boolean> {
    if (!photoPath) return true;
    if (!this.s3Client) {
      this.logger.warn('R2 not configured - skipping photo deletion');
      return true;
    }
    try {
      await this.s3Client.send(
        new DeleteObjectCommand({ Bucket: this.bucketName, Key: photoPath }),
      );
      return true;
    } catch (error) {
      this.logger.warn(`R2 delete failed: ${error.message}`);
      return false;
    }
  }

  async readMemberPhoto(photoPath: string, maxBytes: number) {
    try {
      const { Body, ContentLength, ContentType } =
        await this.requireClient().send(
          new GetObjectCommand({ Bucket: this.bucketName, Key: photoPath }),
        );
      if (!Body || !ContentLength || ContentLength > maxBytes) {
        (Body as { destroy?: () => void } | undefined)?.destroy?.();
        return null;
      }
      return {
        data: Buffer.from(await Body.transformToByteArray()),
        type: ContentType?.startsWith('image/') ? ContentType : 'image/jpeg',
      };
    } catch (error) {
      if ((error as Error).name === 'NoSuchKey') return null;
      throw error;
    }
  }

  /** Object key from a stored (possibly expired) signed URL; null for other storage. */
  extractPhotoPath(photoUrl: string): string | null {
    if (!photoUrl) return null;
    const prefix = `${this.bucketUrl}/`;
    const index = photoUrl.indexOf(prefix);
    if (index === -1) return null;
    const key = photoUrl.substring(index + prefix.length).split('?')[0];
    return key ? decodeURIComponent(key) : null;
  }

  async getSignedPhotoUrl(photoPath: string): Promise<string> {
    try {
      return await this.signedUrlFor(photoPath);
    } catch (error) {
      this.logger.error(
        `Failed to sign URL for ${photoPath}: ${error.message}`,
      );
      throw new InternalServerErrorException(
        `Failed to generate signed URL: ${error.message}`,
      );
    }
  }
}
