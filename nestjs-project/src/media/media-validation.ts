import { VIDEO_FAILURE_CODES } from '../videos/videos.constants';
import { MediaRejectedError } from './media.errors';

/**
 * The original file is served without transcoding, so only formats that the
 * major browsers play natively are accepted. HEVC is rejected on purpose.
 */
const VIDEO_CODECS = ['h264', 'vp8', 'vp9', 'av1'];
const AUDIO_CODECS = ['aac', 'mp3', 'opus', 'vorbis'];

const MIN_THUMBNAIL_SECONDS = 1;
const MAX_THUMBNAIL_SECONDS = 10;
const THUMBNAIL_POSITION = 0.1;

/** Subset of the ffprobe JSON. Every field may be missing. */
export interface ProbeOutput {
  format?: { format_name?: string; duration?: string; bit_rate?: string };
  streams?: ProbeStream[];
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
}

export interface MediaMetadata {
  container: 'mp4' | 'webm';
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  video_codec: string;
  audio_codec: string | null;
  bit_rate: number | null;
}

export function validateMedia({
  format = {},
  streams = [],
}: ProbeOutput): MediaMetadata {
  const container = resolveContainer(format.format_name);
  const video = streams.find(
    ({ codec_type, disposition }) =>
      codec_type === 'video' && !disposition?.attached_pic,
  );
  if (!video) {
    throw new MediaRejectedError(
      VIDEO_FAILURE_CODES.NO_VIDEO_STREAM,
      'The file has no video stream',
    );
  }
  const audio = streams.find(({ codec_type }) => codec_type === 'audio');

  return {
    container,
    duration_seconds:
      parsePositive(format.duration) ?? parsePositive(video.duration),
    ...resolveDimensions(video),
    video_codec: requireCodec('video', video.codec_name, VIDEO_CODECS),
    audio_codec: audio
      ? requireCodec('audio', audio.codec_name, AUDIO_CODECS)
      : null,
    bit_rate: parsePositive(format.bit_rate),
  };
}

/** Around 10% of the video, skipping opening black frames when possible. */
export function getThumbnailPosition(durationSeconds: number | null): number {
  if (durationSeconds === null) return MIN_THUMBNAIL_SECONDS;
  const position = Math.min(
    Math.max(durationSeconds * THUMBNAIL_POSITION, MIN_THUMBNAIL_SECONDS),
    MAX_THUMBNAIL_SECONDS,
  );
  return Math.min(position, durationSeconds / 2);
}

function resolveContainer(formatName = ''): MediaMetadata['container'] {
  const names = formatName.split(',');
  if (names.includes('mp4')) return 'mp4';
  if (names.includes('webm')) return 'webm';
  throw new MediaRejectedError(
    VIDEO_FAILURE_CODES.UNSUPPORTED_CONTAINER,
    'The container is not supported',
  );
}

function requireCodec(
  type: string,
  codec: string | undefined,
  accepted: string[],
): string {
  if (codec && accepted.includes(codec)) return codec;
  throw new MediaRejectedError(
    VIDEO_FAILURE_CODES.UNSUPPORTED_CODEC,
    `The ${type} codec "${codec ?? 'unknown'}" is not supported`,
  );
}

/** Phones store portrait videos as landscape plus a rotation. */
function resolveDimensions({
  width,
  height,
  side_data_list = [],
}: ProbeStream): Pick<MediaMetadata, 'width' | 'height'> {
  const rotation =
    side_data_list.find((data) => data.rotation !== undefined)?.rotation ?? 0;
  const isSideways = Math.abs(rotation) % 180 === 90;
  const [displayWidth, displayHeight] = isSideways
    ? [height, width]
    : [width, height];
  return { width: displayWidth || null, height: displayHeight || null };
}

function parsePositive(value: string | undefined): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
