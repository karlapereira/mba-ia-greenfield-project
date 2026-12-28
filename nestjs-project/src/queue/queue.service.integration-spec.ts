import type { DataSource } from 'typeorm';
import databaseConfig from '../config/database.config';
import queueConfig from '../config/queue.config';
import {
  cleanAllJobs,
  createTestDataSource,
} from '../test/create-test-data-source';
import { QUEUES } from './queue.constants';
import { QueueService } from './queue.service';

interface QueueRow {
  name: string;
  policy: string;
  dead_letter: string | null;
}

describe('QueueService (integration)', () => {
  let dataSource: DataSource;

  const createService = (): QueueService =>
    new QueueService(databaseConfig(), queueConfig());

  const countConnections = async (): Promise<number> => {
    const [{ count }] = await dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name = 'pgboss'`,
    );
    return count;
  };

  beforeAll(async () => {
    dataSource = createTestDataSource([], { synchronize: false });
    await dataSource.initialize();
  });

  beforeEach(async () => {
    await cleanAllJobs(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('should keep a single definition of each queue when started twice', async () => {
    for (let start = 0; start < 2; start++) {
      const service = createService();
      await service.onModuleInit();
      await service.beforeApplicationShutdown();
    }

    const queues = await dataSource.query<QueueRow[]>(
      `SELECT name, policy, dead_letter FROM pgboss.queue WHERE name = ANY($1) ORDER BY name`,
      [Object.values(QUEUES)],
    );

    expect(queues).toEqual([
      {
        name: QUEUES.VIDEO_PROCESSING,
        policy: 'exclusive',
        dead_letter: QUEUES.VIDEO_PROCESSING_DLQ,
      },
      {
        name: QUEUES.VIDEO_PROCESSING_DLQ,
        policy: 'standard',
        dead_letter: null,
      },
      { name: QUEUES.VIDEO_SWEEPER, policy: 'exclusive', dead_letter: null },
    ]);
  });

  it('should release its database connections on shutdown', async () => {
    const before = await countConnections();
    const service = createService();
    await service.onModuleInit();
    expect(await countConnections()).toBeGreaterThan(before);

    await service.beforeApplicationShutdown();

    expect(await countConnections()).toBe(before);
  });

  it('should reject a job when it is not started', async () => {
    await expect(
      createService().send(QUEUES.VIDEO_PROCESSING, {}),
    ).rejects.toThrow('Queue is not started');
  });
});
