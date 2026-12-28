import {
  AbortMultipartUploadCommand,
  DeleteObjectsCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  type S3Client,
} from '@aws-sdk/client-s3';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { createS3Client } from '../storage/s3-client.factory';
import { StorageBootstrapService } from '../storage/storage-bootstrap.service';
import { StorageService } from '../storage/storage.service';
import { InMemoryStorage } from './in-memory-storage';

export const TEST_BUCKET = 'streamtube-test';

export interface TestStorage {
  service: StorageService;
  clear: () => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Storage config for tests that use the real MinIO: a dedicated bucket, and
 * the public endpoint replaced by the internal one because `localhost` inside
 * the container does not reach the MinIO service.
 */
export function createTestStorageConfig(): ConfigType<typeof storageConfig> {
  const config = storageConfig();
  return { ...config, bucket: TEST_BUCKET, publicEndpoint: config.endpoint };
}

export async function clearTestBucket(client: S3Client): Promise<void> {
  const [{ Contents = [] }, { Uploads = [] }] = await Promise.all([
    client.send(new ListObjectsV2Command({ Bucket: TEST_BUCKET })),
    client.send(new ListMultipartUploadsCommand({ Bucket: TEST_BUCKET })),
  ]);
  for (const { Key, UploadId } of Uploads) {
    await client.send(
      new AbortMultipartUploadCommand({ Bucket: TEST_BUCKET, Key, UploadId }),
    );
  }
  if (!Contents.length) return;
  await client.send(
    new DeleteObjectsCommand({
      Bucket: TEST_BUCKET,
      Delete: { Objects: Contents.map(({ Key }) => ({ Key })) },
    }),
  );
}

/**
 * Real MinIO by default. `TEST_STORAGE=memory` replaces it with a test double,
 * for machines without a MinIO license.
 */
export async function createTestStorage(): Promise<TestStorage> {
  if (process.env.TEST_STORAGE === 'memory') {
    const storage = new InMemoryStorage();
    await storage.start();
    return {
      service: storage as unknown as StorageService,
      clear: () => Promise.resolve(storage.clear()),
      close: () => storage.stop(),
    };
  }

  const config = createTestStorageConfig();
  const client = createS3Client(config, config.endpoint);
  await new StorageBootstrapService(client, config).ensureBucket();
  return {
    service: new StorageService(client, client, config),
    clear: () => clearTestBucket(client),
    close: () => Promise.resolve(client.destroy()),
  };
}
