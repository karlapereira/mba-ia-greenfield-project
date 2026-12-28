import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import queueConfig from '../config/queue.config';
import { StorageBootstrapService } from '../storage/storage-bootstrap.service';
import { StorageService } from '../storage/storage.service';
import { cleanAllJobs, cleanAllTables } from '../test/create-test-data-source';
import {
  createTestStorage,
  type TestStorage,
} from '../test/create-test-storage';
import { generateMedia, H264_ARGS, testPattern } from '../test/media-fixtures';
import { createTestChannel, createTestVideo } from '../test/video-fixtures';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import { originalKey } from '../videos/video-keys.util';
import { VideoProcessingQueue } from '../videos/video-processing.queue';
import { WorkerModule } from './worker.module';

const { UPLOADED, PROCESSING, READY, FAILED } = VideoProcessingStatus;

/** Uses the migrated database, as the worker itself does. */
describe('VideoJobsConsumer (integration)', () => {
  let storage: TestStorage;
  let worker: TestingModule;
  let dataSource: DataSource;
  let file: Buffer;

  const startWorker = async (): Promise<void> => {
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(StorageService)
      .useValue(storage.service)
      .overrideProvider(StorageBootstrapService)
      .useValue({})
      .overrideProvider(queueConfig.KEY)
      .useValue({ ...queueConfig(), retryLimit: 1, retryDelaySeconds: 0 })
      .compile();
    await worker.init();
    dataSource = worker.get(DataSource);
  };

  const createJob = async (body?: Buffer): Promise<string> => {
    const channel = await createTestChannel(dataSource);
    const { id } = await createTestVideo(dataSource, channel.id, {
      processing_status: UPLOADED,
    });
    if (body) {
      await storage.service.putObject(originalKey(id), body, 'video/mp4');
    }
    await worker.get(VideoProcessingQueue).enqueue(id);
    return id;
  };

  const waitForStatus = async (
    id: string,
    status: VideoProcessingStatus,
  ): Promise<Video> => {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id });
      if (video.processing_status === status) return video;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Video ${id} did not reach ${status}`);
  };

  beforeAll(async () => {
    storage = await createTestStorage();
    file = await generateMedia('video.mp4', [
      ...testPattern('320x180', 2),
      ...H264_ARGS,
    ]);
  }, 30_000);

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await startWorker();
    await cleanAllTables(dataSource);
    await cleanAllJobs(dataSource);
    await storage.clear();
  });

  afterEach(async () => {
    await worker.close();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await storage.close();
  });

  it('should process a published job', async () => {
    const id = await createJob(file);

    expect(await waitForStatus(id, READY)).toMatchObject({ width: 320 });
  }, 30_000);

  it('should process on the second attempt after a transient failure', async () => {
    const presign = jest
      .spyOn(storage.service, 'presignGetObject')
      .mockRejectedValueOnce(new Error('storage down'));

    const id = await createJob(file);

    expect(await waitForStatus(id, READY)).toMatchObject({
      failure_code: null,
    });
    expect(presign).toHaveBeenCalledTimes(2);
  }, 30_000);

  it('should fail the video when every attempt fails', async () => {
    const id = await createJob();

    expect(await waitForStatus(id, FAILED)).toMatchObject({
      failure_code: 'RETRIES_EXHAUSTED',
    });
  }, 30_000);

  it('should stop FFmpeg on shutdown and process after the restart', async () => {
    let closeConnection: () => void;
    const connectionClosed = new Promise<void>((resolve) => {
      closeConnection = resolve;
    });
    // Accepts the request and never answers, which keeps ffprobe running.
    const server: Server = createServer((request) =>
      request.socket.on('close', () => closeConnection()),
    );
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    const connected = new Promise((resolve) =>
      server.once('connection', resolve),
    );
    jest
      .spyOn(storage.service, 'presignGetObject')
      .mockResolvedValueOnce(`http://127.0.0.1:${port}/video`);

    const id = await createJob(file);
    await connected;
    await waitForStatus(id, PROCESSING);
    await worker.close();
    await connectionClosed;
    server.close();

    await startWorker();
    await expect(waitForStatus(id, READY)).resolves.toBeDefined();
  }, 40_000);
});
