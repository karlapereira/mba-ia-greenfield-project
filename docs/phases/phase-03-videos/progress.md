# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 18/21 completed

**Pending verification — MinIO license.** The code of all 21 SIs is written, but `nestjs-project/minio.license` was not available, so no test ran against the real MinIO. Suites that use storage ran with `TEST_STORAGE=memory`, a test double with multipart, presigned URLs and `Range` over HTTP. It does not prove compatibility with S3. To finish SI-03.1, SI-03.6 and SI-03.20:

1. Save the license as `nestjs-project/minio.license` and run `docker compose up -d`.
2. Check the acceptance criteria of SI-03.1 (healthy container, console login, data kept after `down`/`up`).
3. Run `npm test -- --runInBand` and `npm run test:e2e` without `TEST_STORAGE`, with the worker stopped.

**Last full run (2026-12-28, `TEST_STORAGE=memory`):** unit + integration 352/359, where the 7 failures are the MinIO contract tests of SI-03.6; e2e 101/101; `tsc --noEmit` 0; `nest build` ok. ESLint reports only the 190 problems that existed before this phase.

**Test specs:** `/plan-test-specs` was not run. The e2e tests of the endpoints were written from the API Contracts and acceptance criteria of the plan.

### SI-03.1 — Validar o AIStor Free e adicionar o MinIO ao Compose
- **Status:** pending
- **Tests:** no tests
- **Observations:**
  - The image pulls, the Compose file is valid and the terms are those of the AIStor Free Agreement (single node, no expiration).
  - Without a license the server starts and is healthy, but denies every S3 operation. Obtaining the license requires a sign-up, which was not done; action 4 depends on it.
  - The fallback of TD-01 (community `minio/minio` image) is no longer published.

### SI-03.2 — Provar o enfileiramento transacional com pg-boss
- **Status:** completed
- **Tests:** 4/4 passing (typeorm-db.adapter.integration-spec.ts)
- **Observations:** none

### SI-03.3 — Configurar storage, fila e limites de vídeo
- **Status:** completed
- **Tests:** passing (env.validation.integration-spec.ts)
- **Observations:** none

### SI-03.4 — Preparar a imagem com FFmpeg e o serviço video-worker
- **Status:** completed
- **Tests:** no tests
- **Observations:**
  - The container was started with `--no-deps`, because MinIO was not running.

### SI-03.5 — Criar a entidade Video e sua migration
- **Status:** completed
- **Tests:** passing (video.entity.integration-spec.ts, migrations.integration-spec.ts)
- **Observations:**
  - `migrations.integration-spec.ts` already failed on a migrated database, because dropping the tables kept their enum types. The suite now drops them too.

### SI-03.6 — Criar o módulo de storage
- **Status:** pending
- **Tests:** 13/13 unit passing; 7 integration tests failing for lack of MinIO (storage.service, storage-bootstrap.service)
- **Observations:**
  - If storage is unavailable at startup, the application logs the error and starts, so that login and the other features keep working.

### SI-03.7 — Criar o módulo de fila
- **Status:** completed
- **Tests:** passing (queue.module.spec.ts, queue.service.integration-spec.ts, video-processing.queue.integration-spec.ts)
- **Observations:** none

### SI-03.8 — Endpoint POST /videos
- **Status:** completed
- **Tests:** passing with the storage double (video-uploads.service, filename.util, videos-api.module, videos.e2e-spec.ts)
- **Observations:** none

### SI-03.9 — Endpoint POST /videos/:id/upload/part-urls
- **Status:** completed
- **Tests:** passing with the storage double (video-uploads.service, videos.e2e-spec.ts)
- **Observations:**
  - The search by id and owner was created directly in `VideosService`, planned for SI-03.19, instead of in `VideoUploadsService`.

### SI-03.10 — Endpoint GET /videos/:id/upload/parts
- **Status:** completed
- **Tests:** passing with the storage double (video-uploads.service, videos.e2e-spec.ts)
- **Observations:** none

### SI-03.11 — Endpoint POST /videos/:id/upload/complete
- **Status:** completed
- **Tests:** passing with the storage double (video-uploads.service, videos.e2e-spec.ts)
- **Observations:**
  - With parts below 8 MiB, the completion request of a 10 GiB file exceeds the default 100 kB body limit of Express. The default of 32 MiB is far from it; the limit is noted in `.env.example`.

### SI-03.12 — Endpoint DELETE /videos/:id/upload
- **Status:** completed
- **Tests:** passing with the storage double (video-uploads.service, videos.e2e-spec.ts)
- **Observations:** none

### SI-03.13 — Criar o módulo de mídia com ffprobe e ffmpeg
- **Status:** completed
- **Tests:** passing with real FFmpeg and the storage double (process-runner, media-validation, ffmpeg.service)
- **Observations:**
  - Width and height take the rotation of the video into account, so a portrait phone video is saved as portrait. The plan did not mention it.
  - A file in which no frame can be decoded is rejected as `UNREADABLE_MEDIA`.

### SI-03.14 — Processar o vídeo de forma idempotente
- **Status:** completed
- **Tests:** passing with real FFmpeg and the storage double (video-processing.service)
- **Observations:** none

### SI-03.15 — Criar o entrypoint do worker
- **Status:** completed
- **Tests:** passing with the storage double (worker.module.spec.ts, video-jobs.consumer.integration-spec.ts)
- **Observations:** none

### SI-03.16 — Recuperar uploads abandonados e vídeos parados
- **Status:** completed
- **Tests:** passing with the storage double (video-sweeper.service)
- **Observations:** none

### SI-03.17 — Endpoint GET /videos/:id/playback
- **Status:** completed
- **Tests:** passing with the storage double (optional-jwt-auth.guard, video-delivery.service, videos.e2e-spec.ts)
- **Observations:** none

### SI-03.18 — Endpoint GET /videos/:id/download
- **Status:** completed
- **Tests:** passing with the storage double (video-delivery.service, videos.e2e-spec.ts)
- **Observations:** none

### SI-03.19 — Endpoint GET /videos/:id
- **Status:** completed
- **Tests:** passing (videos.service.integration-spec.ts, videos.e2e-spec.ts)
- **Observations:** none

### SI-03.20 — Verificar o fluxo completo do upload à reprodução
- **Status:** pending
- **Tests:** 2/2 passing with the storage double (videos-flow.e2e-spec.ts)
- **Observations:**
  - The purpose of this SI is to prove the flow with the real MinIO, so it stays pending until the license is available.

### SI-03.21 — Exportar o contrato OpenAPI e atualizar a documentação
- **Status:** completed
- **Tests:** 17/17 passing (openapi-export.integration-spec.ts)
- **Observations:**
  - The export runs with ts-node, without the Swagger plugin, so request DTOs appear without properties. This already happened with the auth DTOs and is a separate task, to be solved before the frontend stage.
  - `npm run test:e2e` now passes `--runInBand`, which `CLAUDE.md` already described: the new e2e suites share the database.
