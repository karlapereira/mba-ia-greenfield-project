import { MediaRejectedError } from './media.errors';
import {
  getThumbnailPosition,
  type ProbeOutput,
  validateMedia,
} from './media-validation';

const MP4 = 'mov,mp4,m4a,3gp,3g2,mj2';
const WEBM = 'matroska,webm';

function buildProbe(
  format_name: string,
  video: string,
  audio?: string,
): ProbeOutput {
  return {
    format: { format_name, duration: '5.000000', bit_rate: '1000' },
    streams: [
      { codec_type: 'video', codec_name: video, width: 640, height: 360 },
      ...(audio ? [{ codec_type: 'audio', codec_name: audio }] : []),
    ],
  };
}

function getFailureCode(probe: ProbeOutput): string | undefined {
  try {
    validateMedia(probe);
    return undefined;
  } catch (error) {
    return (error as MediaRejectedError).failureCode;
  }
}

describe('validateMedia', () => {
  it('should normalize the metadata', () => {
    expect(validateMedia(buildProbe(MP4, 'h264', 'aac'))).toEqual({
      container: 'mp4',
      duration_seconds: 5,
      width: 640,
      height: 360,
      video_codec: 'h264',
      audio_codec: 'aac',
      bit_rate: 1000,
    });
  });

  it.each([
    [WEBM, 'vp8', 'vorbis', 'webm'],
    [WEBM, 'vp9', 'opus', 'webm'],
    [WEBM, 'av1', undefined, 'webm'],
    [MP4, 'av1', 'mp3', 'mp4'],
  ])('should accept %s with %s and %s', (format, video, audio, container) => {
    expect(validateMedia(buildProbe(format, video, audio))).toMatchObject({
      container,
      video_codec: video,
      audio_codec: audio ?? null,
    });
  });

  it.each([
    ['UNSUPPORTED_CONTAINER', buildProbe('avi', 'h264')],
    ['UNSUPPORTED_CONTAINER', {}],
    ['UNSUPPORTED_CODEC', buildProbe(MP4, 'hevc', 'aac')],
    ['UNSUPPORTED_CODEC', buildProbe(MP4, 'h264', 'ac3')],
    ['NO_VIDEO_STREAM', { format: { format_name: MP4 }, streams: [] }],
  ])('should reject with %s', (code, probe) => {
    expect(getFailureCode(probe)).toBe(code);
  });

  it('should ignore cover art when looking for a video stream', () => {
    const probe = buildProbe(MP4, 'mjpeg', 'aac');
    probe.streams![0].disposition = { attached_pic: 1 };

    expect(getFailureCode(probe)).toBe('NO_VIDEO_STREAM');
  });

  it('should accept a file without duration or bit rate', () => {
    const probe = buildProbe(WEBM, 'vp9');
    probe.format = { format_name: WEBM };

    expect(validateMedia(probe)).toMatchObject({
      duration_seconds: null,
      bit_rate: null,
    });
  });

  it('should return the displayed dimensions of a rotated video', () => {
    const probe = buildProbe(MP4, 'h264');
    probe.streams![0].side_data_list = [{}, { rotation: -90 }];

    expect(validateMedia(probe)).toMatchObject({ width: 360, height: 640 });
  });
});

describe('getThumbnailPosition', () => {
  it.each([
    [50, 5],
    [5, 1],
    [3600, 10],
    [1, 0.5],
    [null, 1],
  ])('should place the frame of a %s s video at %s s', (duration, expected) => {
    expect(getThumbnailPosition(duration)).toBe(expected);
  });
});
