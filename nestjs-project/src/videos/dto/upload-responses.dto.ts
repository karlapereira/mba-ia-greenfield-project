import { ApiProperty } from '@nestjs/swagger';
import { VideoProcessingStatus } from '../entities/video.entity';

export class VideoStatusDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VideoProcessingStatus })
  processing_status: VideoProcessingStatus;
}

export class InitiatedUploadDto extends VideoStatusDto {
  @ApiProperty({ type: 'integer', example: 33554432 })
  part_size_bytes: number;

  @ApiProperty({ type: 'integer', example: 320 })
  part_count: number;
}

export class PartUrlDto {
  @ApiProperty({ type: 'integer', example: 1 })
  part_number: number;

  @ApiProperty({ format: 'uri' })
  url: string;
}

export class PartUrlsDto {
  @ApiProperty({ type: [PartUrlDto] })
  urls: PartUrlDto[];

  @ApiProperty({ format: 'date-time' })
  expires_at: string;
}

export class UploadedPartDto {
  @ApiProperty({ type: 'integer', example: 1 })
  part_number: number;

  @ApiProperty({ example: '"9b2cf535f27731c974343645a3985328"' })
  etag: string;

  @ApiProperty({ type: 'integer', example: 33554432 })
  size_bytes: number;
}

export class UploadedPartsDto {
  @ApiProperty({ type: 'integer', example: 33554432 })
  part_size_bytes: number;

  @ApiProperty({ type: 'integer', example: 320 })
  part_count: number;

  @ApiProperty({ type: [UploadedPartDto] })
  parts: UploadedPartDto[];
}
