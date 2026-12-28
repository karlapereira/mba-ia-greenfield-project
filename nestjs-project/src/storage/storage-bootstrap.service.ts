import {
  CreateBucketCommand,
  PutBucketCorsCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { S3_INTERNAL_CLIENT } from './storage.constants';

@Injectable()
export class StorageBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StorageBootstrapService.name);

  constructor(
    @Inject(S3_INTERNAL_CLIENT) private readonly client: S3Client,
    @Inject(storageConfig.KEY)
    private readonly config: ConfigType<typeof storageConfig>,
  ) {}

  /**
   * A storage outage must not take down features that do not use it (login,
   * for example), so a failure here is reported and the application starts.
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.ensureBucket();
    } catch (error) {
      this.logger.error(
        `Object storage is not ready: ${(error as Error).name}: ${(error as Error).message}. ` +
          'Uploads and playback will fail until it is available. ' +
          'With AIStor, check that a valid license is installed (README.md).',
      );
    }
  }

  /** Creates the private bucket and its CORS rules. Safe to run repeatedly. */
  async ensureBucket(): Promise<void> {
    const { bucket, corsAllowedOrigins } = this.config;
    try {
      await this.client.send(new CreateBucketCommand({ Bucket: bucket }));
    } catch (error) {
      if ((error as Error).name !== 'BucketAlreadyOwnedByYou') throw error;
    }
    await this.client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: corsAllowedOrigins,
              AllowedMethods: ['PUT', 'GET', 'HEAD'],
              AllowedHeaders: ['*'],
              // The client needs the ETag of each part to complete an upload.
              ExposeHeaders: ['ETag'],
            },
          ],
        },
      }),
    );
  }
}
