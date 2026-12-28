import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  retryLimit: parseInt(process.env.VIDEO_JOB_RETRY_LIMIT || '3', 10),
  retryDelaySeconds: parseInt(
    process.env.VIDEO_JOB_RETRY_DELAY_SECONDS || '30',
    10,
  ),
  expireSeconds: parseInt(process.env.VIDEO_JOB_EXPIRE_SECONDS || '1200', 10),
  /** Must stay below `expireSeconds`: pg-boss does not stop an expired handler. */
  timeoutSeconds: parseInt(process.env.VIDEO_JOB_TIMEOUT_SECONDS || '900', 10),
  workerConcurrency: parseInt(process.env.VIDEO_WORKER_CONCURRENCY || '1', 10),
}));
