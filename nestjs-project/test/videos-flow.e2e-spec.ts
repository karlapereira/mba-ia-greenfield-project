import { Logger } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service';
import queueConfig from '../src/config/queue.config';
import { FfmpegService } from '../src/media/ffmpeg.service';
import { MailService } from '../src/mail/mail.service';
import {
  generateMedia,
  H264_ARGS,
  testPattern,
} from '../src/test/media-fixtures';
import { Video } from '../src/videos/entities/video.entity';
import { VideoProcessingService } from '../src/worker/video-processing.service';
import {
  createVideosApp,
  PART_SIZE,
  type VideosTestApp,
} from './create-videos-app';

const CREDENTIALS = { email: 'flow@example.com', password: 'password123' };
const FILENAME = 'férias na praia.mp4';

describe('Video flow (e2e)', () => {
  let context: VideosTestApp;
  let processingService: VideoProcessingService;
  let file: Buffer;
  let token: string;

  const api = () => request(context.app.getHttpServer());
  const authorization = () => ({ Authorization: `Bearer ${token}` });

  const login = async (): Promise<string> => {
    let confirmation = '';
    jest
      .spyOn(
        context.app.get(MailService, { strict: false }),
        'sendConfirmationEmail',
      )
      .mockImplementationOnce((_email, _name, value) => {
        confirmation = value;
        return Promise.resolve();
      });
    await context.app.get(AuthService).register(CREDENTIALS);
    await context.app.get(AuthService).confirm(confirmation);
    const response = await api().post('/auth/login').send(CREDENTIALS);
    return (response.body as { access_token: string }).access_token;
  };

  /** Does what the client does: sends each part directly to storage. */
  const upload = async (): Promise<string> => {
    const started = await api()
      .post('/videos')
      .set(authorization())
      .send({ filename: FILENAME, size_bytes: file.length })
      .expect(201);
    const { id, part_count } = started.body as {
      id: string;
      part_count: number;
    };
    expect(part_count).toBeGreaterThan(1);

    const signed = await api()
      .post(`/videos/${id}/upload/part-urls`)
      .set(authorization())
      .send({
        part_numbers: Array.from({ length: part_count }, (_, i) => i + 1),
      })
      .expect(200);
    const { urls } = signed.body as {
      urls: { part_number: number; url: string }[];
    };
    const parts = await Promise.all(
      urls.map(async ({ part_number, url }) => {
        const start = (part_number - 1) * PART_SIZE;
        const response = await fetch(url, {
          method: 'PUT',
          body: new Uint8Array(file.subarray(start, start + PART_SIZE)),
        });
        return { part_number, etag: response.headers.get('etag') };
      }),
    );

    await api()
      .post(`/videos/${id}/upload/complete`)
      .set(authorization())
      .send({ parts })
      .expect(200);
    return id;
  };

  const getUrl = async (
    path: string,
    headers: Record<string, string> = {},
  ): Promise<string> => {
    const response = await api().get(path).set(headers).expect(200);
    return (response.body as { url: string }).url;
  };

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    context = await createVideosApp({ partSizeBytes: PART_SIZE });
    await context.reset();
    processingService = new VideoProcessingService(
      context.dataSource.getRepository(Video),
      context.storage.service,
      new FfmpegService(),
      queueConfig(),
    );
    // Noise does not compress, which gives a file above one part in 3 s.
    file = await generateMedia('video.mp4', [
      ...testPattern('640x360', 3),
      '-vf',
      'noise=alls=100:allf=t',
      ...H264_ARGS,
      '-b:v',
      '20M',
    ]);
    expect(file.length).toBeGreaterThan(PART_SIZE);
    token = await login();
  }, 60_000);

  afterAll(async () => {
    await context.reset();
    await context.close();
    jest.restoreAllMocks();
  });

  it('should take a video from upload to playback and download', async () => {
    const id = await upload();

    await processingService.process(id, new AbortController().signal);

    const response = await api()
      .get(`/videos/${id}`)
      .set(authorization())
      .expect(200);
    expect(response.body).toMatchObject({
      processing_status: 'ready',
      size_bytes: file.length,
      width: 640,
      height: 360,
      published_at: null,
    });
    expect(
      (response.body as { duration_seconds: number }).duration_seconds,
    ).toBeCloseTo(3, 1);
    const repository = context.dataSource.getRepository(Video);
    const { thumbnail_key } = await repository.findOneByOrFail({ id });
    expect(
      await context.storage.service.getObjectSize(thumbnail_key ?? ''),
    ).toBeGreaterThan(0);

    // A draft is visible only to its owner.
    await api().get(`/videos/${id}/playback`).expect(404);
    await getUrl(`/videos/${id}/playback`, authorization());

    await repository.update({ id }, { published_at: new Date() });
    const middle = Math.floor(file.length / 2);
    const range = await fetch(await getUrl(`/videos/${id}/playback`), {
      headers: { Range: `bytes=${middle}-${middle + 99}` },
    });
    expect(range.status).toBe(206);
    expect(range.headers.get('content-type')).toBe('video/mp4');
    const chunk = Buffer.from(await range.arrayBuffer());
    expect(chunk.equals(file.subarray(middle, middle + 100))).toBe(true);

    const download = await fetch(
      await getUrl(`/videos/${id}/download`, authorization()),
    );
    expect(download.headers.get('content-disposition')).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent(FILENAME)}`,
    );
    const downloaded = Buffer.from(await download.arrayBuffer());
    expect(downloaded.equals(file)).toBe(true);
  }, 60_000);

  it('should give two uploads of the same file different ids and URLs', async () => {
    const [first, second] = [await upload(), await upload()];

    expect(first).not.toBe(second);
    const urls = await Promise.all(
      [first, second].map((id) =>
        getUrl(`/videos/${id}/playback`, authorization()),
      ),
    );
    expect(new URL(urls[0]).pathname).not.toBe(new URL(urls[1]).pathname);
  }, 60_000);
});
