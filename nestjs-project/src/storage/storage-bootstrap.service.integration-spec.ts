import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import {
  createTestStorageConfig,
  TEST_BUCKET,
} from '../test/create-test-storage';
import { StorageBootstrapService } from './storage-bootstrap.service';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const KEY = 'videos/bootstrap-spec/original';

/** Requires the real MinIO with a valid license (see README.md). */
describe('StorageBootstrapService (integration)', () => {
  const config = createTestStorageConfig();
  let module: TestingModule;
  let bootstrap: StorageBootstrapService;

  const preflight = (origin: string): Promise<Response> =>
    fetch(`${config.endpoint}/${TEST_BUCKET}/${KEY}`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT' },
    });

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    })
      .overrideProvider(storageConfig.KEY)
      .useValue(config)
      .compile();
    bootstrap = module.get(StorageBootstrapService);
    await bootstrap.ensureBucket();
  });

  afterAll(async () => {
    await module.close();
  });

  it('should keep existing objects when it runs again', async () => {
    const storage = module.get(StorageService);
    await storage.putObject(KEY, Buffer.from('content'), 'text/plain');

    await bootstrap.ensureBucket();

    expect(await storage.getObjectSize(KEY)).toBe(7);
    await storage.deleteObject(KEY);
  });

  it('should allow browser uploads only from the configured origin', async () => {
    const [origin] = config.corsAllowedOrigins;

    const allowed = await preflight(origin);
    const denied = await preflight('http://other.test');

    expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });
});
