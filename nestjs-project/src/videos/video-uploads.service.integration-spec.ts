import type { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { ChannelsService } from '../channels/channels.service';
import { Channel } from '../channels/entities/channel.entity';
import {
  InvalidUploadPartsException,
  InvalidUploadStateException,
  TooManyPendingUploadsException,
  UploadSizeMismatchException,
  VideoNotFoundException,
} from '../common/exceptions/domain.exception';
import databaseConfig from '../config/database.config';
import queueConfig from '../config/queue.config';
import videoConfig from '../config/video.config';
import { QueueService } from '../queue/queue.service';
import {
  cleanAllJobs,
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  createTestStorage,
  type TestStorage,
} from '../test/create-test-storage';
import { createTestChannel } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import type { CompletedPartDto } from './dto/complete-upload.dto';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import { originalKey } from './video-keys.util';
import { VideoProcessingQueue } from './video-processing.queue';
import { VideoUploadsService } from './video-uploads.service';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];
const PART_SIZE = 5 * 1024 * 1024;
const FILE = Buffer.concat([
  Buffer.alloc(PART_SIZE, 'a'),
  Buffer.from('last part'),
]);

describe('VideoUploadsService (integration)', () => {
  let dataSource: DataSource;
  let queueService: QueueService;
  let processingQueue: VideoProcessingQueue;
  let storage: TestStorage;
  let service: VideoUploadsService;
  let userId: string;

  const createService = (partSizeBytes = PART_SIZE): VideoUploadsService =>
    new VideoUploadsService(
      dataSource,
      new ChannelsService(dataSource),
      new VideosService(dataSource.getRepository(Video)),
      storage.service,
      processingQueue,
      { ...videoConfig(), partSizeBytes, maxPendingUploads: 5 },
    );

  const findVideo = (id: string): Promise<Video> =>
    dataSource.getRepository(Video).findOneByOrFail({ id });

  const countJobs = async (videoId: string): Promise<number> => {
    const [{ count }] = await dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM pgboss.job WHERE data->>'video_id' = $1`,
      [videoId],
    );
    return count;
  };

  const initiate = async (sizeBytes = FILE.length): Promise<string> => {
    const { id } = await service.initiate(userId, {
      filename: 'video.mp4',
      size_bytes: sizeBytes,
    });
    return id;
  };

  const uploadParts = async (
    videoId: string,
    partNumbers = [1, 2],
  ): Promise<CompletedPartDto[]> => {
    const { urls } = await service.createPartUrls(userId, videoId, partNumbers);
    const parts: CompletedPartDto[] = [];
    for (const { part_number, url } of urls) {
      const start = (part_number - 1) * PART_SIZE;
      const response = await fetch(url, {
        method: 'PUT',
        body: new Uint8Array(FILE.subarray(start, start + PART_SIZE)),
      });
      expect(response.status).toBe(200);
      parts.push({ part_number, etag: response.headers.get('etag') ?? '' });
    }
    return parts;
  };

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    queueService = new QueueService(databaseConfig(), queueConfig());
    await queueService.onModuleInit();
    processingQueue = new VideoProcessingQueue(queueService);
    storage = await createTestStorage();
    service = createService();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await cleanAllJobs(dataSource);
    await storage.clear();
    ({ user_id: userId } = await createTestChannel(dataSource));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await queueService.beforeApplicationShutdown();
    await storage.close();
    await dataSource.destroy();
  });

  describe('initiate', () => {
    it('should create a draft of the user channel with an open multipart', async () => {
      const result = await service.initiate(userId, {
        filename: '../férias.mp4',
        size_bytes: FILE.length,
      });

      const video = await findVideo(result.id);
      const channel = await new ChannelsService(dataSource).findByUserId(
        userId,
      );
      expect(result.part_count).toBe(2);
      expect(video).toMatchObject({
        channel_id: channel?.id,
        original_filename: 'férias.mp4',
        processing_status: VideoProcessingStatus.UPLOADING,
        published_at: null,
        original_key: null,
      });
      expect(
        await storage.service.findOpenUploadIds(originalKey(video.id)),
      ).toEqual([video.upload_id]);
    });

    it('should enforce the pending limit on simultaneous requests', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => initiate()),
      );

      const rejected = results.filter(({ status }) => status === 'rejected');
      expect(rejected).toHaveLength(3);
      for (const { reason } of rejected as PromiseRejectedResult[]) {
        expect(reason).toBeInstanceOf(TooManyPendingUploadsException);
      }
      expect(await dataSource.getRepository(Video).count()).toBe(5);
    });
  });

  describe('createPartUrls', () => {
    it('should hide the video of another user', async () => {
      const id = await initiate();
      const other = await createTestChannel(dataSource);

      await expect(
        service.createPartUrls(other.user_id, id, [1]),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });

  describe('listParts', () => {
    it('should return the stored parts in ascending order', async () => {
      const id = await initiate();
      expect((await service.listParts(userId, id)).parts).toEqual([]);
      const [second] = await uploadParts(id, [2]);
      const [first] = await uploadParts(id, [1]);

      const { parts } = await service.listParts(userId, id);

      expect(parts).toEqual([
        { ...first, size_bytes: PART_SIZE },
        { ...second, size_bytes: FILE.length - PART_SIZE },
      ]);
    });

    it('should keep the part size used when the upload started', async () => {
      const id = await initiate();

      const result = await createService(PART_SIZE * 2).listParts(userId, id);

      expect(result).toMatchObject({
        part_size_bytes: PART_SIZE,
        part_count: 2,
      });
    });
  });

  describe('complete', () => {
    it('should save the verified object and queue a single job', async () => {
      const id = await initiate();
      const parts = await uploadParts(id);

      const first = await service.complete(userId, id, parts);
      const repeated = await service.complete(userId, id, parts);

      const expected = {
        id,
        processing_status: VideoProcessingStatus.UPLOADED,
      };
      expect(first).toEqual(expected);
      expect(repeated).toEqual(expected);
      expect(await findVideo(id)).toMatchObject({
        size_bytes: FILE.length,
        original_key: originalKey(id),
        upload_id: null,
      });
      expect(await countJobs(id)).toBe(1);
    });

    it('should queue a single job on simultaneous calls', async () => {
      const id = await initiate();
      const parts = await uploadParts(id);

      const results = await Promise.allSettled([
        service.complete(userId, id, parts),
        service.complete(userId, id, parts),
      ]);

      expect(results.some(({ status }) => status === 'fulfilled')).toBe(true);
      expect((await findVideo(id)).processing_status).toBe(
        VideoProcessingStatus.UPLOADED,
      );
      expect(await countJobs(id)).toBe(1);
    });

    it('should keep the upload open when storage rejects a part', async () => {
      const id = await initiate();
      const [first, second] = await uploadParts(id);

      await expect(
        service.complete(userId, id, [
          first,
          { ...second, etag: '"00000000000000000000000000000000"' },
        ]),
      ).rejects.toBeInstanceOf(InvalidUploadPartsException);

      await expect(
        service.complete(userId, id, [first, second]),
      ).resolves.toBeDefined();
    });

    it('should undo the state when the job cannot be queued, then recover', async () => {
      const id = await initiate();
      const parts = await uploadParts(id);
      jest
        .spyOn(processingQueue, 'enqueue')
        .mockRejectedValueOnce(new Error('queue down'));

      await expect(service.complete(userId, id, parts)).rejects.toThrow(
        'queue down',
      );
      expect((await findVideo(id)).processing_status).toBe(
        VideoProcessingStatus.UPLOADING,
      );

      // The multipart no longer exists; the stored object proves the upload.
      await expect(service.complete(userId, id, parts)).resolves.toMatchObject({
        processing_status: VideoProcessingStatus.UPLOADED,
      });
      expect(await countJobs(id)).toBe(1);
    });

    it('should fail the video and delete the object on a size mismatch', async () => {
      const id = await initiate(FILE.length + 1);
      const parts = await uploadParts(id);

      await expect(service.complete(userId, id, parts)).rejects.toBeInstanceOf(
        UploadSizeMismatchException,
      );

      expect(await findVideo(id)).toMatchObject({
        processing_status: VideoProcessingStatus.FAILED,
        failure_code: 'SIZE_MISMATCH',
        original_key: null,
      });
      expect(await storage.service.getObjectSize(originalKey(id))).toBeNull();
      expect(await countJobs(id)).toBe(0);
    });
  });

  describe('abort', () => {
    it('should remove the parts and free the pending slot', async () => {
      const ids: string[] = [];
      for (let index = 0; index < 5; index++) ids.push(await initiate());
      await uploadParts(ids[0], [1]);

      await service.abort(userId, ids[0]);
      await service.abort(userId, ids[0]);

      expect(await findVideo(ids[0])).toMatchObject({
        processing_status: VideoProcessingStatus.ABANDONED,
        upload_id: null,
      });
      expect(
        await storage.service.findOpenUploadIds(originalKey(ids[0])),
      ).toEqual([]);
      await expect(initiate()).resolves.toBeDefined();
    });

    it('should leave a consistent state when it races with a completion', async () => {
      const id = await initiate();
      const parts = await uploadParts(id);

      const [completion, abortion] = await Promise.allSettled([
        service.complete(userId, id, parts),
        service.abort(userId, id),
      ]);

      const loser = completion.status === 'rejected' ? completion : abortion;
      expect((loser as PromiseRejectedResult).reason).toBeInstanceOf(
        InvalidUploadStateException,
      );
      const video = await findVideo(id);
      const size = await storage.service.getObjectSize(originalKey(id));
      if (completion.status === 'fulfilled') {
        expect(video.processing_status).toBe(VideoProcessingStatus.UPLOADED);
        expect(size).toBe(FILE.length);
        expect(await countJobs(id)).toBe(1);
      } else {
        expect(video.processing_status).toBe(VideoProcessingStatus.ABANDONED);
        expect(size).toBeNull();
        expect(await countJobs(id)).toBe(0);
      }
    });
  });
});
