import {
  Inject,
  Injectable,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import queueConfig from '../config/queue.config';
import { QUEUES } from '../queue/queue.constants';
import { QueueService } from '../queue/queue.service';
import type { VideoProcessingPayload } from '../videos/video-processing.queue';
import { VideoProcessingService } from './video-processing.service';
import { VideoSweeperService } from './video-sweeper.service';

const SWEEP_SCHEDULE = '*/15 * * * *';
const SWEEP_POLLING_SECONDS = 30;

/** Connects the queues to the services that do the work. */
@Injectable()
export class VideoJobsConsumer
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly shutdown = new AbortController();

  constructor(
    private readonly queueService: QueueService,
    private readonly processingService: VideoProcessingService,
    private readonly sweeperService: VideoSweeperService,
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queueService.work<VideoProcessingPayload>(
      QUEUES.VIDEO_PROCESSING,
      ({ video_id }) =>
        this.processingService.process(video_id, this.shutdown.signal),
      { concurrency: this.config.workerConcurrency },
    );
    await this.queueService.work<VideoProcessingPayload>(
      QUEUES.VIDEO_PROCESSING_DLQ,
      ({ video_id }) => this.processingService.markExhausted(video_id),
    );
    await this.queueService.work(
      QUEUES.VIDEO_SWEEPER,
      () => this.sweeperService.sweep(),
      { pollingIntervalSeconds: SWEEP_POLLING_SECONDS },
    );
    await this.queueService.schedule(QUEUES.VIDEO_SWEEPER, SWEEP_SCHEDULE);
  }

  /**
   * Runs before the queue stops: the running job fails at once and is saved
   * for another attempt, instead of holding the shutdown.
   */
  onModuleDestroy(): void {
    this.shutdown.abort(new Error('The worker is shutting down'));
  }
}
