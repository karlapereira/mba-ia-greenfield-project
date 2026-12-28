import type { S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import {
  clearTestBucket,
  createTestStorageConfig,
  TEST_BUCKET,
} from '../test/create-test-storage';
import { StorageBootstrapService } from './storage-bootstrap.service';
import { S3_INTERNAL_CLIENT } from './storage.constants';
import {
  StoragePartsRejectedError,
  StorageUploadNotFoundError,
} from './storage.errors';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const KEY = 'videos/storage-spec/original';
const PART_1 = Buffer.alloc(5 * 1024 * 1024, 'a');
const PART_2 = Buffer.from('the last part has no minimum size');

/** Requires the real MinIO with a valid license (see README.md). */
describe('StorageService (integration)', () => {
  let module: TestingModule;
  let service: StorageService;
  let config: ReturnType<typeof createTestStorageConfig>;

  async function uploadPart(
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<{ partNumber: number; etag: string }> {
    const url = await service.presignUploadPart(KEY, uploadId, partNumber, 600);
    const response = await fetch(url, {
      method: 'PUT',
      body: new Uint8Array(body),
      headers: { Origin: config.corsAllowedOrigins[0] },
    });
    expect(response.status).toBe(200);
    expect(
      response.headers.get('access-control-expose-headers')?.toLowerCase(),
    ).toContain('etag');
    return { partNumber, etag: response.headers.get('etag') ?? '' };
  }

  async function uploadObject(): Promise<void> {
    const uploadId = await service.createMultipartUpload(KEY);
    const parts = [
      await uploadPart(uploadId, 1, PART_1),
      await uploadPart(uploadId, 2, PART_2),
    ];
    await service.completeMultipartUpload(KEY, uploadId, parts);
  }

  beforeAll(async () => {
    config = createTestStorageConfig();
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    })
      .overrideProvider(storageConfig.KEY)
      .useValue(config)
      .compile();
    service = module.get(StorageService);
    await module.get(StorageBootstrapService).ensureBucket();
  });

  beforeEach(async () => {
    await clearTestBucket(module.get<S3Client>(S3_INTERNAL_CLIENT));
  });

  afterAll(async () => {
    await module.close();
  });

  it('should assemble an object from parts sent to presigned URLs', async () => {
    const uploadId = await service.createMultipartUpload(KEY);
    const second = await uploadPart(uploadId, 2, PART_2);
    const first = await uploadPart(uploadId, 1, PART_1);

    expect(await service.listParts(KEY, uploadId)).toEqual([
      { ...first, sizeBytes: PART_1.length },
      { ...second, sizeBytes: PART_2.length },
    ]);
    expect(await service.findOpenUploadIds(KEY)).toEqual([uploadId]);

    await service.completeMultipartUpload(KEY, uploadId, [second, first]);

    expect(await service.getObjectSize(KEY)).toBe(
      PART_1.length + PART_2.length,
    );
    await expect(
      service.completeMultipartUpload(KEY, uploadId, [first, second]),
    ).rejects.toBeInstanceOf(StorageUploadNotFoundError);
  });

  it('should keep the upload open when a part has the wrong ETag', async () => {
    const uploadId = await service.createMultipartUpload(KEY);
    const part = await uploadPart(uploadId, 1, PART_1);

    await expect(
      service.completeMultipartUpload(KEY, uploadId, [
        { ...part, etag: '"00000000000000000000000000000000"' },
      ]),
    ).rejects.toBeInstanceOf(StoragePartsRejectedError);

    await service.completeMultipartUpload(KEY, uploadId, [part]);
    expect(await service.getObjectSize(KEY)).toBe(PART_1.length);
  });

  it('should discard the parts of an aborted upload', async () => {
    const uploadId = await service.createMultipartUpload(KEY);
    await uploadPart(uploadId, 1, PART_1);

    await service.abortMultipartUpload(KEY, uploadId);
    await service.abortMultipartUpload(KEY, uploadId);

    expect(await service.findOpenUploadIds(KEY)).toEqual([]);
    expect(await service.getObjectSize(KEY)).toBeNull();
  });

  it('should serve byte ranges with the overridden headers', async () => {
    await uploadObject();
    const url = await service.presignGetObject(KEY, {
      audience: 'public',
      expiresInSeconds: 600,
      contentDisposition: "attachment; filename*=UTF-8''v%C3%ADdeo.mp4",
      contentType: 'video/mp4',
    });

    const response = await fetch(url, { headers: { Range: 'bytes=0-99' } });

    expect(response.status).toBe(206);
    expect((await response.arrayBuffer()).byteLength).toBe(100);
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('content-disposition')).toBe(
      "attachment; filename*=UTF-8''v%C3%ADdeo.mp4",
    );
  });

  it('should refuse unsigned access to an object', async () => {
    await uploadObject();

    const response = await fetch(`${config.endpoint}/${TEST_BUCKET}/${KEY}`);

    expect(response.status).toBe(403);
  });
});
