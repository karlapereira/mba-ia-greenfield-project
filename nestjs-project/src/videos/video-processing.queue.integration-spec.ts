import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import databaseConfig from '../config/database.config';
import queueConfig from '../config/queue.config';
import { QUEUES } from '../queue/queue.constants';
import { QueueService } from '../queue/queue.service';
import {
  cleanAllJobs,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  type VideoProcessingPayload,
  VideoProcessingQueue,
} from './video-processing.queue';

describe('VideoProcessingQueue (integration)', () => {
  let dataSource: DataSource;
  let queueService: QueueService;
  let queue: VideoProcessingQueue;

  const findJobs = (videoId: string): Promise<Record<string, unknown>[]> =>
    dataSource.query(
      `SELECT name, state, data, retry_limit, retry_delay, retry_backoff, expire_seconds
       FROM pgboss.job WHERE data->>'video_id' = $1`,
      [videoId],
    );

  beforeAll(async () => {
    dataSource = createTestDataSource([], { synchronize: false });
    await dataSource.initialize();
    queueService = new QueueService(databaseConfig(), {
      ...queueConfig(),
      retryLimit: 1,
      retryDelaySeconds: 0,
    });
    await queueService.onModuleInit();
    queue = new VideoProcessingQueue(queueService);
  });

  beforeEach(async () => {
    await cleanAllJobs(dataSource);
  });

  afterAll(async () => {
    await queueService.beforeApplicationShutdown();
    await dataSource.destroy();
  });

  it('should publish the job with the configured limits', async () => {
    const videoId = randomUUID();

    await expect(queue.enqueue(videoId)).resolves.toBe(true);

    expect(await findJobs(videoId)).toEqual([
      {
        name: QUEUES.VIDEO_PROCESSING,
        state: 'created',
        data: { video_id: videoId },
        retry_limit: 1,
        retry_delay: 0,
        retry_backoff: true,
        expire_seconds: queueConfig().expireSeconds,
      },
    ]);
  });

  it('should discard the job when the transaction rolls back', async () => {
    const videoId = randomUUID();

    await expect(
      dataSource.transaction(async (manager) => {
        await queue.enqueue(videoId, manager);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');

    expect(await findJobs(videoId)).toHaveLength(0);
  });

  it('should keep a single pending job per video', async () => {
    const videoId = randomUUID();
    await queue.enqueue(videoId);

    await expect(queue.enqueue(videoId)).resolves.toBe(false);

    expect(await findJobs(videoId)).toHaveLength(1);
  });

  it('should move a job that fails every attempt to the dead-letter queue', async () => {
    const videoId = randomUUID();
    let attempts = 0;
    const deadLettered = new Promise<string>((resolve, reject) => {
      queueService
        .work<VideoProcessingPayload>(
          QUEUES.VIDEO_PROCESSING_DLQ,
          (payload) => {
            resolve(payload.video_id);
            return Promise.resolve();
          },
          { pollingIntervalSeconds: 0.5 },
        )
        .catch(reject);
    });
    await queueService.work<VideoProcessingPayload>(
      QUEUES.VIDEO_PROCESSING,
      () => {
        attempts++;
        return Promise.reject(new Error('transient'));
      },
      { pollingIntervalSeconds: 0.5 },
    );

    await queue.enqueue(videoId);

    await expect(deadLettered).resolves.toBe(videoId);
    expect(attempts).toBe(2);
  }, 20_000);
});
