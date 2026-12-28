import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  VideoNotFoundException,
  VideoNotReadyException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import type { DeliveryUrlDto } from './dto/delivery-url.dto';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import { buildAttachmentDisposition } from './filename.util';

type StoredVideo = Video & { original_key: string };

/** Taken from the probed container, never from what the client declared. */
const CONTENT_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/** Decides who can read a video and issues temporary URLs for its file. */
@Injectable()
export class VideoDeliveryService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async createPlaybackUrl(
    userId: string | null,
    videoId: string,
  ): Promise<DeliveryUrlDto> {
    const video = await this.getReadableVideo(userId, videoId);
    return this.presign(video, this.config.playbackUrlTtlSeconds);
  }

  async createDownloadUrl(
    userId: string,
    videoId: string,
  ): Promise<DeliveryUrlDto> {
    const video = await this.getReadableVideo(userId, videoId);
    return this.presign(
      video,
      this.config.downloadUrlTtlSeconds,
      buildAttachmentDisposition(video.original_filename),
    );
  }

  /**
   * The owner always has access; everyone else only to a published video that
   * is ready. Without access the error is the same as for an unknown id.
   */
  private async getReadableVideo(
    userId: string | null,
    videoId: string,
  ): Promise<StoredVideo> {
    const video = await this.videoRepository.findOne({
      where: { id: videoId },
      relations: { channel: true },
    });
    if (!video) throw new VideoNotFoundException();

    const isOwner = userId !== null && video.channel.user_id === userId;
    const isPublic =
      video.published_at !== null &&
      video.processing_status === VideoProcessingStatus.READY;
    if (!isOwner && !isPublic) throw new VideoNotFoundException();
    if (!video.original_key) throw new VideoNotReadyException();
    return video as StoredVideo;
  }

  private async presign(
    video: StoredVideo,
    ttlSeconds: number,
    contentDisposition?: string,
  ): Promise<DeliveryUrlDto> {
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const url = await this.storageService.presignGetObject(video.original_key, {
      audience: 'public',
      expiresInSeconds: ttlSeconds,
      contentDisposition,
      contentType:
        CONTENT_TYPES[video.container ?? ''] ?? 'application/octet-stream',
    });
    return { url, expires_at: expiresAt.toISOString() };
  }
}
