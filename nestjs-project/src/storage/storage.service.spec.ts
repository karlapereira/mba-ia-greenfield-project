import type { S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { S3_INTERNAL_CLIENT } from './storage.constants';
import {
  StoragePartsRejectedError,
  StorageUploadNotFoundError,
} from './storage.errors';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const KEY = 'videos/abc/original';

function s3Error(name: string): Error {
  return Object.assign(new Error(name), { name });
}

describe('StorageService', () => {
  let module: TestingModule;
  let service: StorageService;
  let send: jest.SpyInstance;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    })
      .overrideProvider(storageConfig.KEY)
      .useValue({
        endpoint: 'http://minio:9000',
        publicEndpoint: 'http://public.test:9000',
        region: 'us-east-1',
        bucket: 'bucket',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        forcePathStyle: true,
        corsAllowedOrigins: ['http://localhost:3001'],
      })
      .compile();
    service = module.get(StorageService);
  });

  beforeEach(() => {
    send = jest.spyOn(module.get<S3Client>(S3_INTERNAL_CLIENT), 'send');
  });

  afterEach(() => {
    send.mockRestore();
  });

  afterAll(async () => {
    await module.close();
  });

  describe('presigned URLs', () => {
    it('should sign part URLs for the public endpoint without a checksum', async () => {
      const url = new URL(
        await service.presignUploadPart(KEY, 'upload-1', 7, 3600),
      );

      expect(url.origin).toBe('http://public.test:9000');
      expect(url.pathname).toBe(`/bucket/${KEY}`);
      expect(url.searchParams.get('partNumber')).toBe('7');
      expect(url.searchParams.get('uploadId')).toBe('upload-1');
      expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
      expect(url.search).not.toContain('checksum');
    });

    it('should sign internal URLs for the internal endpoint', async () => {
      const url = new URL(
        await service.presignGetObject(KEY, {
          audience: 'internal',
          expiresInSeconds: 60,
        }),
      );

      expect(url.origin).toBe('http://minio:9000');
    });

    it('should override the response headers of public URLs', async () => {
      const contentDisposition = "attachment; filename*=UTF-8''a%20b.mp4";
      const url = new URL(
        await service.presignGetObject(KEY, {
          audience: 'public',
          expiresInSeconds: 60,
          contentDisposition,
          contentType: 'video/mp4',
        }),
      );

      expect(url.origin).toBe('http://public.test:9000');
      expect(url.searchParams.get('response-content-disposition')).toBe(
        contentDisposition,
      );
      expect(url.searchParams.get('response-content-type')).toBe('video/mp4');
    });
  });

  describe('completeMultipartUpload', () => {
    it('should send the parts in ascending order', async () => {
      send.mockResolvedValueOnce({} as never);

      await service.completeMultipartUpload(KEY, 'upload-1', [
        { partNumber: 2, etag: 'b' },
        { partNumber: 1, etag: 'a' },
      ]);

      const [command] = send.mock.calls[0] as [
        { input: { MultipartUpload: unknown } },
      ];
      expect(command.input.MultipartUpload).toEqual({
        Parts: [
          { PartNumber: 1, ETag: 'a' },
          { PartNumber: 2, ETag: 'b' },
        ],
      });
    });

    it.each(['InvalidPart', 'InvalidPartOrder', 'EntityTooSmall'])(
      'should translate %s into StoragePartsRejectedError',
      async (name) => {
        send.mockRejectedValueOnce(s3Error(name) as never);

        await expect(
          service.completeMultipartUpload(KEY, 'upload-1', []),
        ).rejects.toBeInstanceOf(StoragePartsRejectedError);
      },
    );

    it('should translate NoSuchUpload into StorageUploadNotFoundError', async () => {
      send.mockRejectedValueOnce(s3Error('NoSuchUpload') as never);

      await expect(
        service.completeMultipartUpload(KEY, 'upload-1', []),
      ).rejects.toBeInstanceOf(StorageUploadNotFoundError);
    });

    it('should propagate any other error unchanged', async () => {
      const error = s3Error('SlowDown');
      send.mockRejectedValueOnce(error as never);

      await expect(
        service.completeMultipartUpload(KEY, 'upload-1', []),
      ).rejects.toBe(error);
    });
  });

  describe('listParts', () => {
    const page = (partNumber: number, truncated: boolean, marker: string) =>
      ({
        Parts: [{ PartNumber: partNumber, ETag: 'a', Size: 1 }],
        IsTruncated: truncated,
        NextPartNumberMarker: marker,
      }) as never;

    it('should stop at the last page when MinIO returns the marker "0"', async () => {
      send.mockResolvedValue(page(1, false, '0'));

      await expect(service.listParts(KEY, 'upload-1')).resolves.toHaveLength(1);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('should follow the marker while the list is truncated', async () => {
      send
        .mockResolvedValueOnce(page(1, true, '1'))
        .mockResolvedValueOnce(page(2, false, '0'));

      const parts = await service.listParts(KEY, 'upload-1');

      expect(parts.map(({ partNumber }) => partNumber)).toEqual([1, 2]);
      expect(send).toHaveBeenLastCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({ PartNumberMarker: '1' }) as object,
        }),
      );
    });
  });

  it('should treat aborting a missing upload as success', async () => {
    send.mockRejectedValueOnce(s3Error('NoSuchUpload') as never);

    await expect(
      service.abortMultipartUpload(KEY, 'upload-1'),
    ).resolves.toBeUndefined();
  });

  it('should return a null size only when the object does not exist', async () => {
    send.mockRejectedValueOnce(s3Error('NotFound') as never);
    await expect(service.getObjectSize(KEY)).resolves.toBeNull();

    send.mockRejectedValueOnce(s3Error('AccessDenied') as never);
    await expect(service.getObjectSize(KEY)).rejects.toThrow('AccessDenied');
  });

  it('should ignore open uploads of keys that only share the prefix', async () => {
    send.mockResolvedValueOnce({
      Uploads: [
        { Key: KEY, UploadId: 'mine' },
        { Key: `${KEY}-other`, UploadId: 'other' },
      ],
    } as never);

    await expect(service.findOpenUploadIds(KEY)).resolves.toEqual(['mine']);
  });
});
