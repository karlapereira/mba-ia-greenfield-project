import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { Video } from './entities/video.entity';

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
  ) {}

  /**
   * An unknown id and a video of another user give the same error, so the API
   * does not reveal that the video exists.
   */
  async getOwnedVideo(userId: string, videoId: string): Promise<Video> {
    const video = await this.videoRepository.findOneBy({
      id: videoId,
      channel: { user_id: userId },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }
}
