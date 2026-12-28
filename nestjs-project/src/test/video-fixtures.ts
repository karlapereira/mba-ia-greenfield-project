import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';

export async function createTestChannel(
  dataSource: DataSource,
): Promise<Channel> {
  const suffix = randomUUID().slice(0, 8);
  const user = await dataSource.getRepository(User).save({
    email: `user_${suffix}@example.com`,
    password: 'hashed',
    is_confirmed: true,
  });
  return dataSource.getRepository(Channel).save({
    name: `Channel ${suffix}`,
    nickname: `channel_${suffix}`,
    user_id: user.id,
  });
}

export async function createTestVideo(
  dataSource: DataSource,
  channelId: string,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const repository = dataSource.getRepository(Video);
  const { id } = await repository.save(
    repository.create({
      channel_id: channelId,
      original_filename: 'video.mp4',
      part_size_bytes: 5 * 1024 * 1024,
      declared_size_bytes: 1024,
      ...overrides,
    }),
  );
  return repository.findOneByOrFail({ id });
}
