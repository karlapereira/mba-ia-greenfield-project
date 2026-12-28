import { existsSync } from 'node:fs';
import { Injectable } from '@nestjs/common';
import {
  VIDEO_FAILURE_CODES,
  type VideoFailureCode,
} from '../videos/videos.constants';
import { MediaRejectedError } from './media.errors';
import {
  getThumbnailPosition,
  type MediaMetadata,
  type ProbeOutput,
  validateMedia,
} from './media-validation';
import { ProcessFailedError, runProcess } from './process-runner';

const NETWORK_TIMEOUT_MICROSECONDS = 30_000_000;

/**
 * An uploaded file is untrusted and may be a playlist. The whitelists stop it
 * from making the worker open local files or other addresses.
 */
const INPUT_ARGS = [
  '-protocol_whitelist',
  'http,https,tcp,tls',
  '-format_whitelist',
  'mov,matroska',
  '-rw_timeout',
  String(NETWORK_TIMEOUT_MICROSECONDS),
];

/** At most 1280x720, keeping the aspect ratio and never enlarging. */
const THUMBNAIL_FILTER =
  "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease";

/** FFmpeg error codes that describe the file. Any other code is transient. */
const PERMANENT_PROBE_ERRORS = new Map<number, [VideoFailureCode, string]>([
  [
    -1094995529,
    [VIDEO_FAILURE_CODES.UNREADABLE_MEDIA, 'The file is not a readable video'],
  ],
  [
    -22,
    [
      VIDEO_FAILURE_CODES.UNSUPPORTED_CONTAINER,
      'The container is not supported',
    ],
  ],
]);

@Injectable()
export class FfmpegService {
  /** Throws `MediaRejectedError` when the file cannot be accepted. */
  async probe(url: string, signal: AbortSignal): Promise<MediaMetadata> {
    try {
      const output = await runProcess(
        'ffprobe',
        [
          '-v',
          'error',
          ...INPUT_ARGS,
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          '-show_error',
          url,
        ],
        signal,
      );
      return validateMedia(JSON.parse(output) as ProbeOutput);
    } catch (error) {
      if (error instanceof ProcessFailedError) {
        const rejection = PERMANENT_PROBE_ERRORS.get(
          this.parseErrorCode(error.stdout),
        );
        if (rejection) throw new MediaRejectedError(...rejection);
      }
      throw error;
    }
  }

  /** Writes one JPEG frame of the video to `outputPath`. */
  async extractThumbnail(
    url: string,
    durationSeconds: number | null,
    outputPath: string,
    signal: AbortSignal,
  ): Promise<void> {
    // FFmpeg exits with code 0 even when no frame exists at the position.
    for (const seconds of [getThumbnailPosition(durationSeconds), 0]) {
      await runProcess(
        'ffmpeg',
        [
          '-nostdin',
          '-y',
          '-v',
          'error',
          ...INPUT_ARGS,
          '-ss',
          String(seconds),
          '-i',
          url,
          '-frames:v',
          '1',
          '-vf',
          THUMBNAIL_FILTER,
          outputPath,
        ],
        signal,
      );
      if (existsSync(outputPath)) return;
    }
    throw new MediaRejectedError(
      VIDEO_FAILURE_CODES.UNREADABLE_MEDIA,
      'No frame could be decoded from the video',
    );
  }

  private parseErrorCode(stdout: string): number {
    try {
      const { error } = JSON.parse(stdout) as { error?: { code?: number } };
      return error?.code ?? 0;
    } catch {
      return 0; // No JSON means the process died before describing the error.
    }
  }
}
