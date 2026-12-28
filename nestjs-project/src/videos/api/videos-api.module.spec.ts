import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import appConfig from '../../config/app.config';
import authConfig from '../../config/auth.config';
import databaseConfig from '../../config/database.config';
import mailConfig from '../../config/mail.config';
import queueConfig from '../../config/queue.config';
import storageConfig from '../../config/storage.config';
import videoConfig from '../../config/video.config';
import { createTestDataSource } from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video } from '../entities/video.entity';
import { VideoUploadsController } from './video-uploads.controller';
import { VideosApiModule } from './videos-api.module';
import { VideosController } from './videos.controller';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideosApiModule', () => {
  it('should compile with its controllers', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            appConfig,
            authConfig,
            databaseConfig,
            mailConfig,
            queueConfig,
            storageConfig,
            videoConfig,
          ],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosApiModule,
      ],
    }).compile();

    expect(module.get(VideosController)).toBeDefined();
    expect(module.get(VideoUploadsController)).toBeDefined();
    await module.close();
  }, 30_000);
});
