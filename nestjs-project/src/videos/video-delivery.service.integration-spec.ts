import type { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import videoConfig from '../config/video.config';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  createTestStorage,
  type TestStorage,
} from '../test/create-test-storage';
import { createTestChannel, createTestVideo } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';
import { originalKey } from './video-keys.util';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];
const FILE = Buffer.from('0123456789'.repeat(100));

describe('VideoDeliveryService (integration)', () => {
  let dataSource: DataSource;
  let storage: TestStorage;
  let service: VideoDeliveryService;
  let userId: string;
  let videoId: string;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    storage = await createTestStorage();
    service = new VideoDeliveryService(
      dataSource.getRepository(Video),
      storage.service,
      videoConfig(),
    );
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await storage.clear();
    const channel = await createTestChannel(dataSource);
    userId = channel.user_id;
    ({ id: videoId } = await createTestVideo(dataSource, channel.id, {
      original_filename: 'férias.webm',
      processing_status: VideoProcessingStatus.READY,
      container: 'webm',
    }));
    const key = originalKey(videoId);
    await dataSource
      .getRepository(Video)
      .update({ id: videoId }, { original_key: key });
    await storage.service.putObject(key, FILE, 'application/octet-stream');
  });

  afterAll(async () => {
    await storage.close();
    await dataSource.destroy();
  });

  it('should issue a playback URL that serves byte ranges', async () => {
    const { url } = await service.createPlaybackUrl(userId, videoId);

    const response = await fetch(url, { headers: { Range: 'bytes=500-504' } });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('video/webm');
    expect(response.headers.get('content-disposition')).toBeNull();
    expect(await response.text()).toBe('01234');
  });

  it('should issue a download URL with the original name and content', async () => {
    const { url } = await service.createDownloadUrl(userId, videoId);

    const response = await fetch(url);

    expect(response.headers.get('content-disposition')).toBe(
      "attachment; filename*=UTF-8''f%C3%A9rias.webm",
    );
    expect(Buffer.from(await response.arrayBuffer()).equals(FILE)).toBe(true);
  });
});
