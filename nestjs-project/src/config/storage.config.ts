import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  /** Reached by the API and the worker inside the Compose network. */
  endpoint: process.env.S3_ENDPOINT || 'http://minio:9000',
  /** Reached by the browser; used only to sign URLs. */
  publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || 'http://localhost:9000',
  region: process.env.S3_REGION || 'us-east-1',
  bucket: process.env.S3_BUCKET || '',
  accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
  corsAllowedOrigins: (
    process.env.S3_CORS_ALLOWED_ORIGINS || 'http://localhost:3001'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
}));
