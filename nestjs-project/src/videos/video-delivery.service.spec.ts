import type { Repository } from 'typeorm';
import {
  VideoNotFoundException,
  VideoNotReadyException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import type { StorageService } from '../storage/storage.service';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';

const OWNER = 'owner';
const OTHER = 'other';
const { READY, PROCESSING, UPLOADING } = VideoProcessingStatus;

function buildVideo(overrides: Partial<Video>): Video {
  return Object.assign(new Video(), {
    id: 'video-1',
    channel: { user_id: OWNER },
    original_filename: 'video.mp4',
    original_key: 'videos/video-1/original',
    container: 'mp4',
    published_at: null,
    processing_status: READY,
    ...overrides,
  });
}

describe('VideoDeliveryService', () => {
  const repository = { findOne: jest.fn() };
  const storage = { presignGetObject: jest.fn() };
  let service: VideoDeliveryService;

  beforeEach(() => {
    jest.resetAllMocks();
    storage.presignGetObject.mockResolvedValue('http://storage/file');
    service = new VideoDeliveryService(
      repository as unknown as Repository<Video>,
      storage as unknown as StorageService,
      videoConfig(),
    );
  });

  describe('access', () => {
    const published = { published_at: new Date() };
    const draft = { published_at: null };

    it.each([
      ['owner', OWNER, draft, READY],
      ['owner', OWNER, draft, PROCESSING],
      ['owner', OWNER, published, PROCESSING],
      ['owner', OWNER, published, READY],
      ['other user', OTHER, published, READY],
      ['anonymous', null, published, READY],
    ])(
      'should allow the %s (%s, %j, %s)',
      async (_who, userId, publication, processing_status) => {
        repository.findOne.mockResolvedValue(
          buildVideo({ ...publication, processing_status }),
        );

        await expect(
          service.createPlaybackUrl(userId, 'video-1'),
        ).resolves.toMatchObject({ url: 'http://storage/file' });
      },
    );

    it.each([
      ['other user', OTHER, draft, READY],
      ['other user', OTHER, published, PROCESSING],
      ['anonymous', null, draft, READY],
      ['anonymous', null, published, PROCESSING],
    ])(
      'should hide the video from the %s (%s, %j, %s)',
      async (_who, userId, publication, processing_status) => {
        repository.findOne.mockResolvedValue(
          buildVideo({ ...publication, processing_status }),
        );

        await expect(
          service.createPlaybackUrl(userId, 'video-1'),
        ).rejects.toBeInstanceOf(VideoNotFoundException);
      },
    );

    it('should report an unknown video as not found', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(
        service.createPlaybackUrl(OWNER, 'video-1'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('should tell only the owner that there is no file yet', async () => {
      repository.findOne.mockResolvedValue(
        buildVideo({ original_key: null, processing_status: UPLOADING }),
      );

      await expect(
        service.createPlaybackUrl(OWNER, 'video-1'),
      ).rejects.toBeInstanceOf(VideoNotReadyException);
      await expect(
        service.createPlaybackUrl(OTHER, 'video-1'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });

  it.each([
    ['mp4', 'video/mp4'],
    ['webm', 'video/webm'],
    [null, 'application/octet-stream'],
  ])('should serve container %s as %s', async (container, contentType) => {
    repository.findOne.mockResolvedValue(buildVideo({ container }));

    await service.createPlaybackUrl(OWNER, 'video-1');

    expect(storage.presignGetObject).toHaveBeenCalledWith(
      'videos/video-1/original',
      expect.objectContaining({ audience: 'public', contentType }),
    );
  });

  it('should expire playback in one hour and downloads in 15 minutes', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(0);
    repository.findOne.mockResolvedValue(buildVideo({}));

    const playback = await service.createPlaybackUrl(OWNER, 'video-1');
    const download = await service.createDownloadUrl(OWNER, 'video-1');

    expect(playback.expires_at).toBe('1970-01-01T01:00:00.000Z');
    expect(download.expires_at).toBe('1970-01-01T00:15:00.000Z');
    jest.restoreAllMocks();
  });

  it.each([
    ['férias.mp4', 'f%C3%A9rias.mp4'],
    ['a "b" 100%.mp4', 'a%20%22b%22%20100%25.mp4'],
    ["it's (1)*.mp4", 'it%27s%20%281%29%2A.mp4'],
    ['a\r\nX-Header: 1', 'a%0D%0AX-Header%3A%201'],
  ])('should encode the download name %j', async (original_filename, name) => {
    repository.findOne.mockResolvedValue(buildVideo({ original_filename }));

    await service.createDownloadUrl(OWNER, 'video-1');

    expect(storage.presignGetObject).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        contentDisposition: `attachment; filename*=UTF-8''${name}`,
      }),
    );
  });
});
