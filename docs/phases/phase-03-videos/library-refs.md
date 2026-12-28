---
libs:
  "pg-boss":
    version: "11.1.2"
    context7_id: null
    source: "https://github.com/timgit/pg-boss/tree/11.1.2/docs"
    fetched_at: "2026-12-28T19:36:11-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1185.0"
    context7_id: null
    source: "https://github.com/aws/aws-sdk-js-v3/tree/v3.1185.0"
    fetched_at: "2026-12-28T19:36:11-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1185.0"
    context7_id: null
    source: "https://github.com/aws/aws-sdk-js-v3/tree/v3.1185.0/packages/s3-request-presigner"
    fetched_at: "2026-12-28T19:36:11-03:00"
  "@aws-sdk/lib-storage":
    version: "^3.1185.0"
    context7_id: null
    source: "https://github.com/aws/aws-sdk-js-v3/tree/v3.1185.0/lib/lib-storage"
    fetched_at: "2026-12-28T19:36:11-03:00"
  "aws-sdk-client-mock":
    version: "^4.1.0"
    context7_id: null
    source: "https://github.com/m-radzikowski/aws-sdk-client-mock"
    fetched_at: "2026-12-28T19:36:11-03:00"
  "ffmpeg":
    version: "7:5.1.9-0+deb12u1"
    context7_id: null
    source: "https://github.com/FFmpeg/FFmpeg/tree/n5.1.9/doc"
    fetched_at: "2026-12-28T19:36:11-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-28T19:44:34-03:00"
---

# Library References — phase-03-videos

Excerpts from official documentation for the libraries decided in this phase.

**Exception to the context7 rule.** The root `CLAUDE.md` requires context7 for library lookups. It is not configured in this project, so on 2026-12-28 the user approved using official web documentation instead; `context7_id` is therefore `null`. If context7 is configured later, refresh these entries with it.

**How to read the labels.** _Docs_ comes from official documentation, _Source_ from the library's source code at the decided version, and _Tested_ from a scratch project outside the repository (Node 20.10, TypeScript 5.7, the compiler options of `nestjs-project/tsconfig.json`). Queue policies and the TypeORM transactional enqueue were also run against a throwaway PostgreSQL 17.12 container. Nothing was run against MinIO.

---

### pg-boss

**Version:** exactly `11.1.2` (CommonJS, Node >= 22). **Decided in:** TD-02; used by TD-06, TD-14, TD-15.
**Sources:** `docs/api/*.md`, `types.d.ts` and `src/` at tag `11.1.2`.

#### Setup and lifecycle

```typescript
import PgBoss from 'pg-boss';

const boss = new PgBoss({ host, port, user, password, database, schema: 'pgboss' });
boss.on('error', (error) => logger.error(error));
await boss.start();
await boss.stop({ graceful: true, timeout: 30_000 }); // on shutdown
```

- _Docs:_ `start()` creates or migrates the `pgboss` schema, protected by advisory locks. The database user needs the `CREATE` privilege.
- _Docs:_ always register an `error` listener; without one, Node exits when the event is emitted.
- _Docs:_ `max` (default 10) is the pool size of each instance. `supervise: false` and `schedule: false` turn off maintenance and cron on an instance.

#### Queues

```typescript
await boss.createQueue('video-processing-dlq');
await boss.createQueue('video-processing', {
  policy: 'exclusive',
  deadLetter: 'video-processing-dlq',
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
  expireInSeconds: 3600,
});
```

Queue names and numbers are illustrative; the plan sets them.

- _Source:_ `send()` throws `Queue <name> does not exist` if the queue was not created. The dead-letter queue must be created before the queue that references it.
- _Docs:_ defaults are `retryLimit` 2, `retryDelay` 0, `expireInSeconds` 15 minutes, `retentionSeconds` 14 days, `deleteAfterSeconds` 7 days. _Source:_ `expireInSeconds` must be under 24 hours.
- _Docs:_ `policy` and `partition` cannot be changed after creation.
- _Docs:_ after all retries fail, the job payload is copied to the `deadLetter` queue.

#### Deduplication: `singletonKey` needs a queue policy

- _Source:_ on a `standard` queue (the default), `singletonKey` alone does **not** prevent duplicates. The unique indexes apply only to the `short`, `singleton`, `stately` and `exclusive` policies, or when `singletonSeconds` is set.
- _Docs:_ `exclusive` allows one job queued or active, "extended with `singletonKey`", so one per key. This matches the intent of `singletonKey = video_id` in TD-15. A new job for the same key is accepted once the earlier one has completed or failed.
- _Docs:_ `stately` forces a job to `failed` if another job already occupies the `retry` state, so it does not suit a queue that relies on retries.
- _Tested:_ on a `standard` queue, two jobs with the same key were both accepted. On an `exclusive` queue, the duplicate was rejected while the first job was `created`, `active` or `retry`, other keys were accepted, and a new job was accepted after the first one failed for good. Of 10 concurrent sends with the same key, one was accepted.
- _Docs:_ a rejected duplicate makes `send()` resolve to `null`; it does not throw.

#### Transactional enqueue with TypeORM (TD-06)

_Docs:_ `send()` accepts a `db` option implementing `executeSql(text, values): Promise<{ rows: any[] }>`.

```typescript
import type { EntityManager } from 'typeorm';

export function typeOrmDb(manager: EntityManager): PgBoss.Db {
  return {
    async executeSql(text: string, values: any[]) {
      const runner = manager.queryRunner;
      if (!runner) throw new Error('executeSql needs a transactional EntityManager');
      const result = await runner.query(text, values, true);
      return { rows: result.records ?? [] };
    },
  };
}

await dataSource.transaction(async (manager) => {
  // update the video row through `manager`, then:
  await boss.send('video-processing', { videoId }, { singletonKey: videoId, db: typeOrmDb(manager) });
});
```

- _Source (TypeORM 0.3.28):_ the third argument `true` returns a structured result whose `records` are the rows. Without it, `UPDATE` and `DELETE` return `[rows, count]`, which breaks the `{ rows }` contract.
- _Source:_ only the insert uses the supplied `db`. The queue lookup runs on pg-boss's own connection, so create queues before opening the transaction.
- _Tested:_ this code compiles. On PostgreSQL 17.12 with TypeORM 0.3.28, a rollback undid both the row update and the job, and a commit persisted both. The TD-02 spike still has to repeat this inside `nestjs-project` (Node 25, the project's Jest setup).

#### Workers

```typescript
await boss.work<{ videoId: string }>(
  'video-processing',
  { batchSize: 1, pollingIntervalSeconds: 2 },
  async ([job]) => { await processor.process(job.data.videoId); },
);
```

- _Docs:_ the handler receives an **array** of jobs. Returning completes the job; throwing fails it and makes it eligible for retry. For a permanent error, record the failure and return normally.
- _Source:_ if the handler outlives `expireInSeconds`, pg-boss fails the job but does **not** stop the handler. The worker must kill its own FFmpeg process before that limit, or a retry can run alongside the first attempt.
- _Docs:_ there is no heartbeat option in 11.1.2. The monitor (`monitorIntervalSeconds`, default 60) handles expired jobs left by a crashed worker.

#### Scheduled jobs (TD-14 sweeper)

```typescript
await boss.schedule('video-sweeper', '*/15 * * * *', {}, { tz: 'UTC' });
```

- _Tested:_ pass `{}` as data; the official example uses `null`, which the type definitions reject.
- _Docs:_ use five-field cron expressions; schedules are checked every 30 seconds, and only one job is sent even with several instances running. The target queue needs a `work()` handler.

#### Type definitions

- _Tested:_ `tsc --noEmit` passes with the project's `skipLibCheck: true`. With `skipLibCheck: false` it fails with TS2314, because `types.d.ts` lines 305-306 (`updateQueue`) pass too many arguments to `Omit`. Keep `skipLibCheck` on.

---

### @aws-sdk/client-s3

**Version:** `^3.1185.0`, same version across all `@aws-sdk/*` packages. **Decided in:** TD-04; used by TD-03, TD-05, TD-06.
**Sources:** AWS SDK v3 at `v3.1185.0`; [multipart limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html); [CompleteMultipartUpload](https://docs.aws.amazon.com/AmazonS3/latest/API/API_CompleteMultipartUpload.html); [CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html); [data integrity settings](https://docs.aws.amazon.com/sdkref/latest/guide/feature-dataintegrity.html).

AWS documentation describes Amazon S3. MinIO's behaviour must be confirmed by the integration tests (TD-17).

#### Clients (TD-05)

```typescript
import { S3Client } from '@aws-sdk/client-s3';

const common = {
  region,
  forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
} as const;

const internalClient = new S3Client({ ...common, endpoint: 'http://minio:9000' });
const signerClient = new S3Client({ ...common, endpoint: 'http://localhost:9000' });
```

- **Checksums in presigned uploads.** _Docs:_ both settings default to `WHEN_SUPPORTED`. _Tested:_ with that default, a presigned `UploadPart` URL contains `x-amz-checksum-crc32=AAAAAA==`, the checksum of an empty body, which will not match the bytes the browser sends. With `WHEN_REQUIRED` the parameter is absent. Use `WHEN_REQUIRED` at least on the signer client.

#### Multipart upload (TD-03, TD-06)

```typescript
const { UploadId } = await internalClient.send(
  new CreateMultipartUploadCommand({ Bucket, Key, ContentType }),
);

await internalClient.send(new CompleteMultipartUploadCommand({
  Bucket, Key, UploadId,
  MultipartUpload: { Parts: [{ PartNumber: 1, ETag: '"..."' }] },
}));

await internalClient.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId }));
const { ContentLength } = await internalClient.send(new HeadObjectCommand({ Bucket, Key }));
```

- _Docs:_ up to 10,000 parts, numbered 1 to 10,000; parts are 5 MiB to 5 GiB, with no minimum for the last one. At 32 MiB per part, 10 GiB is 320 parts.
- _Docs:_ `Parts` must be in ascending order. Errors include `InvalidPart`, `InvalidPartOrder`, `EntityTooSmall` and `NoSuchUpload`.
- _Docs:_ `CompleteMultipartUpload` can return an error inside a `200 OK` response, so confirm the result with `HeadObject`.

#### Bucket CORS (TD-05)

```typescript
await internalClient.send(new PutBucketCorsCommand({
  Bucket,
  CORSConfiguration: {
    CORSRules: [{
      AllowedOrigins: ['http://localhost:3001'],
      AllowedMethods: ['PUT', 'GET', 'HEAD'],
      AllowedHeaders: ['*'],
      ExposeHeaders: ['ETag'],
    }],
  },
}));
```

- _Docs:_ `ExposeHeaders` lists the response headers browser code may read. The client needs `ETag` from each part to complete the upload.
- **Unverified:** whether the MinIO build chosen in TD-01 supports `PutBucketCors`. Check it in the TD-01 validation step.

---

### @aws-sdk/s3-request-presigner

**Version:** `^3.1185.0`. **Decided in:** TD-04; used by TD-03, TD-09, TD-12, TD-13.
**Sources:** package README at `v3.1185.0`; [GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html).

```typescript
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const partUrl = await getSignedUrl(
  signerClient,
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }),
  { expiresIn: 3600 },
);

const downloadUrl = await getSignedUrl(
  signerClient,
  new GetObjectCommand({
    Bucket, Key,
    ResponseContentDisposition: `attachment; filename*=UTF-8''${encodedName}`,
  }),
  { expiresIn: 900 },
);
```

- _Docs:_ `expiresIn` is in seconds and defaults to 900.
- _Tested:_ signing makes no network call, and `host` is a signed header. The URL is valid only for the signing endpoint, so use `signerClient` for browser URLs and `internalClient` for the URL the worker reads (TD-09).
- _Docs:_ `response-content-disposition` overrides the `Content-Disposition` header of that response. The filename must be sanitized and percent-encoded first.
- _Docs:_ `GetObject` honours the `Range` header, with one range per request. The player sends it itself; it does not need to be signed.
- `UploadPart` does not enforce a total size: check it with `HeadObject` after completion (TD-16 policy 2).

---

### @aws-sdk/lib-storage

**Version:** `^3.1185.0`, optional, worker only. **Decided in:** TD-04.
**Source:** package README at `v3.1185.0`.

```typescript
import { Upload } from '@aws-sdk/lib-storage';

const upload = new Upload({
  client: internalClient,
  params: { Bucket, Key, Body: stream, ContentType: 'image/jpeg' },
  queueSize: 4,
  partSize: 5 * 1024 * 1024,
  leavePartsOnError: false,
});
await upload.done();
```

- _Docs:_ meant for streams of unknown size; the values shown are the defaults.
- A thumbnail held in a buffer needs only `PutObjectCommand` from `@aws-sdk/client-s3`. Install this package only if the worker uploads a stream.

---

### aws-sdk-client-mock

**Version:** `^4.1.0`, optional dev dependency. **Decided in:** TD-17 (unit tests).
**Source:** project README.

```typescript
import { mockClient } from 'aws-sdk-client-mock';

const s3Mock = mockClient(S3Client);
beforeEach(() => { s3Mock.reset(); });

s3Mock.on(HeadObjectCommand).resolves({ ContentLength: 1024 });
s3Mock.on(CompleteMultipartUploadCommand).rejects(new Error('NoSuchUpload'));
expect(s3Mock.commandCalls(HeadObjectCommand)).toHaveLength(1);
```

- _Docs:_ version 3.x or later supports `@aws-sdk/*` 3.363.0 and above. Without a configured behaviour, `send()` returns `undefined`.
- _Docs:_ call `reset()` between tests. A mismatch between `@smithy/types` versions causes type errors; keep every `@aws-sdk/*` package on the same version.
- _Tested:_ compiles with `@aws-sdk/client-s3` 3.1185.0.
- It mocks `client.send()`. `getSignedUrl` signs locally, so unit tests can call it for real and assert the URL host.

---

### ffmpeg

**Version:** Debian 12 package `7:5.1.9-0+deb12u1`, which includes `ffprobe`. **Decided in:** TD-08; used by TD-09, TD-10.
**Sources:** manuals at tag `n5.1.9`; [Debian package page](https://packages.debian.org/bookworm/ffmpeg).

The ffmpeg.org manual covers a newer version. Some options there do not exist in 5.1.9: use `-print_format`, not `-output_format`, and do not use `reconnect_max_retries`.

#### Probe metadata

```typescript
const probeArgs = [
  '-v', 'error',
  '-protocol_whitelist', 'http,https,tcp,tls',
  '-print_format', 'json',
  '-show_format', '-show_streams',
  inputUrl,
];
```

- `-show_format` describes the container and `-show_streams` each stream. Treat every field as optional and parse numbers from strings: `duration` is a string and can be missing.
- A file is a usable video only if `streams` has an entry with `codec_type === 'video'`.

#### Extract one frame

```typescript
const thumbArgs = [
  '-nostdin', '-y', '-v', 'error',
  '-protocol_whitelist', 'http,https,tcp,tls',
  '-ss', String(seconds),
  '-i', inputUrl,
  '-frames:v', '1',
  outputPath,
];
```

- _Docs:_ `-ss` **before** `-i` seeks in the input, which avoids reading the whole file; after `-i` it decodes everything up to that point.
- _Docs:_ `-frames:v` replaces the obsolete `-vframes`. `-nostdin` disables interactive input. `-y` overwrites the output, which suits idempotent reruns.
- The `thumbnail` filter picks a representative frame from a batch (default 100 frames); a larger batch uses more memory.
- If `seconds` is beyond the end of the video, no frame is produced. Choose the position from the probed duration and check that the output file exists.

#### Network input (TD-09)

- _Docs:_ `rw_timeout` limits network reads and writes, in **microseconds**. _Source:_ `reconnect`, `reconnect_on_network_error`, `reconnect_on_http_error` and `reconnect_delay_max` exist in 5.1.9. These are input options, so place them before `-i`.
- _Docs:_ all protocols are allowed by default. An uploaded file is untrusted and may be a playlist that points to other addresses. `-protocol_whitelist` blocks `file:` access, but still permits other HTTP hosts; `-format_whitelist` limits the accepted demuxers and closes that gap.

#### Spawning

```typescript
import { spawn } from 'node:child_process';

const child = spawn('ffprobe', probeArgs, {
  stdio: ['ignore', 'pipe', 'pipe'],
  signal: AbortSignal.timeout(timeoutMs),
  killSignal: 'SIGKILL',
});
```

- Pass arguments as an array and leave `shell` off. An abort emits an `error` event with an `AbortError`; also handle a non-zero exit code, and keep only the end of stderr.
- Presigned URLs carry a signature: never log the full argument list.
- Keep `timeoutMs` below the queue's `expireInSeconds` (see pg-boss, Workers).
