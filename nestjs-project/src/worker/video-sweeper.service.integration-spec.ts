import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { ChannelsService } from '../channels/channels.service';
import { Channel } from '../channels/entities/channel.entity';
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
import { createTestChannel, createTestVideo } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import { originalKey } from '../videos/video-keys.util';
import { VideoProcessingQueue } from '../videos/video-processing.queue';
import { VideoUploadsService } from '../videos/video-uploads.service';
import { VideosService } from '../videos/videos.service';
import { VideoSweeperService } from './video-sweeper.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];
const FILE = Buffer.from('complete file');

describe('VideoSweeperService (integration)', () => {
  let dataSource: DataSource;
  let queueService: QueueService;
  let processingQueue: VideoProcessingQueue;
  let storage: TestStorage;
  let service: VideoSweeperService;
  let channelId: string;

  /** Creates a video with an open multipart, aged by the given hours. */
  const createUpload = async (
    ageHours: number,
    overrides: Partial<Video> = {},
  ): Promise<Video> => {
    const { id } = await createTestVideo(dataSource, channelId, {
      processing_status: VideoProcessingStatus.UPLOADING,
      declared_size_bytes: FILE.length,
    });
    const upload_id = await storage.service.createMultipartUpload(
      originalKey(id),
    );
    await dataSource
      .getRepository(Video)
      .update({ id }, { upload_id, ...overrides });
    await age(id, ageHours);
    return findVideo(id);
  };

  const age = (id: string, hours: number): Promise<unknown> =>
    dataSource.query(
      `UPDATE videos SET created_at = now() - make_interval(hours => $2),
                         updated_at = now() - make_interval(hours => $2)
       WHERE id = $1`,
      [id, hours],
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

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    queueService = new QueueService(databaseConfig(), queueConfig());
    await queueService.onModuleInit();
    processingQueue = new VideoProcessingQueue(queueService);
    storage = await createTestStorage();
    const repository = dataSource.getRepository(Video);
    service = new VideoSweeperService(
      repository,
      storage.service,
      new VideoUploadsService(
        dataSource,
        new ChannelsService(dataSource),
        new VideosService(repository),
        storage.service,
        processingQueue,
        videoConfig(),
      ),
      processingQueue,
      videoConfig(),
      queueConfig(),
    );
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await cleanAllJobs(dataSource);
    await storage.clear();
    ({ id: channelId } = await createTestChannel(dataSource));
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await queueService.beforeApplicationShutdown();
    await storage.close();
    await dataSource.destroy();
  });

  it('should abandon only uploads older than the limit', async () => {
    const expired = await createUpload(25);
    const recent = await createUpload(23);

    await service.sweep();
    await service.sweep();

    expect(await findVideo(expired.id)).toMatchObject({
      processing_status: VideoProcessingStatus.ABANDONED,
      upload_id: null,
    });
    expect(
      await storage.service.findOpenUploadIds(originalKey(expired.id)),
    ).toEqual([]);
    expect(await findVideo(recent.id)).toEqual(recent);
  });

  it('should queue an upload whose confirmation was lost', async () => {
    const video = await createUpload(25);
    await storage.service.putObject(originalKey(video.id), FILE, 'video/mp4');

    await service.sweep();
    await service.sweep();

    expect(await findVideo(video.id)).toMatchObject({
      processing_status: VideoProcessingStatus.UPLOADED,
      size_bytes: FILE.length,
      original_key: originalKey(video.id),
    });
    expect(await countJobs(video.id)).toBe(1);
  });

  it('should release a multipart whose id was never saved', async () => {
    const video = await createUpload(25, {
      processing_status: VideoProcessingStatus.PENDING_UPLOAD,
      upload_id: null,
    });

    await service.sweep();

    expect(
      await storage.service.findOpenUploadIds(originalKey(video.id)),
    ).toEqual([]);
    expect((await findVideo(video.id)).processing_status).toBe(
      VideoProcessingStatus.ABANDONED,
    );
  });

  it('should repeat an abort that storage did not confirm', async () => {
    const video = await createUpload(1, {
      processing_status: VideoProcessingStatus.ABANDONED,
    });

    await service.sweep();

    expect((await findVideo(video.id)).upload_id).toBeNull();
    expect(
      await storage.service.findOpenUploadIds(originalKey(video.id)),
    ).toEqual([]);
  });

  it('should resend the job of a stuck video, never a second one', async () => {
    const stuck = await createUpload(1, {
      processing_status: VideoProcessingStatus.PROCESSING,
      upload_id: null,
    });
    const queued = await createUpload(1, {
      processing_status: VideoProcessingStatus.UPLOADED,
      upload_id: null,
    });
    await processingQueue.enqueue(queued.id);

    await service.sweep();
    await service.sweep();

    expect(await countJobs(stuck.id)).toBe(1);
    expect(await countJobs(queued.id)).toBe(1);
  });
});
