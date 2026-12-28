import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import request, { type Response } from 'supertest';
import { VideoProcessingStatus } from '../src/videos/entities/video.entity';
import { Video } from '../src/videos/entities/video.entity';
import { originalKey } from '../src/videos/video-keys.util';
import { createTestChannel, createTestVideo } from '../src/test/video-fixtures';
import { createVideosApp, type VideosTestApp } from './create-videos-app';

const GIB_10 = 10_737_418_240;

interface TestUser {
  token: string;
  channelId: string;
}

describe('Videos (e2e)', () => {
  let context: VideosTestApp;
  let owner: TestUser;
  let other: TestUser;

  const createUser = async (): Promise<TestUser> => {
    const channel = await createTestChannel(context.dataSource);
    const token = context.app
      .get(JwtService, { strict: false })
      .sign({ sub: channel.user_id, email: 'user@example.com' });
    return { token, channelId: channel.id };
  };

  const call = (
    method: 'get' | 'post' | 'delete',
    path: string,
    user: TestUser | null = owner,
    body?: object,
  ): Promise<Response> => {
    const pending = request(context.app.getHttpServer())[method](path);
    if (user) void pending.set('Authorization', `Bearer ${user.token}`);
    return Promise.resolve(body ? pending.send(body) : pending);
  };

  const start = (
    body: object = { filename: 'video.mp4', size_bytes: 10 },
  ): Promise<Response> => call('post', '/videos', owner, body);

  const startId = async (sizeBytes = 10): Promise<string> => {
    const response = await start({
      filename: 'v.mp4',
      size_bytes: sizeBytes,
    });
    return (response.body as { id: string }).id;
  };

  const createVideo = async (overrides: Partial<Video>): Promise<string> => {
    const { id } = await createTestVideo(
      context.dataSource,
      owner.channelId,
      overrides,
    );
    return id;
  };

  const createStoredVideo = async (
    overrides: Partial<Video> = {},
  ): Promise<string> => {
    const id = await createVideo({
      processing_status: VideoProcessingStatus.READY,
      container: 'mp4',
      ...overrides,
    });
    await context.dataSource
      .getRepository(Video)
      .update({ id }, { original_key: originalKey(id) });
    return id;
  };

  const expectError = (
    response: Response,
    statusCode: number,
    error: string,
  ): void => {
    expect(response.status).toBe(statusCode);
    expect(response.body).toMatchObject({ statusCode, error });
  };

  const expectExpiresIn = (response: Response, seconds: number): void => {
    const { expires_at } = response.body as { expires_at: string };
    const remaining = (new Date(expires_at).getTime() - Date.now()) / 1000;
    expect(remaining).toBeGreaterThan(seconds - 10);
    expect(remaining).toBeLessThanOrEqual(seconds);
  };

  beforeAll(async () => {
    context = await createVideosApp();
  });

  beforeEach(async () => {
    await context.reset();
    owner = await createUser();
    other = await createUser();
  });

  afterAll(async () => {
    await context.close();
  });

  describe('authentication and ids', () => {
    it.each([
      ['post', '/videos'],
      ['get', '/videos/:id'],
      ['get', '/videos/:id/download'],
      ['post', '/videos/:id/upload/part-urls'],
      ['get', '/videos/:id/upload/parts'],
      ['post', '/videos/:id/upload/complete'],
      ['delete', '/videos/:id/upload'],
    ] as const)(
      'should answer 401 to %s %s without a token',
      async (method, path) => {
        const response = await call(
          method,
          path.replace(':id', randomUUID()),
          null,
        );

        expect(response.status).toBe(401);
      },
    );

    it.each([
      ['get', '/videos/:id', undefined],
      ['get', '/videos/:id/playback', undefined],
      ['get', '/videos/:id/download', undefined],
      ['post', '/videos/:id/upload/part-urls', { part_numbers: [1] }],
      ['get', '/videos/:id/upload/parts', undefined],
      [
        'post',
        '/videos/:id/upload/complete',
        { parts: [{ part_number: 1, etag: 'a' }] },
      ],
      ['delete', '/videos/:id/upload', undefined],
    ] as const)(
      'should answer 404 to %s %s for another user and 400 for an invalid id',
      async (method, path, body) => {
        const id = await startId();

        expectError(
          await call(method, path.replace(':id', id), other, body),
          404,
          'VIDEO_NOT_FOUND',
        );
        expectError(
          await call(method, path.replace(':id', randomUUID()), owner, body),
          404,
          'VIDEO_NOT_FOUND',
        );
        expectError(
          await call(method, path.replace(':id', 'not-a-uuid'), owner, body),
          400,
          'VALIDATION_ERROR',
        );
      },
    );
  });

  describe('POST /videos', () => {
    it('should start the upload of a 10 GiB file', async () => {
      const response = await start({ filename: 'a.mp4', size_bytes: GIB_10 });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({
        id: expect.any(String) as string,
        processing_status: 'uploading',
        part_size_bytes: 33_554_432,
        part_count: 320,
      });
    });

    it('should reject a file above 10 GiB', async () => {
      expectError(
        await start({ filename: 'a.mp4', size_bytes: GIB_10 + 1 }),
        413,
        'FILE_TOO_LARGE',
      );
    });

    it.each([
      ['no filename', { size_bytes: 1 }],
      ['an empty filename', { filename: '', size_bytes: 1 }],
      ['no size', { filename: 'a.mp4' }],
      ['size zero', { filename: 'a.mp4', size_bytes: 0 }],
      ['a fractional size', { filename: 'a.mp4', size_bytes: 1.5 }],
      ['an unknown field', { filename: 'a.mp4', size_bytes: 1, id: 'x' }],
    ])('should reject %s', async (_case, body) => {
      expectError(await start(body), 400, 'VALIDATION_ERROR');
    });

    it('should limit uploads in progress and free the slot on cancel', async () => {
      const id = await startId();
      for (let index = 0; index < 4; index++) await startId();

      expectError(await start(), 409, 'TOO_MANY_PENDING_UPLOADS');

      await call('delete', `/videos/${id}/upload`);
      expect((await start()).status).toBe(201);
    });
  });

  describe('POST /videos/:id/upload/part-urls', () => {
    const requestUrls = (id: string, part_numbers: unknown) =>
      call('post', `/videos/${id}/upload/part-urls`, owner, { part_numbers });

    it('should issue one URL per part, valid for one hour', async () => {
      const id = await startId(GIB_10);

      const response = await requestUrls(id, [1, 2]);

      expect(response.status).toBe(200);
      const { urls } = response.body as { urls: { part_number: number }[] };
      expect(urls.map(({ part_number }) => part_number)).toEqual([1, 2]);
      expectExpiresIn(response, 3600);
    });

    it('should reject parts out of range or above the request limit', async () => {
      const id = await startId(GIB_10);
      const numbers = Array.from({ length: 51 }, (_, index) => index + 1);

      expect((await requestUrls(id, numbers.slice(0, 50))).status).toBe(200);
      expectError(await requestUrls(id, numbers), 422, 'INVALID_PART_NUMBERS');
      expectError(await requestUrls(id, [321]), 422, 'INVALID_PART_NUMBERS');
    });

    it.each([[[]], [[0]], [[1, 1]], [['1']], ['1'], [undefined]])(
      'should reject part_numbers %j',
      async (part_numbers) => {
        const id = await startId();

        expectError(
          await requestUrls(id, part_numbers),
          400,
          'VALIDATION_ERROR',
        );
      },
    );

    it('should reject a completed video', async () => {
      const id = await createStoredVideo();

      expectError(await requestUrls(id, [1]), 409, 'INVALID_UPLOAD_STATE');
    });
  });

  describe('upload completion and cancel', () => {
    const complete = (id: string, parts: unknown) =>
      call('post', `/videos/${id}/upload/complete`, owner, { parts });

    const uploadOnlyPart = async (id: string, content: string) => {
      const signed = await call(
        'post',
        `/videos/${id}/upload/part-urls`,
        owner,
        { part_numbers: [1] },
      );
      const [{ url }] = (signed.body as { urls: { url: string }[] }).urls;
      const response = await fetch(url, { method: 'PUT', body: content });
      return [{ part_number: 1, etag: response.headers.get('etag') }];
    };

    it('should list, complete once and accept the repeated call', async () => {
      const id = await startId();
      const parts = await uploadOnlyPart(id, '0123456789');

      const list = await call('get', `/videos/${id}/upload/parts`);
      expect(list.status).toBe(200);
      expect(list.body).toMatchObject({
        part_count: 1,
        parts: [{ ...parts[0], size_bytes: 10 }],
      });

      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await complete(id, parts);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ id, processing_status: 'uploaded' });
      }
      expectError(
        await call('delete', `/videos/${id}/upload`),
        409,
        'INVALID_UPLOAD_STATE',
      );
    });

    it('should keep the upload open after a wrong list or ETag', async () => {
      const id = await startId();
      const parts = await uploadOnlyPart(id, '0123456789');

      expectError(
        await complete(id, [{ part_number: 2, etag: 'a' }]),
        422,
        'INVALID_PART_NUMBERS',
      );
      expectError(
        await complete(id, [
          { part_number: 1, etag: '"00000000000000000000000000000000"' },
        ]),
        422,
        'INVALID_UPLOAD_PARTS',
      );
      expect((await complete(id, parts)).status).toBe(200);
    });

    it('should fail the video when the size differs', async () => {
      const id = await startId();
      const parts = await uploadOnlyPart(id, 'short');

      expectError(await complete(id, parts), 422, 'UPLOAD_SIZE_MISMATCH');

      const response = await call('get', `/videos/${id}`);
      expect(response.body).toMatchObject({
        processing_status: 'failed',
        failure_code: 'SIZE_MISMATCH',
      });
    });

    it.each([[[]], [undefined], [[{ part_number: 1 }]], [[{ etag: 'a' }]]])(
      'should reject parts %j',
      async (parts) => {
        const id = await startId();

        expectError(await complete(id, parts), 400, 'VALIDATION_ERROR');
      },
    );

    it('should cancel with 204 and accept the repeated call', async () => {
      const id = await startId();

      expect((await call('delete', `/videos/${id}/upload`)).status).toBe(204);
      expect((await call('delete', `/videos/${id}/upload`)).status).toBe(204);
      expectError(
        await call('get', `/videos/${id}/upload/parts`),
        409,
        'INVALID_UPLOAD_STATE',
      );
    });
  });

  describe('GET /videos/:id', () => {
    it('should return the contract fields and nothing else', async () => {
      const id = await createStoredVideo({
        upload_id: 'secret-upload',
        failure_message: 'internal',
      });

      const response = await call('get', `/videos/${id}`);

      expect(response.status).toBe(200);
      expect(Object.keys(response.body as object).sort()).toEqual(
        [
          'id',
          'original_filename',
          'processing_status',
          'published_at',
          'size_bytes',
          'duration_seconds',
          'width',
          'height',
          'container',
          'video_codec',
          'audio_codec',
          'bit_rate',
          'failure_code',
          'created_at',
          'updated_at',
        ].sort(),
      );
    });

    it('should hide a published video from another user', async () => {
      const id = await createStoredVideo({ published_at: new Date() });

      expectError(
        await call('get', `/videos/${id}`, other),
        404,
        'VIDEO_NOT_FOUND',
      );
    });
  });

  describe('GET /videos/:id/playback', () => {
    it('should serve a draft only to its owner', async () => {
      const path = `/videos/${await createStoredVideo()}/playback`;

      const response = await call('get', path, owner);
      expect(response.status).toBe(200);
      expectExpiresIn(response, 3600);
      expectError(await call('get', path, null), 404, 'VIDEO_NOT_FOUND');
      expectError(await call('get', path, other), 404, 'VIDEO_NOT_FOUND');
    });

    it('should serve a published video to anyone, without rate limit', async () => {
      const id = await createStoredVideo({ published_at: new Date() });

      for (let index = 0; index < 15; index++) {
        const response = await call('get', `/videos/${id}/playback`, null);
        expect(response.status).toBe(200);
      }
    });

    it('should reject an invalid token even on a published video', async () => {
      const id = await createStoredVideo({ published_at: new Date() });

      const response = await call('get', `/videos/${id}/playback`, {
        ...owner,
        token: 'expired',
      });

      expect(response.status).toBe(401);
    });

    it('should answer 409 to the owner when there is no file', async () => {
      const path = `/videos/${await startId()}`;

      for (const action of ['playback', 'download']) {
        expectError(
          await call('get', `${path}/${action}`),
          409,
          'VIDEO_NOT_READY',
        );
      }
    });
  });

  describe('GET /videos/:id/download', () => {
    it('should require login and access to the video', async () => {
      const draft = `/videos/${await createStoredVideo()}/download`;
      const published = `/videos/${await createStoredVideo({
        published_at: new Date(),
      })}/download`;

      expect((await call('get', published, null)).status).toBe(401);
      expectError(await call('get', draft, other), 404, 'VIDEO_NOT_FOUND');
      const response = await call('get', published, other);
      expect(response.status).toBe(200);
      expectExpiresIn(response, 900);
    });
  });
});
