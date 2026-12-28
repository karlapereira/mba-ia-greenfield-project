import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { ProcessFailedError, runProcess } from './process-runner';

jest.mock('node:child_process', () => ({ spawn: jest.fn() }));

const URL_WITH_SIGNATURE =
  'http://minio:9000/bucket/key?X-Amz-Signature=secret';

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
}

describe('runProcess', () => {
  let child: FakeChild;

  beforeEach(() => {
    child = new FakeChild();
    jest.mocked(spawn).mockReturnValue(child as never);
  });

  it('should return stdout and never use a shell', async () => {
    const { signal } = new AbortController();
    const result = runProcess('ffprobe', ['a; rm -rf /'], signal);
    child.stdout.emit('data', Buffer.from('{"a"'));
    child.stdout.emit('data', Buffer.from(':1}'));
    child.emit('close', 0);

    await expect(result).resolves.toBe('{"a":1}');
    expect(spawn).toHaveBeenCalledWith('ffprobe', ['a; rm -rf /'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal,
      killSignal: 'SIGKILL',
    });
  });

  it('should report the exit code and stdout without the signed URL', async () => {
    const result = runProcess(
      'ffprobe',
      [URL_WITH_SIGNATURE],
      new AbortController().signal,
    );
    child.stdout.emit('data', Buffer.from('partial'));
    child.stderr.emit('data', Buffer.from(`${URL_WITH_SIGNATURE}: refused`));
    child.emit('close', 1);

    const error = await result.catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ProcessFailedError);
    expect(error).toMatchObject({ exitCode: 1, stdout: 'partial' });
    expect((error as Error).message).toContain('[url]');
    expect((error as Error).message).not.toContain('secret');
  });

  it('should reject when the binary cannot start', async () => {
    const result = runProcess('missing', [], new AbortController().signal);
    child.emit('error', new Error('spawn ENOENT'));

    await expect(result).rejects.toThrow('ENOENT');
  });

  it('should reject with the abort reason only after the process exits', async () => {
    const controller = new AbortController();
    const reason = new Error('shutting down');
    let settled = false;
    const result = runProcess('ffmpeg', [], controller.signal).finally(() => {
      settled = true;
    });
    result.catch(() => undefined);

    controller.abort(reason);
    child.emit('error', new Error('AbortError'));
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    child.emit('close', null);

    await expect(result).rejects.toBe(reason);
  });
});
