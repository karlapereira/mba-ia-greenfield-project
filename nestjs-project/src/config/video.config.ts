import { registerAs } from '@nestjs/config';

export default registerAs('video', () => ({
  maxSizeBytes: parseInt(process.env.VIDEO_MAX_SIZE_BYTES || '10737418240', 10),
  partSizeBytes: parseInt(process.env.VIDEO_PART_SIZE_BYTES || '33554432', 10),
  partUrlTtlSeconds: parseInt(
    process.env.VIDEO_PART_URL_TTL_SECONDS || '3600',
    10,
  ),
  partUrlsPerRequest: parseInt(
    process.env.VIDEO_PART_URLS_PER_REQUEST || '50',
    10,
  ),
  maxPendingUploads: parseInt(process.env.VIDEO_MAX_PENDING_UPLOADS || '5', 10),
  uploadExpirationHours: parseInt(
    process.env.VIDEO_UPLOAD_EXPIRATION_HOURS || '24',
    10,
  ),
  playbackUrlTtlSeconds: parseInt(
    process.env.VIDEO_PLAYBACK_URL_TTL_SECONDS || '3600',
    10,
  ),
  downloadUrlTtlSeconds: parseInt(
    process.env.VIDEO_DOWNLOAD_URL_TTL_SECONDS || '900',
    10,
  ),
}));
