import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelsModule } from '../channels/channels.module';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { Video } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';
import { VideoProcessingQueue } from './video-processing.queue';
import { VideoUploadsService } from './video-uploads.service';
import { VideosService } from './videos.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    ChannelsModule,
    QueueModule,
    StorageModule,
  ],
  providers: [
    VideoProcessingQueue,
    VideosService,
    VideoUploadsService,
    VideoDeliveryService,
  ],
  exports: [
    TypeOrmModule,
    VideoProcessingQueue,
    VideosService,
    VideoUploadsService,
    VideoDeliveryService,
  ],
})
export class VideosModule {}
