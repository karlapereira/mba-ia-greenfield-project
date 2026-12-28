import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTestStorage,
  type TestStorage,
} from '../test/create-test-storage';
import {
  generateMedia,
  H264_ARGS,
  testPattern,
  testTone,
} from '../test/media-fixtures';
import { FfmpegService } from './ffmpeg.service';
import { MediaRejectedError } from './media.errors';
import type { ProbeOutput } from './media-validation';
import { runProcess } from './process-runner';

const KEY = 'videos/ffmpeg-spec/original';

describe('FfmpegService (integration)', () => {
  const service = new FfmpegService();
  const signal = AbortSignal.timeout(60_000);
  let storage: TestStorage;
  let directory: string;

  /** Stores the file and returns the URL the worker would use. */
  const store = async (body: Buffer): Promise<string> => {
    await storage.service.putObject(KEY, body, 'application/octet-stream');
    return storage.service.presignGetObject(KEY, {
      audience: 'internal',
      expiresInSeconds: 600,
    });
  };

  const probeFailure = async (body: Buffer): Promise<string | undefined> => {
    const error = await service
      .probe(await store(body), signal)
      .catch((reason: unknown) => reason);
    return error instanceof MediaRejectedError ? error.failureCode : undefined;
  };

  const readImageSize = async (path: string): Promise<number[]> => {
    const output = await runProcess(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_streams', path],
      signal,
    );
    const { streams = [] } = JSON.parse(output) as ProbeOutput;
    return [streams[0].width ?? 0, streams[0].height ?? 0];
  };

  beforeAll(async () => {
    storage = await createTestStorage();
    directory = await mkdtemp(join(tmpdir(), 'ffmpeg-spec-'));
  });

  afterAll(async () => {
    await storage.clear();
    await storage.close();
    await rm(directory, { recursive: true, force: true });
  });

  describe('probe', () => {
    it('should describe an MP4', async () => {
      const file = await generateMedia('video.mp4', [
        ...testPattern('640x360', 5),
        ...testTone(5),
        ...H264_ARGS,
        '-c:a',
        'aac',
      ]);

      const metadata = await service.probe(await store(file), signal);

      expect(metadata).toMatchObject({
        container: 'mp4',
        width: 640,
        height: 360,
        video_codec: 'h264',
        audio_codec: 'aac',
      });
      expect(metadata.duration_seconds).toBeCloseTo(5, 1);
      expect(metadata.bit_rate).toBeGreaterThan(0);
    });

    it.each([
      ['video.mov', H264_ARGS, 'mp4', 'h264'],
      ['video.webm', ['-c:v', 'libvpx'], 'webm', 'vp8'],
    ])('should accept %s', async (name, args, container, video_codec) => {
      const file = await generateMedia(name, [
        ...testPattern('320x180', 1),
        ...args,
      ]);

      await expect(
        service.probe(await store(file), signal),
      ).resolves.toMatchObject({ container, video_codec, audio_codec: null });
    });

    it('should reject a renamed text file', async () => {
      const text = Buffer.from('this is not a video\n'.repeat(100));

      expect(await probeFailure(text)).toBe('UNREADABLE_MEDIA');
    });

    it('should not follow the addresses of an uploaded playlist', async () => {
      const playlist = Buffer.from(
        '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://db:5432/a.ts\n#EXT-X-ENDLIST\n',
      );

      expect(await probeFailure(playlist)).toMatch(
        /UNREADABLE_MEDIA|UNSUPPORTED_CONTAINER/,
      );
    });

    it('should reject an AVI', async () => {
      const file = await generateMedia('video.avi', [
        ...testPattern('320x180', 1),
        '-c:v',
        'mpeg4',
      ]);

      expect(await probeFailure(file)).toBe('UNSUPPORTED_CONTAINER');
    });

    it('should reject HEVC', async () => {
      const file = await generateMedia('video.mp4', [
        ...testPattern('320x180', 1),
        '-c:v',
        'libx265',
        '-preset',
        'ultrafast',
        '-x265-params',
        'log-level=none',
      ]);

      expect(await probeFailure(file)).toBe('UNSUPPORTED_CODEC');
    });

    it('should reject audio with cover art', async () => {
      const file = await generateMedia('audio.m4a', [
        ...testTone(1),
        ...testPattern('64x64', 1),
        '-map',
        '0',
        '-map',
        '1',
        '-frames:v',
        '1',
        '-c:a',
        'aac',
        '-c:v',
        'mjpeg',
        '-disposition:v',
        'attached_pic',
      ]);

      expect(await probeFailure(file)).toBe('NO_VIDEO_STREAM');
    });

    it.each([
      ['a missing object', (url: string) => url.replace('original', 'gone')],
      ['unreachable storage', () => 'http://127.0.0.1:1/video'],
    ])('should treat %s as transient', async (_case, change) => {
      const url = change(await store(Buffer.from('x')));

      const error = await service
        .probe(url, signal)
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(MediaRejectedError);
      expect((error as Error).message).not.toContain('http');
    });
  });

  describe('extractThumbnail', () => {
    it.each([
      ['1920x1080', [1280, 720]],
      ['320x180', [320, 180]],
      ['1080x1920', [405, 720]],
    ])('should fit a %s video into %s', async (size, expected) => {
      const file = await generateMedia('video.mp4', [
        ...testPattern(size, 1),
        ...H264_ARGS,
      ]);
      const path = join(directory, `${size}.jpg`);

      await service.extractThumbnail(await store(file), 1, path, signal);

      const header = (await readFile(path)).subarray(0, 3).toString('hex');
      expect(header).toBe('ffd8ff');
      expect(await readImageSize(path)).toEqual(expected);
    });

    it('should use the first frame when the position has none', async () => {
      const file = await generateMedia('video.mp4', [
        ...testPattern('320x180', 1),
        ...H264_ARGS,
      ]);
      const path = join(directory, 'fallback.jpg');

      await service.extractThumbnail(await store(file), 100, path, signal);

      expect(existsSync(path)).toBe(true);
    });
  });

  it('should reject with the abort reason', async () => {
    const reason = new Error('shutting down');
    const path = join(directory, 'never.jpg');

    await expect(
      service.extractThumbnail('http://x', 1, path, AbortSignal.abort(reason)),
    ).rejects.toBe(reason);
  });
});
