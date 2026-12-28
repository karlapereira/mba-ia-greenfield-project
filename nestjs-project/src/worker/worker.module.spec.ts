import { Test } from '@nestjs/testing';
import { AuthService } from '../auth/auth.service';
import { MailService } from '../mail/mail.service';
import { VideoJobsConsumer } from './video-jobs.consumer';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile without authentication and e-mail', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(module.get(VideoJobsConsumer)).toBeDefined();
    for (const service of [AuthService, MailService]) {
      expect(() => module.get(service, { strict: false })).toThrow();
    }
    await module.close();
  }, 30_000);
});
