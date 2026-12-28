import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import queueConfig from '../config/queue.config';
import videoConfig from '../config/video.config';
import type { StorageService } from '../storage/storage.service';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import type { VideoProcessingQueue } from '../videos/video-processing.queue';
import type { VideoUploadsService } from '../videos/video-uploads.service';
import { VideoSweeperService } from './video-sweeper.service';

function buildVideo(id: string, overrides: Partial<Video> = {}): Video {
  return Object.assign(new Video(), {
    id,
    processing_status: VideoProcessingStatus.UPLOADING,
    upload_id: `upload-${id}`,
    ...overrides,
  });
}

describe('VideoSweeperService', () => {
  const repository = { find: jest.fn() };
  const storage = {
    getObjectSize: jest.fn(),
    findOpenUploadIds: jest.fn(),
    abortMultipartUpload: jest.fn(),
  };
  const uploads = {
    finalizeUpload: jest.fn(),
    abandon: jest.fn(),
    releaseMultipartUpload: jest.fn(),
  };
  const queue = { enqueue: jest.fn() };
  let service: VideoSweeperService;

  /** Results of the three queries, in the order the sweep runs them. */
  const mockVideos = (
    expired: Video[],
    abandoned: Video[] = [],
    stuck: Video[] = [],
  ): void => {
    repository.find
      .mockResolvedValueOnce(expired)
      .mockResolvedValueOnce(abandoned)
      .mockResolvedValueOnce(stuck);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    storage.getObjectSize.mockResolvedValue(null);
    storage.findOpenUploadIds.mockResolvedValue([]);
    service = new VideoSweeperService(
      repository as unknown as Repository<Video>,
      storage as unknown as StorageService,
      uploads as unknown as VideoUploadsService,
      queue as unknown as VideoProcessingQueue,
      videoConfig(),
      queueConfig(),
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should finish an expired upload whose object is complete', async () => {
    const video = buildVideo('a');
    mockVideos([video]);
    storage.getObjectSize.mockResolvedValue(10);

    await service.sweep();

    expect(uploads.finalizeUpload).toHaveBeenCalledWith(video);
    expect(uploads.abandon).not.toHaveBeenCalled();
  });

  it('should abandon an expired upload without an object', async () => {
    const video = buildVideo('a');
    mockVideos([video]);

    await service.sweep();

    expect(uploads.abandon).toHaveBeenCalledWith(video);
  });

  it('should find by key the multipart of a video that never saved its id', async () => {
    mockVideos([
      buildVideo('a', {
        processing_status: VideoProcessingStatus.PENDING_UPLOAD,
        upload_id: null,
      }),
    ]);
    storage.findOpenUploadIds.mockResolvedValue(['orphan']);

    await service.sweep();

    expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
      'videos/a/original',
      'orphan',
    );
    expect(uploads.abandon).toHaveBeenCalled();
  });

  it('should release abandoned uploads and resend the jobs of stuck videos', async () => {
    const abandoned = buildVideo('b');
    mockVideos([], [abandoned], [buildVideo('c')]);

    await service.sweep();

    expect(uploads.releaseMultipartUpload).toHaveBeenCalledWith(abandoned);
    expect(queue.enqueue).toHaveBeenCalledWith('c');
  });

  it('should continue after a failure in one video', async () => {
    mockVideos([buildVideo('a'), buildVideo('b')], [], [buildVideo('c')]);
    uploads.abandon.mockRejectedValueOnce(new Error('storage down'));

    await expect(service.sweep()).resolves.toBeUndefined();

    expect(uploads.abandon).toHaveBeenCalledTimes(2);
    expect(queue.enqueue).toHaveBeenCalledWith('c');
  });
});
