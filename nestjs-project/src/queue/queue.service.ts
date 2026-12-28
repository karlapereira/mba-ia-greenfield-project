import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import PgBoss from 'pg-boss';
import type { EntityManager } from 'typeorm';
import databaseConfig from '../config/database.config';
import queueConfig from '../config/queue.config';
import { QUEUES, type QueueName } from './queue.constants';
import { typeOrmDb } from './typeorm-db.adapter';

const SHUTDOWN_TIMEOUT_MS = 20_000;

export interface SendJobOptions {
  /** On an `exclusive` queue, at most one unfinished job exists per key. */
  singletonKey?: string;
  /** Publishes inside the open transaction of this manager. */
  manager?: EntityManager;
}

export interface WorkOptions {
  concurrency?: number;
  pollingIntervalSeconds?: number;
}

/** Owns the pg-boss lifecycle and the definition of every queue. */
@Injectable()
export class QueueService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger(QueueService.name);
  private boss: PgBoss | null = null;

  constructor(
    @Inject(databaseConfig.KEY)
    private readonly dbConfig: ConfigType<typeof databaseConfig>,
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {}

  async onModuleInit(): Promise<void> {
    const boss = new PgBoss({
      host: this.dbConfig.host,
      port: this.dbConfig.port,
      user: this.dbConfig.username,
      password: this.dbConfig.password,
      database: this.dbConfig.name,
      schema: 'pgboss',
    });
    // Without a listener, an error on a background connection ends the process.
    boss.on('error', (error) =>
      this.logger.error(`Queue error: ${error.message}`, error.stack),
    );
    await boss.start();
    this.boss = boss;
    await this.createQueues(boss);
  }

  /** Runs before TypeORM closes, so running handlers can still use the DB. */
  async beforeApplicationShutdown(): Promise<void> {
    const boss = this.boss;
    this.boss = null;
    await boss?.stop({ graceful: true, timeout: SHUTDOWN_TIMEOUT_MS });
  }

  /** Returns `false` when an unfinished job with the same key exists. */
  async send(
    queue: QueueName,
    payload: object,
    { singletonKey, manager }: SendJobOptions = {},
  ): Promise<boolean> {
    const id = await this.getBoss().send(queue, payload, {
      ...this.getJobLimits(queue),
      ...(singletonKey && { singletonKey }),
      ...(manager && { db: typeOrmDb(manager) }),
    });
    return id !== null;
  }

  async work<T extends object>(
    queue: QueueName,
    handler: (payload: T) => Promise<void>,
    { concurrency = 1, pollingIntervalSeconds = 2 }: WorkOptions = {},
  ): Promise<void> {
    for (let index = 0; index < concurrency; index++) {
      await this.getBoss().work<T>(
        queue,
        { batchSize: 1, pollingIntervalSeconds },
        async ([job]) => handler(job.data),
      );
    }
  }

  async schedule(queue: QueueName, cron: string): Promise<void> {
    await this.getBoss().schedule(queue, cron, {}, { tz: 'UTC' });
  }

  private getBoss(): PgBoss {
    if (!this.boss) throw new Error('Queue is not started');
    return this.boss;
  }

  private async createQueues(boss: PgBoss): Promise<void> {
    // The dead-letter queue must exist before the queue that references it.
    await boss.createQueue(QUEUES.VIDEO_PROCESSING_DLQ);
    await boss.createQueue(QUEUES.VIDEO_PROCESSING, {
      policy: 'exclusive',
      deadLetter: QUEUES.VIDEO_PROCESSING_DLQ,
      ...this.getJobLimits(QUEUES.VIDEO_PROCESSING),
    });
    await boss.createQueue(QUEUES.VIDEO_SWEEPER, { policy: 'exclusive' });
  }

  /**
   * Also sent with each job: `createQueue` leaves an existing queue unchanged,
   * so new limits would otherwise never take effect.
   */
  private getJobLimits(queue: QueueName): PgBoss.QueueOptions {
    if (queue !== QUEUES.VIDEO_PROCESSING) return {};
    return {
      retryLimit: this.config.retryLimit,
      retryDelay: this.config.retryDelaySeconds,
      retryBackoff: true,
      expireInSeconds: this.config.expireSeconds,
    };
  }
}
