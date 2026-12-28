import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import { FfmpegService } from '../media/ffmpeg.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  createTestStorage,
  type TestStorage,
} from '../test/create-test-storage';
import {
  generateMedia,
  H264_ARGS,
  testPattern,
  testTone,
} from '../test/media-fixtures';
import { createTestChannel, createTestVideo } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import { originalKey, thumbnailKey } from '../videos/video-keys.util';
import { VideoProcessingService } from './video-processing.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideoProcessingService (integration)', () => {
  const { signal } = new AbortController();
  let dataSource: DataSource;
  let storage: TestStorage;
  let service: VideoProcessingService;
  let mp4: Buffer;

  const createUploadedVideo = async (body: Buffer | null): Promise<string> => {
    const channel = await createTestChannel(dataSource);
    const { id } = await createTestVideo(dataSource, channel.id, {
      processing_status: VideoProcessingStatus.UPLOADED,
    });
    await dataSource
      .getRepository(Video)
      .update({ id }, { original_key: originalKey(id) });
    if (body) {
      await storage.service.putObject(
        originalKey(id),
        body,
        'application/octet-stream',
      );
    }
    return id;
  };

  const findVideo = (id: string): Promise<Video> =>
    dataSource.getRepository(Video).findOneByOrFail({ id });

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    storage = await createTestStorage();
    service = new VideoProcessingService(
      dataSource.getRepository(Video),
      storage.service,
      new FfmpegService(),
      queueConfig(),
    );
    mp4 = await generateMedia('video.mp4', [
      ...testPattern('640x360', 5),
      ...testTone(5),
      ...H264_ARGS,
      '-c:a',
      'aac',
    ]);
  }, 30_000);

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await storage.clear();
  });

  afterAll(async () => {
    await storage.close();
    await dataSource.destroy();
  });

  it('should make a valid video ready, with metadata and thumbnail', async () => {
    const id = await createUploadedVideo(mp4);

    await service.process(id, signal);

    const video = await findVideo(id);
    expect(video).toMatchObject({
      processing_status: VideoProcessingStatus.READY,
      container: 'mp4',
      width: 640,
      height: 360,
      video_codec: 'h264',
      audio_codec: 'aac',
      thumbnail_key: thumbnailKey(id),
      failure_code: null,
    });
    expect(video.duration_seconds).toBeCloseTo(5, 1);

    const url = await storage.service.presignGetObject(thumbnailKey(id), {
      audience: 'internal',
      expiresInSeconds: 60,
    });
    const response = await fetch(url);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
  });

  it('should give the same result when the job is delivered again', async () => {
    const id = await createUploadedVideo(mp4);
    await service.process(id, signal);
    const first = await findVideo(id);

    await service.process(id, signal);

    expect(await findVideo(id)).toEqual(first);
  });

  it('should resume a video that an earlier attempt left in processing', async () => {
    const id = await createUploadedVideo(mp4);
    await dataSource
      .getRepository(Video)
      .update({ id }, { processing_status: VideoProcessingStatus.PROCESSING });

    await service.process(id, signal);

    expect((await findVideo(id)).processing_status).toBe(
      VideoProcessingStatus.READY,
    );
  });

  it('should fail an invalid file and keep the original', async () => {
    const id = await createUploadedVideo(Buffer.from('not a video'.repeat(99)));

    await service.process(id, signal);

    expect(await findVideo(id)).toMatchObject({
      processing_status: VideoProcessingStatus.FAILED,
      failure_code: 'UNREADABLE_MEDIA',
      original_key: originalKey(id),
    });
    expect(await storage.service.getObjectSize(originalKey(id))).not.toBeNull();
  });

  it('should retry a transient error and fail once attempts run out', async () => {
    const id = await createUploadedVideo(null);

    await expect(service.process(id, signal)).rejects.toThrow();
    expect((await findVideo(id)).processing_status).toBe(
      VideoProcessingStatus.PROCESSING,
    );

    await service.markExhausted(id);
    expect(await findVideo(id)).toMatchObject({
      processing_status: VideoProcessingStatus.FAILED,
      failure_code: 'RETRIES_EXHAUSTED',
    });
  });

  it('should remove its temporary directory in every outcome', async () => {
    const countDirectories = async (): Promise<number> =>
      (await readdir(tmpdir())).filter((name) => /^video-\w{6}$/.test(name))
        .length;
    const before = await countDirectories();

    await service.process(await createUploadedVideo(mp4), signal);
    await service
      .process(await createUploadedVideo(null), signal)
      .catch(() => undefined);

    expect(await countDirectories()).toBe(before);
  });
});
