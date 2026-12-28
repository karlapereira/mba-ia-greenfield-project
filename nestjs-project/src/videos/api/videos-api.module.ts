import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { VideosModule } from '../videos.module';
import { VideoUploadsController } from './video-uploads.controller';
import { VideosController } from './videos.controller';

/**
 * Kept apart from `VideosModule` so that the worker can use the domain without
 * loading authentication and e-mail.
 */
@Module({
  imports: [AuthModule, VideosModule],
  controllers: [VideosController, VideoUploadsController],
})
export class VideosApiModule {}
