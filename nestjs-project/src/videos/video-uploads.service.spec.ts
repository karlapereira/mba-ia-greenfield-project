import type { DataSource } from 'typeorm';
import type { ChannelsService } from '../channels/channels.service';
import {
  FileTooLargeException,
  ChannelNotFoundException,
  InvalidPartNumbersException,
  InvalidUploadPartsException,
  InvalidUploadStateException,
  TooManyPendingUploadsException,
  UploadSizeMismatchException,
} from '../common/exceptions/domain.exception';
import {
  StoragePartsRejectedError,
  StorageUploadNotFoundError,
} from '../storage/storage.errors';
import type { StorageService } from '../storage/storage.service';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import type { VideoProcessingQueue } from './video-processing.queue';
import { VideoUploadsService } from './video-uploads.service';
import type { VideosService } from './videos.service';

const PART_SIZE = 100;
const CONFIG = {
  maxSizeBytes: 1000,
  partSizeBytes: PART_SIZE,
  partUrlTtlSeconds: 3600,
  partUrlsPerRequest: 3,
  maxPendingUploads: 2,
  uploadExpirationHours: 24,
  playbackUrlTtlSeconds: 3600,
  downloadUrlTtlSeconds: 900,
};

function buildVideo(overrides: Partial<Video> = {}): Video {
  return Object.assign(new Video(), {
    id: 'video-1',
    processing_status: VideoProcessingStatus.UPLOADING,
    upload_id: 'upload-1',
    declared_size_bytes: 450,
    part_size_bytes: PART_SIZE,
    ...overrides,
  });
}

const parts = (...numbers: number[]) =>
  numbers.map((part_number) => ({ part_number, etag: `etag-${part_number}` }));

describe('VideoUploadsService', () => {
  const repository = { update: jest.fn(), findOne: jest.fn() };
  const manager = {
    findOneOrFail: jest.fn(),
    countBy: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
  };
  const channels = { findByUserId: jest.fn() };
  const videos = { getOwnedVideo: jest.fn() };
  const queue = { enqueue: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
    listParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    getObjectSize: jest.fn(),
    deleteObject: jest.fn(),
  };
  let service: VideoUploadsService;

  beforeEach(() => {
    jest.resetAllMocks();
    repository.update.mockResolvedValue({ affected: 1 });
    manager.update.mockResolvedValue({ affected: 1 });
    manager.countBy.mockResolvedValue(0);
    manager.create.mockImplementation((_entity, values: Partial<Video>) =>
      buildVideo(values),
    );
    manager.save.mockImplementation((video: Video) => Promise.resolve(video));
    channels.findByUserId.mockResolvedValue({ id: 'channel-1' });
    storage.createMultipartUpload.mockResolvedValue('upload-1');
    storage.getObjectSize.mockResolvedValue(450);

    service = new VideoUploadsService(
      {
        getRepository: () => repository,
        transaction: (work: (m: typeof manager) => Promise<unknown>) =>
          work(manager),
      } as unknown as DataSource,
      channels as unknown as ChannelsService,
      videos as unknown as VideosService,
      storage as unknown as StorageService,
      queue as unknown as VideoProcessingQueue,
      CONFIG,
    );
  });

  describe('initiate', () => {
    it('should accept a file of exactly the maximum size', async () => {
      const result = await service.initiate('user-1', {
        filename: 'a.mp4',
        size_bytes: 1000,
      });

      expect(result).toEqual({
        id: 'video-1',
        processing_status: VideoProcessingStatus.UPLOADING,
        part_size_bytes: PART_SIZE,
        part_count: 10,
      });
    });

    it('should reject a file above the maximum size', async () => {
      await expect(
        service.initiate('user-1', { filename: 'a.mp4', size_bytes: 1001 }),
      ).rejects.toBeInstanceOf(FileTooLargeException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('should reject a user without a channel', async () => {
      channels.findByUserId.mockResolvedValue(null);

      await expect(
        service.initiate('user-1', { filename: 'a.mp4', size_bytes: 1 }),
      ).rejects.toBeInstanceOf(ChannelNotFoundException);
    });

    it('should reject a new upload when the pending limit is reached', async () => {
      manager.countBy.mockResolvedValue(CONFIG.maxPendingUploads);

      await expect(
        service.initiate('user-1', { filename: 'a.mp4', size_bytes: 1 }),
      ).rejects.toBeInstanceOf(TooManyPendingUploadsException);
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('should abandon the draft and propagate a storage failure', async () => {
      const failure = new Error('storage down');
      storage.createMultipartUpload.mockRejectedValue(failure);

      await expect(
        service.initiate('user-1', { filename: 'a.mp4', size_bytes: 1 }),
      ).rejects.toBe(failure);
      expect(repository.update).toHaveBeenCalledWith(
        { id: 'video-1' },
        { processing_status: VideoProcessingStatus.ABANDONED },
      );
    });

    it('should release the multipart when the draft was cancelled meanwhile', async () => {
      repository.update.mockResolvedValue({ affected: 0 });

      await expect(
        service.initiate('user-1', { filename: 'a.mp4', size_bytes: 1 }),
      ).rejects.toBeInstanceOf(InvalidUploadStateException);
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
      );
    });
  });

  describe('createPartUrls', () => {
    it('should sign the requested parts', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      storage.presignUploadPart.mockImplementation(
        (_key, _uploadId, partNumber: number) =>
          Promise.resolve(`url-${partNumber}`),
      );

      const result = await service.createPartUrls('user-1', 'video-1', [1, 5]);

      expect(result.urls).toEqual([
        { part_number: 1, url: 'url-1' },
        { part_number: 5, url: 'url-5' },
      ]);
    });

    it.each([
      ['a part above part_count', [6]],
      ['more parts than allowed per request', [1, 2, 3, 4]],
    ])('should reject %s', async (_case, numbers) => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());

      await expect(
        service.createPartUrls('user-1', 'video-1', numbers),
      ).rejects.toBeInstanceOf(InvalidPartNumbersException);
    });

    it.each(
      Object.values(VideoProcessingStatus).filter(
        (status) => status !== VideoProcessingStatus.UPLOADING,
      ),
    )('should reject a video in %s', async (processing_status) => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo({ processing_status }));

      await expect(
        service.createPartUrls('user-1', 'video-1', [1]),
      ).rejects.toBeInstanceOf(InvalidUploadStateException);
    });
  });

  describe('listParts', () => {
    it('should report an invalid state when the multipart is gone', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      storage.listParts.mockRejectedValue(new StorageUploadNotFoundError());

      await expect(
        service.listParts('user-1', 'video-1'),
      ).rejects.toBeInstanceOf(InvalidUploadStateException);
    });
  });

  describe('complete', () => {
    const complete = (list = parts(1, 2, 3, 4, 5)) =>
      service.complete('user-1', 'video-1', list);

    it.each([
      VideoProcessingStatus.UPLOADED,
      VideoProcessingStatus.PROCESSING,
      VideoProcessingStatus.READY,
    ])('should return the current state of a video in %s', async (status) => {
      videos.getOwnedVideo.mockResolvedValue(
        buildVideo({ processing_status: status }),
      );

      await expect(complete()).resolves.toEqual({
        id: 'video-1',
        processing_status: status,
      });
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it.each([
      VideoProcessingStatus.PENDING_UPLOAD,
      VideoProcessingStatus.FAILED,
      VideoProcessingStatus.ABANDONED,
    ])('should reject a video in %s', async (processing_status) => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo({ processing_status }));

      await expect(complete()).rejects.toBeInstanceOf(
        InvalidUploadStateException,
      );
    });

    it.each([
      ['missing', parts(1, 2, 3, 4)],
      ['repeated', parts(1, 2, 3, 4, 4)],
      ['out of range', parts(1, 2, 3, 4, 6)],
      ['extra', parts(1, 2, 3, 4, 5, 6)],
    ])('should reject a list with a %s part', async (_case, list) => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());

      await expect(complete(list)).rejects.toBeInstanceOf(
        InvalidPartNumbersException,
      );
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it('should translate rejected parts and keep the upload open', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      storage.completeMultipartUpload.mockRejectedValue(
        new StoragePartsRejectedError('InvalidPart'),
      );

      await expect(complete()).rejects.toBeInstanceOf(
        InvalidUploadPartsException,
      );
      expect(repository.update).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('should finish when an earlier attempt already assembled the object', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      storage.completeMultipartUpload.mockRejectedValue(
        new StorageUploadNotFoundError(),
      );

      await expect(complete()).resolves.toEqual({
        id: 'video-1',
        processing_status: VideoProcessingStatus.UPLOADED,
      });
      expect(queue.enqueue).toHaveBeenCalledWith('video-1', manager);
    });

    it('should report an invalid state when neither upload nor object exists', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      storage.completeMultipartUpload.mockRejectedValue(
        new StorageUploadNotFoundError(),
      );
      storage.getObjectSize.mockResolvedValue(null);

      await expect(complete()).rejects.toBeInstanceOf(
        InvalidUploadStateException,
      );
    });

    it('should delete the object and fail the video on a size mismatch', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      storage.getObjectSize.mockResolvedValue(449);

      await expect(complete()).rejects.toBeInstanceOf(
        UploadSizeMismatchException,
      );
      expect(storage.deleteObject).toHaveBeenCalledWith(
        'videos/video-1/original',
      );
      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          processing_status: VideoProcessingStatus.FAILED,
          failure_code: 'SIZE_MISMATCH',
        }),
      );
    });

    it('should return the state written by a concurrent completion', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      manager.update.mockResolvedValue({ affected: 0 });
      repository.findOne.mockResolvedValue({
        processing_status: VideoProcessingStatus.PROCESSING,
      });

      await expect(complete()).resolves.toMatchObject({
        processing_status: VideoProcessingStatus.PROCESSING,
      });
      expect(queue.enqueue).not.toHaveBeenCalled();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });

    it('should delete the object of a video abandoned meanwhile', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      manager.update.mockResolvedValue({ affected: 0 });
      repository.findOne.mockResolvedValue({
        processing_status: VideoProcessingStatus.ABANDONED,
      });

      await expect(complete()).rejects.toBeInstanceOf(
        InvalidUploadStateException,
      );
      expect(storage.deleteObject).toHaveBeenCalled();
    });
  });

  describe('abort', () => {
    it('should abandon the video before releasing its parts', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());

      await service.abort('user-1', 'video-1');

      expect(repository.update).toHaveBeenNthCalledWith(1, expect.anything(), {
        processing_status: VideoProcessingStatus.ABANDONED,
      });
      expect(repository.update).toHaveBeenNthCalledWith(2, expect.anything(), {
        upload_id: null,
      });
      expect(storage.abortMultipartUpload).toHaveBeenCalledTimes(1);
    });

    it('should keep upload_id when storage fails', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      storage.abortMultipartUpload.mockRejectedValue(new Error('down'));

      await expect(service.abort('user-1', 'video-1')).rejects.toThrow('down');
      expect(repository.update).not.toHaveBeenCalledWith(expect.anything(), {
        upload_id: null,
      });
    });

    it('should accept a repeated call', async () => {
      videos.getOwnedVideo.mockResolvedValue(
        buildVideo({
          processing_status: VideoProcessingStatus.ABANDONED,
          upload_id: null,
        }),
      );

      await expect(service.abort('user-1', 'video-1')).resolves.toBeUndefined();
      expect(storage.abortMultipartUpload).not.toHaveBeenCalled();
    });

    it.each([
      VideoProcessingStatus.UPLOADED,
      VideoProcessingStatus.PROCESSING,
      VideoProcessingStatus.READY,
      VideoProcessingStatus.FAILED,
    ])('should reject a video in %s', async (processing_status) => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo({ processing_status }));

      await expect(service.abort('user-1', 'video-1')).rejects.toBeInstanceOf(
        InvalidUploadStateException,
      );
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('should reject when the upload was completed meanwhile', async () => {
      videos.getOwnedVideo.mockResolvedValue(buildVideo());
      repository.update.mockResolvedValue({ affected: 0 });
      repository.findOne.mockResolvedValue({
        processing_status: VideoProcessingStatus.UPLOADED,
      });

      await expect(service.abort('user-1', 'video-1')).rejects.toBeInstanceOf(
        InvalidUploadStateException,
      );
      expect(storage.abortMultipartUpload).not.toHaveBeenCalled();
    });
  });
});
