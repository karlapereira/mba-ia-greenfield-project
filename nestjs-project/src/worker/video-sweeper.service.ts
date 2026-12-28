import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Raw, Repository } from 'typeorm';
import type { FindOperator, FindOptionsWhere } from 'typeorm';
import queueConfig from '../config/queue.config';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import { originalKey } from '../videos/video-keys.util';
import { VideoProcessingQueue } from '../videos/video-processing.queue';
import { VideoUploadsService } from '../videos/video-uploads.service';

const SECONDS_PER_HOUR = 3600;

/** Compares with the clock of the database, which also wrote the column. */
function olderThan(seconds: number): FindOperator<Date> {
  return Raw(
    (column) => `${column} < now() - make_interval(secs => :seconds)`,
    {
      seconds,
    },
  ) as FindOperator<Date>;
}

/**
 * Recovers what no request or job will ever finish: clients that disappeared,
 * confirmations that were lost and jobs that no longer exist. Every step can
 * run again without changing the result.
 */
@Injectable()
export class VideoSweeperService {
  private readonly logger = new Logger(VideoSweeperService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly videoUploadsService: VideoUploadsService,
    private readonly processingQueue: VideoProcessingQueue,
    @Inject(videoConfig.KEY)
    private readonly videoSettings: ConfigType<typeof videoConfig>,
    @Inject(queueConfig.KEY)
    private readonly queueSettings: ConfigType<typeof queueConfig>,
  ) {}

  async sweep(): Promise<void> {
    await this.forEachVideo(
      'close expired upload',
      {
        processing_status: In([
          VideoProcessingStatus.PENDING_UPLOAD,
          VideoProcessingStatus.UPLOADING,
        ]),
        created_at: olderThan(
          this.videoSettings.uploadExpirationHours * SECONDS_PER_HOUR,
        ),
      },
      (video) => this.closeExpiredUpload(video),
    );
    await this.forEachVideo(
      'release abandoned upload',
      {
        processing_status: VideoProcessingStatus.ABANDONED,
        upload_id: Not(IsNull()),
      },
      (video) => this.videoUploadsService.releaseMultipartUpload(video),
    );
    await this.forEachVideo(
      'resend job',
      {
        processing_status: In([
          VideoProcessingStatus.UPLOADED,
          VideoProcessingStatus.PROCESSING,
        ]),
        updated_at: olderThan(this.queueSettings.expireSeconds),
      },
      async (video) => {
        // Has no effect while the video still has an unfinished job.
        await this.processingQueue.enqueue(video.id);
      },
    );
  }

  private async closeExpiredUpload(video: Video): Promise<void> {
    const key = originalKey(video.id);
    if (!video.upload_id) {
      // The API stopped between opening the upload and saving its id.
      for (const uploadId of await this.storageService.findOpenUploadIds(key)) {
        await this.storageService.abortMultipartUpload(key, uploadId);
      }
    } else if ((await this.storageService.getObjectSize(key)) !== null) {
      await this.videoUploadsService.finalizeUpload(video);
      return;
    }
    await this.videoUploadsService.abandon(video);
  }

  /** A failure is logged and does not stop the remaining videos. */
  private async forEachVideo(
    step: string,
    where: FindOptionsWhere<Video>,
    action: (video: Video) => Promise<void>,
  ): Promise<void> {
    const videos = await this.videoRepository.find({
      where,
      order: { created_at: 'ASC' },
    });
    for (const video of videos) {
      try {
        await action(video);
        this.logger.log(`Sweep: ${step} ${video.id}`);
      } catch (error) {
        this.logger.error(
          `Sweep: ${step} ${video.id} failed: ${(error as Error).message}`,
        );
      }
    }
  }
}
