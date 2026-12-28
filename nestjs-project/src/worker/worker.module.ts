import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { configModuleOptions } from '../config/config-module.options';
import { DatabaseModule } from '../database/database.module';
import { MediaModule } from '../media/media.module';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { VideosModule } from '../videos/videos.module';
import { VideoJobsConsumer } from './video-jobs.consumer';
import { VideoProcessingService } from './video-processing.service';
import { VideoSweeperService } from './video-sweeper.service';

@Module({
  imports: [
    ConfigModule.forRoot(configModuleOptions),
    DatabaseModule,
    UsersModule, // Registers `User`, which `Channel` refers to.
    VideosModule,
    StorageModule,
    QueueModule,
    MediaModule,
  ],
  providers: [VideoProcessingService, VideoSweeperService, VideoJobsConsumer],
})
export class WorkerModule {}
