import { ApiProperty } from '@nestjs/swagger';
import { Video, VideoProcessingStatus } from '../entities/video.entity';
import {
  VIDEO_FAILURE_CODES,
  type VideoFailureCode,
} from '../videos.constants';

/** What the owner sees. Storage keys and internal messages stay out. */
export class VideoDetailsDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'video.mp4' })
  original_filename: string;

  @ApiProperty({ enum: VideoProcessingStatus })
  processing_status: VideoProcessingStatus;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: '`null` while the video is a draft',
  })
  published_at: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  size_bytes: number | null;

  @ApiProperty({ type: Number, nullable: true })
  duration_seconds: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  width: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  height: number | null;

  @ApiProperty({ type: String, nullable: true, example: 'mp4' })
  container: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'h264' })
  video_codec: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  bit_rate: number | null;

  @ApiProperty({ enum: Object.values(VIDEO_FAILURE_CODES), nullable: true })
  failure_code: VideoFailureCode | null;

  @ApiProperty({ format: 'date-time' })
  created_at: string;

  @ApiProperty({ format: 'date-time' })
  updated_at: string;

  static fromEntity(video: Video): VideoDetailsDto {
    return {
      id: video.id,
      original_filename: video.original_filename,
      processing_status: video.processing_status,
      published_at: video.published_at?.toISOString() ?? null,
      size_bytes: video.size_bytes,
      duration_seconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      container: video.container,
      video_codec: video.video_codec,
      audio_codec: video.audio_codec,
      bit_rate: video.bit_rate,
      failure_code: video.failure_code,
      created_at: video.created_at.toISOString(),
      updated_at: video.updated_at.toISOString(),
    };
  }
}
