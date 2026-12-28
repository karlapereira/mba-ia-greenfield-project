import type { Repository } from 'typeorm';
import type { FfmpegService } from '../media/ffmpeg.service';
import { MediaRejectedError } from '../media/media.errors';
import type { StorageService } from '../storage/storage.service';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import { VideoProcessingService } from './video-processing.service';

const CONFIG = {
  retryLimit: 3,
  retryDelaySeconds: 30,
  expireSeconds: 1200,
  timeoutSeconds: 900,
  workerConcurrency: 1,
};

describe('VideoProcessingService', () => {
  const repository = { update: jest.fn() };
  const storage = { presignGetObject: jest.fn(), putObject: jest.fn() };
  const ffmpeg = { probe: jest.fn(), extractThumbnail: jest.fn() };
  const { signal } = new AbortController();

  const createService = (config = CONFIG): VideoProcessingService =>
    new VideoProcessingService(
      repository as unknown as Repository<Video>,
      storage as unknown as StorageService,
      ffmpeg as unknown as FfmpegService,
      config,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    repository.update.mockResolvedValue({ affected: 1 });
    storage.presignGetObject.mockResolvedValue('http://storage/original');
  });

  it('should end without error when the video is already finished', async () => {
    repository.update.mockResolvedValue({ affected: 0 });

    await createService().process('video-1', signal);

    expect(ffmpeg.probe).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledTimes(1);
  });

  it('should save the reason and end the job when the file is rejected', async () => {
    ffmpeg.probe.mockRejectedValue(
      new MediaRejectedError('UNSUPPORTED_CODEC', 'not supported'),
    );

    await createService().process('video-1', signal);

    expect(repository.update).toHaveBeenLastCalledWith(expect.anything(), {
      processing_status: VideoProcessingStatus.FAILED,
      failure_code: 'UNSUPPORTED_CODEC',
      failure_message: 'not supported',
    });
    expect(storage.putObject).not.toHaveBeenCalled();
  });

  it('should throw a transient error and leave the video in processing', async () => {
    const failure = new Error('connection refused');
    ffmpeg.probe.mockRejectedValue(failure);

    await expect(createService().process('video-1', signal)).rejects.toBe(
      failure,
    );
    expect(repository.update).toHaveBeenCalledTimes(1);
  });

  it('should stop the media tools when the time limit is reached', async () => {
    ffmpeg.probe.mockImplementation(
      (_url: string, jobSignal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          jobSignal.addEventListener('abort', () =>
            reject(jobSignal.reason as Error),
          );
        }),
    );

    await expect(
      createService({ ...CONFIG, timeoutSeconds: 0.05 }).process(
        'video-1',
        signal,
      ),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('should mark a video whose attempts ran out', async () => {
    await createService().markExhausted('video-1');

    expect(repository.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        processing_status: VideoProcessingStatus.FAILED,
        failure_code: 'RETRIES_EXHAUSTED',
      }),
    );
  });
});
