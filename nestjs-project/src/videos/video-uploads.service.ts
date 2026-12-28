import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { DataSource, In } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { Channel } from '../channels/entities/channel.entity';
import {
  ChannelNotFoundException,
  FileTooLargeException,
  InvalidPartNumbersException,
  InvalidUploadPartsException,
  InvalidUploadStateException,
  TooManyPendingUploadsException,
  UploadSizeMismatchException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import {
  StoragePartsRejectedError,
  StorageUploadNotFoundError,
} from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import type { CompletedPartDto } from './dto/complete-upload.dto';
import type { CreateVideoDto } from './dto/create-video.dto';
import type {
  InitiatedUploadDto,
  PartUrlsDto,
  UploadedPartsDto,
  VideoStatusDto,
} from './dto/upload-responses.dto';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import { sanitizeFilename } from './filename.util';
import { originalKey } from './video-keys.util';
import { VideoProcessingQueue } from './video-processing.queue';
import { VIDEO_FAILURE_CODES } from './videos.constants';
import { VideosService } from './videos.service';

const PENDING_STATUSES = [
  VideoProcessingStatus.PENDING_UPLOAD,
  VideoProcessingStatus.UPLOADING,
];

/** The upload is complete, so repeating the completion changes nothing. */
const COMPLETED_STATUSES = [
  VideoProcessingStatus.UPLOADED,
  VideoProcessingStatus.PROCESSING,
  VideoProcessingStatus.READY,
];

type UploadingVideo = Video & { upload_id: string };

function countParts(video: Video): number {
  return Math.ceil(video.declared_size_bytes / video.part_size_bytes);
}

function assertUploading(video: Video): asserts video is UploadingVideo {
  if (
    video.processing_status !== VideoProcessingStatus.UPLOADING ||
    !video.upload_id
  ) {
    throw new InvalidUploadStateException();
  }
}

/** Upload lifecycle, from the draft to the verified object in storage. */
@Injectable()
export class VideoUploadsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly channelsService: ChannelsService,
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
    private readonly processingQueue: VideoProcessingQueue,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async initiate(
    userId: string,
    { filename, size_bytes }: CreateVideoDto,
  ): Promise<InitiatedUploadDto> {
    if (size_bytes > this.config.maxSizeBytes) {
      throw new FileTooLargeException();
    }
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) throw new ChannelNotFoundException();

    const video = await this.createDraft(channel.id, filename, size_bytes);
    const uploadId = await this.openMultipartUpload(video.id);

    const { affected } = await this.dataSource.getRepository(Video).update(
      { id: video.id, processing_status: VideoProcessingStatus.PENDING_UPLOAD },
      {
        processing_status: VideoProcessingStatus.UPLOADING,
        upload_id: uploadId,
      },
    );
    if (!affected) {
      // Cancelled by the owner while storage was opening the upload.
      await this.storageService.abortMultipartUpload(
        originalKey(video.id),
        uploadId,
      );
      throw new InvalidUploadStateException();
    }

    return {
      id: video.id,
      processing_status: VideoProcessingStatus.UPLOADING,
      part_size_bytes: video.part_size_bytes,
      part_count: countParts(video),
    };
  }

  async createPartUrls(
    userId: string,
    videoId: string,
    partNumbers: number[],
  ): Promise<PartUrlsDto> {
    const video = await this.videosService.getOwnedVideo(userId, videoId);
    assertUploading(video);
    const partCount = countParts(video);
    if (
      partNumbers.length > this.config.partUrlsPerRequest ||
      partNumbers.some((number) => number > partCount)
    ) {
      throw new InvalidPartNumbersException();
    }

    const ttlSeconds = this.config.partUrlTtlSeconds;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const urls = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storageService.presignUploadPart(
          originalKey(video.id),
          video.upload_id,
          partNumber,
          ttlSeconds,
        ),
      })),
    );
    return { urls, expires_at: expiresAt.toISOString() };
  }

  async listParts(userId: string, videoId: string): Promise<UploadedPartsDto> {
    const video = await this.videosService.getOwnedVideo(userId, videoId);
    assertUploading(video);
    try {
      const parts = await this.storageService.listParts(
        originalKey(video.id),
        video.upload_id,
      );
      return {
        part_size_bytes: video.part_size_bytes,
        part_count: countParts(video),
        parts: parts.map(({ partNumber, etag, sizeBytes }) => ({
          part_number: partNumber,
          etag,
          size_bytes: sizeBytes,
        })),
      };
    } catch (error) {
      if (error instanceof StorageUploadNotFoundError) {
        throw new InvalidUploadStateException();
      }
      throw error;
    }
  }

  async complete(
    userId: string,
    videoId: string,
    parts: CompletedPartDto[],
  ): Promise<VideoStatusDto> {
    const video = await this.videosService.getOwnedVideo(userId, videoId);
    if (COMPLETED_STATUSES.includes(video.processing_status)) {
      return { id: video.id, processing_status: video.processing_status };
    }
    assertUploading(video);
    this.assertEveryPartOnce(parts, countParts(video));

    try {
      await this.storageService.completeMultipartUpload(
        originalKey(video.id),
        video.upload_id,
        parts.map(({ part_number, etag }) => ({
          partNumber: part_number,
          etag,
        })),
      );
    } catch (error) {
      if (error instanceof StoragePartsRejectedError) {
        throw new InvalidUploadPartsException();
      }
      // A missing upload may mean that an earlier attempt completed it and was
      // interrupted before saving; the stored object tells the difference.
      if (!(error instanceof StorageUploadNotFoundError)) throw error;
    }

    return {
      id: video.id,
      processing_status: await this.finalizeUpload(video),
    };
  }

  async abort(userId: string, videoId: string): Promise<void> {
    const video = await this.videosService.getOwnedVideo(userId, videoId);
    if (video.processing_status === VideoProcessingStatus.ABANDONED) {
      await this.releaseMultipartUpload(video);
      return;
    }
    if (
      !PENDING_STATUSES.includes(video.processing_status) ||
      !(await this.abandon(video))
    ) {
      throw new InvalidUploadStateException();
    }
  }

  /**
   * Verifies the object in storage and queues its processing. The state and
   * the job are saved in one transaction, so neither exists without the other.
   */
  async finalizeUpload(video: Video): Promise<VideoProcessingStatus> {
    const key = originalKey(video.id);
    const sizeBytes = await this.storageService.getObjectSize(key);
    if (sizeBytes === null) throw new InvalidUploadStateException();

    if (sizeBytes !== video.declared_size_bytes) {
      await this.rejectSizeMismatch(video.id);
      throw new UploadSizeMismatchException();
    }

    const finalized = await this.dataSource.transaction(async (manager) => {
      const { affected } = await manager.update(
        Video,
        { id: video.id, processing_status: VideoProcessingStatus.UPLOADING },
        {
          processing_status: VideoProcessingStatus.UPLOADED,
          size_bytes: sizeBytes,
          original_key: key,
          upload_id: null,
        },
      );
      if (!affected) return false;
      await this.processingQueue.enqueue(video.id, manager);
      return true;
    });
    if (finalized) return VideoProcessingStatus.UPLOADED;

    return this.resolveLostRace(video.id);
  }

  /**
   * Gives up on a pending upload and frees its parts. Returns `false` when the
   * upload was completed in the meantime.
   */
  async abandon(video: Video): Promise<boolean> {
    const { affected } = await this.dataSource
      .getRepository(Video)
      .update(
        { id: video.id, processing_status: In(PENDING_STATUSES) },
        { processing_status: VideoProcessingStatus.ABANDONED },
      );
    if (!affected) {
      const status = await this.findStatus(video.id);
      return status === VideoProcessingStatus.ABANDONED;
    }
    await this.releaseMultipartUpload(video);
    return true;
  }

  /**
   * `upload_id` is cleared only after storage confirms, so that the sweeper
   * finds and repeats an abort that failed.
   */
  async releaseMultipartUpload(video: Video): Promise<void> {
    if (!video.upload_id) return;
    await this.storageService.abortMultipartUpload(
      originalKey(video.id),
      video.upload_id,
    );
    await this.dataSource
      .getRepository(Video)
      .update({ id: video.id }, { upload_id: null });
  }

  private async createDraft(
    channelId: string,
    filename: string,
    sizeBytes: number,
  ): Promise<Video> {
    return this.dataSource.transaction(async (manager) => {
      // Serializes the initiations of a channel; without the lock, concurrent
      // requests would all count the same uploads and exceed the limit.
      await manager.findOneOrFail(Channel, {
        where: { id: channelId },
        lock: { mode: 'pessimistic_write' },
      });
      const pending = await manager.countBy(Video, {
        channel_id: channelId,
        processing_status: In(PENDING_STATUSES),
      });
      if (pending >= this.config.maxPendingUploads) {
        throw new TooManyPendingUploadsException();
      }
      return manager.save(
        manager.create(Video, {
          channel_id: channelId,
          original_filename: sanitizeFilename(filename),
          declared_size_bytes: sizeBytes,
          part_size_bytes: this.config.partSizeBytes,
        }),
      );
    });
  }

  private async openMultipartUpload(videoId: string): Promise<string> {
    try {
      return await this.storageService.createMultipartUpload(
        originalKey(videoId),
      );
    } catch (error) {
      // Otherwise the failed draft would count against the pending limit.
      await this.dataSource
        .getRepository(Video)
        .update(
          { id: videoId },
          { processing_status: VideoProcessingStatus.ABANDONED },
        );
      throw error;
    }
  }

  private assertEveryPartOnce(
    parts: CompletedPartDto[],
    partCount: number,
  ): void {
    const numbers = new Set(parts.map(({ part_number }) => part_number));
    if (
      parts.length !== partCount ||
      numbers.size !== partCount ||
      Math.max(...numbers) > partCount
    ) {
      throw new InvalidPartNumbersException();
    }
  }

  private async rejectSizeMismatch(videoId: string): Promise<void> {
    await this.storageService.deleteObject(originalKey(videoId));
    await this.dataSource.getRepository(Video).update(
      { id: videoId, processing_status: VideoProcessingStatus.UPLOADING },
      {
        processing_status: VideoProcessingStatus.FAILED,
        failure_code: VIDEO_FAILURE_CODES.SIZE_MISMATCH,
        upload_id: null,
      },
    );
  }

  /** Another request changed the video while its object was being verified. */
  private async resolveLostRace(
    videoId: string,
  ): Promise<VideoProcessingStatus> {
    const status = await this.findStatus(videoId);
    if (status && COMPLETED_STATUSES.includes(status)) return status;
    if (status === VideoProcessingStatus.ABANDONED) {
      await this.storageService.deleteObject(originalKey(videoId));
    }
    throw new InvalidUploadStateException();
  }

  private async findStatus(
    videoId: string,
  ): Promise<VideoProcessingStatus | undefined> {
    const video = await this.dataSource.getRepository(Video).findOne({
      select: { id: true, processing_status: true },
      where: { id: videoId },
    });
    return video?.processing_status;
  }
}
