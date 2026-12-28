import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { QUEUES } from '../queue/queue.constants';
import { QueueService } from '../queue/queue.service';

export interface VideoProcessingPayload {
  video_id: string;
}

@Injectable()
export class VideoProcessingQueue {
  constructor(private readonly queueService: QueueService) {}

  /**
   * Publishes the processing job of a video. Returns `false` when the video
   * already has an unfinished job, which is not an error.
   */
  async enqueue(videoId: string, manager?: EntityManager): Promise<boolean> {
    const payload: VideoProcessingPayload = { video_id: videoId };
    return this.queueService.send(QUEUES.VIDEO_PROCESSING, payload, {
      singletonKey: videoId,
      manager,
    });
  }
}
