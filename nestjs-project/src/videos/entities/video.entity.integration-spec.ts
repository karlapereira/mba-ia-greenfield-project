import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { createTestChannel, createTestVideo } from '../../test/video-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video, VideoProcessingStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createTestChannel(dataSource);
  });

  it('should default to a pending draft with no metadata', async () => {
    const video = await createTestVideo(dataSource, channel.id);

    expect(video).toMatchObject({
      processing_status: VideoProcessingStatus.PENDING_UPLOAD,
      published_at: null,
      upload_id: null,
      original_key: null,
      size_bytes: null,
      duration_seconds: null,
      failure_code: null,
    });
  });

  it('should reject a video whose channel does not exist', async () => {
    await expect(createTestVideo(dataSource, randomUUID())).rejects.toThrow(
      /foreign key/,
    );
  });

  it('should reject a processing status outside the enum', async () => {
    await expect(
      createTestVideo(dataSource, channel.id, {
        processing_status: 'unknown' as VideoProcessingStatus,
      }),
    ).rejects.toThrow(/enum/);
  });

  it('should read a 10 GiB size back as the same number', async () => {
    const video = await createTestVideo(dataSource, channel.id, {
      declared_size_bytes: 10_737_418_240,
      size_bytes: 10_737_418_240,
    });

    expect(video.declared_size_bytes).toBe(10_737_418_240);
    expect(video.size_bytes).toBe(10_737_418_240);
  });

  it('should load the videos of a channel', async () => {
    const video = await createTestVideo(dataSource, channel.id);

    const found = await dataSource.getRepository(Channel).findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });

    expect(found.videos.map(({ id }) => id)).toEqual([video.id]);
  });
});
