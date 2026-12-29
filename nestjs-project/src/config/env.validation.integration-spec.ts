import { envValidationSchema } from './env.validation';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  S3_BUCKET: 'bucket',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret-key',
};

const validate = (env: Record<string, string>) =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const result = validate({});
    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({ SWAGGER_ENABLED: 'false' });
  });
});

describe('envValidationSchema — storage and video processing', () => {
  it.each(['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])(
    'should require %s',
    (key) => {
      const { error } = envValidationSchema.validate(
        { ...requiredEnv, [key]: undefined },
        { allowUnknown: true, abortEarly: false },
      );
      expect(error?.message).toContain(key);
    },
  );

  it('should apply the documented defaults', () => {
    const result = validate({});
    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({
      VIDEO_MAX_SIZE_BYTES: 10_737_418_240,
      VIDEO_PART_SIZE_BYTES: 33_554_432,
      VIDEO_JOB_EXPIRE_SECONDS: 1200,
      VIDEO_JOB_TIMEOUT_SECONDS: 900,
    });
  });

  it.each([
    ['a part size below 5 MiB', { VIDEO_PART_SIZE_BYTES: '5242879' }],
    ['a maximum above 10 GiB', { VIDEO_MAX_SIZE_BYTES: '10737418241' }],
    ['a 24 h job expiration', { VIDEO_JOB_EXPIRE_SECONDS: '86400' }],
    [
      'a job timeout equal to the expiration',
      { VIDEO_JOB_TIMEOUT_SECONDS: '600', VIDEO_JOB_EXPIRE_SECONDS: '600' },
    ],
    [
      'an expiration below the default timeout',
      { VIDEO_JOB_EXPIRE_SECONDS: '300', VIDEO_JOB_TIMEOUT_SECONDS: '900' },
    ],
  ])('should reject %s', (_description, env) => {
    const { error } = validate(env as Record<string, string>);
    expect(error).toBeDefined();
  });
});
