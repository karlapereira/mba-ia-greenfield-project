import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import videoConfig from '../src/config/video.config';
import { StorageBootstrapService } from '../src/storage/storage-bootstrap.service';
import { StorageService } from '../src/storage/storage.service';
import {
  cleanAllJobs,
  cleanAllTables,
} from '../src/test/create-test-data-source';
import {
  createTestStorage,
  type TestStorage,
} from '../src/test/create-test-storage';

/** Smallest size S3 accepts for every part but the last. */
export const PART_SIZE = 5 * 1024 * 1024;

export interface VideosTestApp {
  app: INestApplication<App>;
  dataSource: DataSource;
  storage: TestStorage;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

/** The API with the test storage and, optionally, small upload parts. */
export async function createVideosApp(
  settings: Partial<ReturnType<typeof videoConfig>> = {},
): Promise<VideosTestApp> {
  const storage = await createTestStorage();
  const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(StorageService)
    .useValue(storage.service)
    .overrideProvider(StorageBootstrapService)
    .useValue({})
    .overrideProvider(videoConfig.KEY)
    .useValue({ ...videoConfig(), ...settings })
    .compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  const dataSource = app.get(DataSource);
  const throttler = app.get<ThrottlerStorageService>(ThrottlerStorage);
  return {
    app,
    dataSource,
    storage,
    reset: async () => {
      await cleanAllTables(dataSource);
      await cleanAllJobs(dataSource);
      await storage.clear();
      throttler.storage.clear();
    },
    close: async () => {
      await app.close();
      await storage.close();
    },
  };
}
