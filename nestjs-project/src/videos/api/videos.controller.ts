import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Public } from '../../auth/decorators/public.decorator';
import { OptionalJwtAuthGuard } from '../../auth/guards/optional-jwt-auth.guard';
import { ApiErrorEnvelope } from '../../common/openapi/api-error-envelope.dto';
import { CreateVideoDto } from '../dto/create-video.dto';
import { DeliveryUrlDto } from '../dto/delivery-url.dto';
import { InitiatedUploadDto } from '../dto/upload-responses.dto';
import { VideoDetailsDto } from '../dto/video-details.dto';
import { VideoDeliveryService } from '../video-delivery.service';
import { VideoUploadsService } from '../video-uploads.service';
import { VideosService } from '../videos.service';

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videosService: VideosService,
    private readonly videoUploadsService: VideoUploadsService,
    private readonly videoDeliveryService: VideoDeliveryService,
  ) {}

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Creates the video as a draft and opens a multipart upload in storage. The file is not sent to this API: request the part URLs and upload each part directly to storage.',
  })
  @ApiResponse({
    status: 201,
    description: 'Upload started',
    type: InitiatedUploadDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'The user has no channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Too many uploads in progress',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 413,
    description: 'File exceeds the maximum allowed size',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<InitiatedUploadDto> {
    return this.videoUploadsService.initiate(user.sub, dto);
  }

  @Get(':id')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the state of an own video',
    description:
      'Returns the processing state, the extracted metadata and, when it failed, the reason. Only the owner has access.',
  })
  @ApiResponse({ status: 200, description: 'Video', type: VideoDetailsDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async findOne(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VideoDetailsDto> {
    return VideoDetailsDto.fromEntity(
      await this.videosService.getOwnedVideo(user.sub, id),
    );
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id/playback')
  @SkipThrottle()
  @ApiOperation({
    summary: 'Get a playback URL',
    description:
      'Returns a temporary URL that the player reads directly from storage, with support for `Range`. Anyone can play a published video that is ready. The owner can also play a draft by sending the access token.',
  })
  @ApiResponse({ status: 200, description: 'URL issued', type: DeliveryUrlDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'The access token sent is invalid or expired',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not available to the caller',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The video has no stored file yet',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getPlaybackUrl(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DeliveryUrlDto> {
    return this.videoDeliveryService.createPlaybackUrl(user?.sub ?? null, id);
  }

  @Get(':id/download')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get a download URL',
    description:
      'Returns a temporary URL that downloads the original file with its original name.',
  })
  @ApiResponse({ status: 200, description: 'URL issued', type: DeliveryUrlDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not available to the caller',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The video has no stored file yet',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getDownloadUrl(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DeliveryUrlDto> {
    return this.videoDeliveryService.createDownloadUrl(user.sub, id);
  }
}
