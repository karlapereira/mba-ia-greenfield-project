export const QUEUES = {
  VIDEO_PROCESSING: 'video-processing',
  VIDEO_PROCESSING_DLQ: 'video-processing-dlq',
  VIDEO_SWEEPER: 'video-sweeper',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];
