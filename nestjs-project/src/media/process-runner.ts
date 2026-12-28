import { spawn } from 'node:child_process';

const STDERR_TAIL_LENGTH = 2000;

export class ProcessFailedError extends Error {
  constructor(
    command: string,
    readonly exitCode: number | null,
    readonly stdout: string,
    stderr: string,
  ) {
    super(`${command} exited with code ${exitCode}: ${redactUrls(stderr)}`);
    this.name = ProcessFailedError.name;
  }
}

/** Presigned URLs are credentials and must not reach logs or the database. */
function redactUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s'"]+/g, '[url]').trim();
}

/**
 * Runs a binary without a shell and returns its stdout. When `signal` aborts,
 * the process is killed and the promise rejects only after it has exited.
 */
export async function runProcess(
  command: string,
  args: string[],
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal,
      killSignal: 'SIGKILL',
    });
    const stdout: Buffer[] = [];
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL_LENGTH);
    });
    child.on('error', (error) => {
      if (!signal.aborted) reject(error);
    });
    child.on('close', (exitCode) => {
      const output = Buffer.concat(stdout).toString('utf8');
      if (signal.aborted) {
        reject(signal.reason as Error);
      } else if (exitCode !== 0) {
        reject(new ProcessFailedError(command, exitCode, output, stderr));
      } else {
        resolve(output);
      }
    });
  });
}
