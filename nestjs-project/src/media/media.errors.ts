import type { VideoFailureCode } from '../videos/videos.constants';

/** The file itself is the problem: trying again gives the same result. */
export class MediaRejectedError extends Error {
  constructor(
    readonly failureCode: VideoFailureCode,
    message: string,
  ) {
    super(message);
    this.name = MediaRejectedError.name;
  }
}
