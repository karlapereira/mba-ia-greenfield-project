import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { createTestChannel, createTestVideo } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import { VideoDetailsDto } from './dto/video-details.dto';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideosService (integration)', () => {
  let dataSource: DataSource;
  let service: VideosService;
  let channel: Channel;

  const getDetails = async (
    overrides: Partial<Video>,
  ): Promise<VideoDetailsDto> => {
    const { id } = await createTestVideo(dataSource, channel.id, overrides);
    return VideoDetailsDto.fromEntity(
      await service.getOwnedVideo(channel.user_id, id),
    );
  };

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    service = new VideosService(dataSource.getRepository(Video));
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createTestChannel(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('should return a video in upload without metadata', async () => {
    const details = await getDetails({
      processing_status: VideoProcessingStatus.UPLOADING,
      upload_id: 'upload-1',
    });

    expect(details).toMatchObject({
      processing_status: 'uploading',
      published_at: null,
      size_bytes: null,
      duration_seconds: null,
      failure_code: null,
    });
  });

  it('should return the metadata of a ready video', async () => {
    const metadata = {
      size_bytes: 10_737_418_240,
      duration_seconds: 12.5,
      width: 1920,
      height: 1080,
      container: 'mp4',
      video_codec: 'h264',
      audio_codec: 'aac',
      bit_rate: 5_000_000,
    };

    const details = await getDetails({
      processing_status: VideoProcessingStatus.READY,
      ...metadata,
    });

    expect(details).toMatchObject(metadata);
  });

  it('should return the failure code but no internal field', async () => {
    const details = await getDetails({
      processing_status: VideoProcessingStatus.FAILED,
      failure_code: 'UNSUPPORTED_CODEC',
      failure_message: 'internal',
      upload_id: 'upload-1',
      original_key: 'videos/a/original',
      thumbnail_key: 'videos/a/thumbnails/default.jpg',
    });

    expect(details.failure_code).toBe('UNSUPPORTED_CODEC');
    for (const field of [
      'failure_message',
      'upload_id',
      'original_key',
      'thumbnail_key',
      'channel_id',
    ]) {
      expect(details).not.toHaveProperty(field);
    }
  });

  it('should hide a published video from another user', async () => {
    const other = await createTestChannel(dataSource);
    const { id } = await createTestVideo(dataSource, channel.id, {
      processing_status: VideoProcessingStatus.READY,
      published_at: new Date(),
    });

    await expect(
      service.getOwnedVideo(other.user_id, id),
    ).rejects.toBeInstanceOf(VideoNotFoundException);
    await expect(
      service.getOwnedVideo(channel.user_id, randomUUID()),
    ).rejects.toBeInstanceOf(VideoNotFoundException);
  });
});
