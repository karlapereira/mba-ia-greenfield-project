import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import queueConfig from '../config/queue.config';
import { FfmpegService } from '../media/ffmpeg.service';
import { MediaRejectedError } from '../media/media.errors';
import type { MediaMetadata } from '../media/media-validation';
import { StorageService } from '../storage/storage.service';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import { originalKey, thumbnailKey } from '../videos/video-keys.util';
import {
  VIDEO_FAILURE_CODES,
  type VideoFailureCode,
} from '../videos/videos.constants';

const UNFINISHED_STATUSES = [
  VideoProcessingStatus.UPLOADED,
  VideoProcessingStatus.PROCESSING,
];

/**
 * Takes a video from `uploaded` to `ready` or `failed`. Jobs may be delivered
 * more than once: each step can run again and gives the same result.
 */
@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly ffmpegService: FfmpegService,
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {}

  /**
   * An invalid file ends the job, with the reason saved in the video. Any
   * other error is thrown, so that the queue tries again.
   */
  async process(videoId: string, signal: AbortSignal): Promise<void> {
    const { affected } = await this.videoRepository.update(
      { id: videoId, processing_status: In(UNFINISHED_STATUSES) },
      { processing_status: VideoProcessingStatus.PROCESSING },
    );
    if (!affected) {
      this.logger.log(`Video ${videoId} has nothing to process`);
      return;
    }

    const jobSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(this.config.timeoutSeconds * 1000),
    ]);
    try {
      const metadata = await this.extractMedia(videoId, jobSignal);
      await this.videoRepository.update(
        { id: videoId, processing_status: VideoProcessingStatus.PROCESSING },
        {
          ...metadata,
          thumbnail_key: thumbnailKey(videoId),
          processing_status: VideoProcessingStatus.READY,
        },
      );
      this.logger.log(`Video ${videoId} is ready`);
    } catch (error) {
      if (!(error instanceof MediaRejectedError)) throw error;
      await this.markFailed(videoId, error.failureCode, error.message);
    }
  }

  /** Called for jobs that failed on every attempt. */
  async markExhausted(videoId: string): Promise<void> {
    await this.markFailed(
      videoId,
      VIDEO_FAILURE_CODES.RETRIES_EXHAUSTED,
      'Processing failed on every attempt',
    );
  }

  /** Reads the original straight from storage and saves its thumbnail. */
  private async extractMedia(
    videoId: string,
    signal: AbortSignal,
  ): Promise<MediaMetadata> {
    const directory = await mkdtemp(join(tmpdir(), 'video-'));
    try {
      const url = await this.storageService.presignGetObject(
        originalKey(videoId),
        {
          audience: 'internal',
          expiresInSeconds: this.config.expireSeconds,
        },
      );
      const metadata = await this.ffmpegService.probe(url, signal);
      const path = join(directory, 'thumbnail.jpg');
      await this.ffmpegService.extractThumbnail(
        url,
        metadata.duration_seconds,
        path,
        signal,
      );
      await this.storageService.putObject(
        thumbnailKey(videoId),
        await readFile(path),
        'image/jpeg',
      );
      return metadata;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async markFailed(
    videoId: string,
    failureCode: VideoFailureCode,
    message: string,
  ): Promise<void> {
    await this.videoRepository.update(
      { id: videoId, processing_status: In(UNFINISHED_STATUSES) },
      {
        processing_status: VideoProcessingStatus.FAILED,
        failure_code: failureCode,
        failure_message: message,
      },
    );
    this.logger.warn(`Video ${videoId} failed: ${failureCode}`);
  }
}
