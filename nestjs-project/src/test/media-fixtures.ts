import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProcess } from '../media/process-runner';

/** Runs FFmpeg and returns the generated file; no binaries in the repository. */
export async function generateMedia(
  filename: string,
  args: string[],
): Promise<Buffer> {
  const directory = await mkdtemp(join(tmpdir(), 'media-fixture-'));
  try {
    const path = join(directory, filename);
    await runProcess(
      'ffmpeg',
      ['-nostdin', '-v', 'error', ...args, path],
      AbortSignal.timeout(30_000),
    );
    return await readFile(path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Arguments of a test pattern; add codecs and other options after them. */
export function testPattern(size: string, seconds: number): string[] {
  return ['-f', 'lavfi', '-i', `testsrc=size=${size}:duration=${seconds}`];
}

export function testTone(seconds: number): string[] {
  return ['-f', 'lavfi', '-i', `sine=duration=${seconds}`];
}

export const H264_ARGS = [
  '-c:v',
  'libx264',
  '-preset',
  'ultrafast',
  '-pix_fmt',
  'yuv420p',
];
