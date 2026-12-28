---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-28T19:44:34-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-msw-foundation.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-12-06T22:50:48-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-06T20:46:27-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-28T19:30:26-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-06T20:46:27-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-06T20:46:26-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Upload e Processamento de Vídeos
**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Depends on:** Fase 01, Fase 02
**Out of scope:** _Not specified in `docs/project-plan.md`._ By explicit scoping of this delivery (decisions doc `scope_description`), frontend UI work is out of scope: this slice is backend, infrastructure and processing only.
**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.
**Affected subprojects:** _Not named in the Phase 03 block of `docs/project-plan.md`._ The decisions doc identifies `nestjs-project/` as the primary subproject (API, storage integration, queue, worker entrypoint, compose changes); `next-frontend/` is not touched by this slice (cross-layer TDs 03/11/12/13 are decided here once and consumed by a later frontend document).
**Deferred subprojects:** _None._
**Sequencing notes:** _None._ Only ordering: "Depende de: Fase 01, Fase 02".

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta (depends on Fase 01).
- **Phase 04:** Gerenciamento de Vídeos e Canal (depends on Fase 02, Fase 03).

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Repo-wide | MinIO Distribution and Image Sourcing | decided | A | — |
|     └─ Last revision: 2026-12-06 — AIStor validations tracked as first implementation step | | | | | | |
| phase-03-videos/TD-02 | phase | Backend | Messaging / Queue Technology | decided | A (pg-boss 11.1.2) | pg-boss@11.1.2 |
|     └─ Last revision: 2026-12-06 — tsc/TypeORM adapter spike is first implementation step | | | | | | |
| phase-03-videos/TD-03 | phase | Cross-layer | Upload Protocol, Part Sizing and Limits | decided | A | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
| phase-03-videos/TD-04 | phase | Backend | S3 Client Library | decided | A | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner, @aws-sdk/lib-storage (worker, optional) |
| phase-03-videos/TD-05 | phase | Repo-wide | Docker Endpoint Topology, Bucket Provisioning and Storage Config Contract | decided | A | — |
| phase-03-videos/TD-06 | phase | Backend | Upload Completion Signalling and Job Publication (API ↔ Storage ↔ Queue ↔ Worker) | decided | C | pg-boss (TD-02) |
| phase-03-videos/TD-07 | phase | Backend | Worker Packaging and Code Placement | decided | A | — |
|     └─ Last revision: 2026-12-28 — Shared development image includes FFmpeg | | | | | | |
| phase-03-videos/TD-08 | phase | Backend | FFmpeg / ffprobe Invocation and Binary Provisioning | decided | A | ffmpeg (system package, Debian 12) |
|     └─ Last revision: 2026-12-28 — FFmpeg also in the shared development image | | | | | | |
| phase-03-videos/TD-09 | phase | Backend | Media Input/Output Access and Worker Resource Limits | decided | A | — |
|     └─ Last revision: 2026-12-28 — Job timeout shorter than expireInSeconds | | | | | | |
| phase-03-videos/TD-10 | phase | Backend | Processing Scope — Metadata, Thumbnail and Playback Readiness | decided | A | — |
| phase-03-videos/TD-11 | phase | Cross-layer | Unique Public Video Identifier (URL) | decided | A | — |
| phase-03-videos/TD-12 | phase | Cross-layer | Streaming Delivery with HTTP Range | decided | A | @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-28 — Non-owner playback requires published and ready | | | | | | |
| phase-03-videos/TD-13 | phase | Cross-layer | Video Download Delivery | decided | A | @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-28 — Non-owner download requires published and ready | | | | | | |
| phase-03-videos/TD-14 | phase | Backend | Video Lifecycle Model, Failure States and Abandoned Uploads | decided | B | pg-boss (TD-02) |
| phase-03-videos/TD-15 | phase | Backend | Retry, Idempotency and Job Recovery | decided | A | pg-boss (TD-02) |
|     └─ Last revision: 2026-12-28 — Processing queue uses the `exclusive` policy | | | | | | |
| phase-03-videos/TD-16 | phase | Backend | Object Access Control, Credential Model and Upload-Side Validation | decided | A (B as follow-up) | — |
|     └─ Last revision: 2026-12-28 — Policy 1 access rule: drafts are owner-only | | | | | | |
| phase-03-videos/TD-17 | phase | Backend | Test Strategy for Storage, Queue and Worker | decided | A | aws-sdk-client-mock (dev, optional) |
|     └─ Last revision: 2026-12-28 — All suites run in the API container | | | | | | |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)
- openapi-docs-nestjs, next-frontend-openapi-typing, next-frontend-msw-foundation, next-frontend-config-base — correlator-confirmed (inherited only; see `## Inherited Decisions Detail`)

_Note on Libraries:_ the decisions doc carries a `**Candidate libraries:**` field per TD (not a `**Libraries:**` field); the values above are the ones for the **decided** option, taken from that field and from the doc's _New Dependencies_ table.

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-01, TD-04, TD-05, TD-16, TD-17 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-02, TD-06, TD-07, TD-15, TD-17 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-03, TD-04, TD-05, TD-16 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-14 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-06, TD-08, TD-09, TD-10, TD-17 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-08, TD-09, TD-10, TD-17 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-11 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-04, TD-05, TD-10, TD-12, TD-16 |
| Download do vídeo pelo usuário | phase-03-videos/TD-04, TD-13, TD-16 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** Option A, **provisional** — it is the only maintained MinIO distribution; validate (1) `docker pull`, (2) which license agreement applies, (3) that a reviewer can obtain the license, before the plan is built. If (3) fails, fall back to B pinned by digest. I cannot make this choice safely without your confirmation.
**Note:** Decision (user-recorded) — A (AIStor Free, `quay.io/minio/aistor/minio`). _User answer, 2026-12-06: AIStor Free accepted._ Still to be confirmed during `plan-build`/spike, as recorded in the Recommendation: `docker pull` works, which license agreement applies, and that a reviewer can obtain the license file. If that fails, fall back to B pinned by digest (re-open this TD).
**Libraries:** —

**Revisions:**
- 2026-12-06 — The three validations (`docker pull` of `quay.io/minio/aistor/minio`, which license agreement applies, reviewer access to the license file) are the first implementation step; if any fails, this TD reverts to Option B (community image pinned by digest). Rationale: AIStor Free accepted; validations tracked as a plan prerequisite instead of an open question.

---

### phase-03-videos/TD-02

**Recommendation:** pg-boss on the existing PostgreSQL 17, pinned to exactly `pg-boss@11.1.2` (CommonJS), with no change to the Jest configuration. Queue state lives in pg-boss's own `pgboss` schema, which pg-boss creates and upgrades itself, outside the TypeORM migrations. The API is the producer and the worker (TD-07) the consumer. The job is enqueued in the same DB transaction that marks the video `uploaded`, through a small custom TypeORM adapter for pg-boss's `db` option (`executeSql`) (TD-06). No Redis or RabbitMQ: at one job per uploaded video the load does not justify a new stateful service, the worker already needs PostgreSQL, and transactional enqueue removes the database/queue dual-write problem. 11.1.2 has no heartbeat, so crash recovery relies on `expireInSeconds` and the sweeper (TD-15). Before any domain code, a spike verifies `tsc --noEmit` and the TypeORM adapter.
**Note:** Decision (user-recorded) — A (pg-boss on the existing PostgreSQL), **11.x CJS line, pinned to `11.1.2`** — _not_ the ESM-only 12.x line. _User answer, 2026-12-06: do not change the Jest configuration; use pg-boss 11.x (CJS)._ Consequences verified on 2026-12-06 by reading the `pg-boss@11.1.2` package: CommonJS (`"main": "./src/index.js"`), `engines.node >= 22`; supports `retryLimit`/`retryBackoff`/`retryDelayMax`, `deadLetter`, `singletonKey`, `expireInSeconds`, and a custom `db` adapter (`Db.executeSql`, `types.d.ts`) so transactional enqueue (TD-06) is still possible; **has no heartbeat** (no `heartbeat` in source or README) — crash recovery therefore relies on `expireInSeconds` (see TD-15 note). 11.1.2 is the last 11.x release (2025-11-04); no 11.x security/bug-fix line should be assumed. The Jest/ESM changes (EF-6) are **not** applied; no change to `package.json` jest config or `test/jest-e2e.json`.
**Libraries:** pg-boss@11.1.2

**Revisions:**
- 2026-12-06 — `tsc --noEmit` against `pg-boss@11.1.2` and the custom TypeORM `db` adapter (`Db.executeSql`) for the transactional enqueue of TD-06 are verified in a spike at the start of implementation, before any domain code. Rationale: not verifiable at planning time; tracked as the first implementation step.

---

### phase-03-videos/TD-03

**Recommendation:** S3 multipart upload driven by the API, with parts uploaded by the client through presigned `UploadPart` URLs (no tus/`tusd` container). It is the only option that satisfies REQ-3 with no new component and keeps authorization in one place (the API's existing guard). Flow: initiate (creates the draft video and calls `CreateMultipartUpload`) → batch-presign part URLs → list uploaded parts (resume) → complete (parts + ETags) or abort. Proposed limits, all configurable via env: maximum object size 10 GiB (10,737,418,240 bytes); part size 32 MiB; presigned part-URL TTL 1 h; up to about 50 part URLs per call; the upload `Content-Type` is never trusted. The tus alternative is not chosen because it adds a container and a second auth surface.
**Note:** Decision (user-recorded) — A (S3 multipart + presigned part URLs). _User answer, 2026-12-06: "10GB" is a cap of ≤ 10 GiB._
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

### phase-03-videos/TD-04

**Recommendation:** official S3 semantics keep the app independent of whichever MinIO build TD-01 ends up using. Wrap it in one `StorageService` inside a `storage` module so the SDK is imported in a single place (single responsibility).
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner, @aws-sdk/lib-storage (worker, optional)

### phase-03-videos/TD-05

**Recommendation:** Two S3 endpoints, because a presigned URL is only valid for the host it was signed for. An internal client uses the Compose service name (`http://minio:9000`) for all server-side calls from the API and the worker; a separate signer client uses the browser-reachable endpoint (`http://localhost:9000` in dev) only to generate presigned URLs. Proposed environment keys, which must match across the Joi schema, `compose.yaml` and `.env.example`: `S3_ENDPOINT` (internal), `S3_PUBLIC_ENDPOINT` (signer), `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` (`true` for MinIO). The application creates the bucket and its CORS rules idempotently through the S3 API (`CreateBucket`, `PutBucketCors`), with no `mc` init container; CORS allows the frontend origin (`http://localhost:3001` in dev) and exposes `ETag`, which the client needs to complete a multipart upload. A single shared hostname and a reverse proxy are not used. This is the smallest footprint that gives the browser valid URLs while server traffic stays on the Compose network.
**Note:** Decision (user-recorded) — A (internal + public signer endpoints; app-side bucket/CORS bootstrap)
**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** Client-confirmed completion with transactional enqueue, plus a sweeper. The client calls `complete` with the part ETags; the API runs `CompleteMultipartUpload` and `HeadObject` (size and existence) and then, in one DB transaction, sets the video `processing_status` to `uploaded` and enqueues the processing job through the same connection (pg-boss custom `db` adapter, TD-02). A periodic sweeper (TD-14) closes the gaps where the client never calls `complete` or a transaction is lost. Storage-event notifications (MinIO bucket notifications) are not used. `complete` must be idempotent (TD-15).
**Note:** Decision (user-recorded) — C (client-confirmed completion with transactional enqueue, plus a sweeper)
**Libraries:** pg-boss (TD-02)

### phase-03-videos/TD-07

**Recommendation:** The worker is a second entrypoint inside `nestjs-project`: a Nest standalone application context with no HTTP server (for example `src/worker/main.ts` calling `NestFactory.createApplicationContext(WorkerModule)`). It runs as its own process in its own Compose service (`video-worker`), separate from the API. In development, both services use the same image, which includes FFmpeg (TD-08), so the existing test command keeps working in the API container; in production, the worker has its own image or Dockerfile target, the only one that installs FFmpeg. It shares `package.json`, entities, `registerAs` configs and the Joi schema with the API; API modules never import worker modules, and migrations stay owned by the API. This is the lowest-cost layout that still satisfies "independent worker". A separate `video-worker/` subproject is reconsidered only if dependency weight or release cadence diverge; converting to Nest monorepo mode is not used.
**Note:** Decision (user-recorded) — A (second Nest entrypoint in `nestjs-project`, separate container/image)
**Libraries:** —

**Revisions:**
- 2026-12-28 — Development uses one image, including FFmpeg, for the API and worker services; "only the worker image installs FFmpeg" applies to production images. Rationale: AMB-5, user answer; the test suites run in the API container and need FFmpeg.

### phase-03-videos/TD-08

**Recommendation:** Call `ffprobe` and `ffmpeg` with Node's `child_process.spawn`, passing an argument array and never a shell, behind a thin typed wrapper that owns output parsing, error mapping and timeouts (`AbortSignal`). `ffprobe` is called with `-v error -print_format json -show_format -show_streams`; `ffmpeg` with `-nostdin`. Both binaries come from the Debian 12 `ffmpeg` apt package (5.1.9), installed with `--no-install-recommends` in the development image shared by the API and worker services, and in production in the worker image only. The API never calls FFmpeg at runtime; it is in the shared development image so that the test suites can run there (TD-17). Arguments contain only server-generated paths and URLs, never user-controlled values. Wrapper libraries (`fluent-ffmpeg`, `ffmpeg-static`, `ffprobe-static`) and pinned static builds are not used: the first are deprecated, stale or GPL, and the second adds checksum handling and manual security updates.
**Libraries:** ffmpeg (system package, Debian 12)

**Revisions:**
- 2026-12-28 — FFmpeg is also installed in the shared development image; "worker image only" applies to production. Rationale: AMB-5, user answer.

### phase-03-videos/TD-09

**Recommendation:** Read the media straight from a short-lived presigned GET URL (FFmpeg/ffprobe HTTP input with byte-range seeks), with no local copy of the file. Worker limits: per-worker concurrency 1 by default; a hard per-job timeout shorter than the queue `expireInSeconds`, because pg-boss does not stop a handler when the job expires and a retry could otherwise overlap with the first attempt; `-nostdin`; kill on timeout; `cpus` and `mem_limit` on the worker container. The URL TTL must outlive the job. A worker-local download (or a hybrid) is only needed if a later phase adds a step that rewrites the whole file.
**Libraries:** —

**Revisions:**
- 2026-12-28 — The per-job timeout is shorter than `expireInSeconds`, not equal to it. Rationale: pg-boss 11.1.2 fails an expired job without stopping its handler, so equal limits could let a retry overlap with the first attempt.

### phase-03-videos/TD-10

**Recommendation:** Probe + validate + thumbnail only; the original object is served as uploaded (no transcode, no remux). Extract duration, width, height, container, video codec, audio codec, bit rate and verified size; reject files with no video stream or an unsupported container (an explicit container/codec allowlist, to be fixed in `plan-build`); produce one JPEG thumbnail at a clamped timestamp (about 10% of the duration, bounded to 1–10 s), at most 1280×720, at key `videos/{id}/thumbnails/default.jpg`. If real playback tests show unacceptable start latency, the follow-up is a lossless faststart remux for MP4/MOV; transcoding to renditions needs a conscious plan change, not a quiet scope increase.
**Note:** Decision (user-recorded) — A (probe + thumbnail; serve the original file). _User answer, 2026-12-06: serving the original without transcoding is acceptable._
**Libraries:** —

### phase-03-videos/TD-11

**Recommendation:** Expose the existing UUID v4 primary key as the public video identifier. The requirement is uniqueness, and UUID v4 needs no extra column or generator (122 bits of randomness, unguessable, which fits the Phase 04 'unlisted' model). A separate short `public_id` and title-derived slugs are not used in this phase; adding short URLs later would need a migration and dual-URL support.
**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** The API authorizes, then returns a short-lived presigned GET URL, and the player makes Range requests directly against MinIO (no video bytes through the API). Endpoint: `GET /videos/:id/playback` → `{ url, expires_at }`, public with optional authentication. URL TTL 1 h by default (configurable); the client refreshes the URL when it expires. The issuing endpoint must be exempt from, or tuned against, the global 10 req/60 s limit. API proxying and public-read objects are not used. Consumers of this contract (the frontend) must implement URL refresh; no frontend slice exists yet.
**Note:** Decision (user-recorded) — A (API-issued presigned GET for streaming with Range). Anonymous playback of allowed videos remains an explicit optional-auth path (TD-16 policy 6).
**Libraries:** @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-28 — "Allowed videos" for anonymous or non-owner playback means published (`published_at` set) and `ready`; drafts are playable by the owner only. Rationale: AMB-3, user answer; full rule in TD-16 policy 1.

### phase-03-videos/TD-13

**Recommendation:** Presigned GET with a `response-content-disposition=attachment; filename*=…` override, so the bytes go straight from storage and streaming URLs stay `inline`. Download URL TTL 15 min (configurable). The original filename is stored at upload initiation and sanitized (never trusted from the client header). API proxying and object-level `Content-Disposition` metadata are not used.
**Note:** Decision (user-recorded) — A (presigned GET with attachment override). _User answer, 2026-12-06: download is allowed to the video owner and to any logged-in user — anonymous users cannot download._ Per TD-16 policy 1, non-owners only for allowed states (`ready`, and Phase 04 visibility once it exists).
**Libraries:** @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-28 — Download by logged-in non-owners requires the video to be published (`published_at` set) and `ready`; drafts are downloadable by the owner only. Rationale: AMB-3, user answer; full rule in TD-16 policy 1.

### phase-03-videos/TD-14

**Recommendation:** Orthogonal columns on `videos`: `processing_status` (Phase 03) and a minimal publication marker defaulting to draft (Phase 04 extends it with visibility). Proposed `processing_status` values: `pending_upload → uploading → uploaded → processing → ready | failed`, plus `abandoned`; publication: `published_at NULL` means draft. Proposed columns: S3 `upload_id`, storage keys, failure code/message, extracted metadata (TD-10), `channel_id` (owner via `Channel`), original filename (TD-13). A sweeper (scheduled queue job) aborts multipart uploads and marks `abandoned` for `pending_upload`/`uploading` videos older than 24 h, and re-checks videos stuck in `uploaded`/`processing`; failed videos keep the original object until the owner deletes or retries; deletion order is storage first, then the row, with retry. State and column names are proposals, to be fixed in `plan-build`.
**Note:** Decision (user-recorded) — B (orthogonal processing and publication states; state names remain proposals for `plan-build`)
**Libraries:** pg-boss (TD-02)

### phase-03-videos/TD-15

**Recommendation:** Queue-native policies plus a DB-guarded idempotent handler. Proposed queue config: `retryLimit` 3–5, exponential `retryBackoff`, `expireInSeconds` sized to the worst-case job time, a dead-letter queue; the processing queue is created with `policy: 'exclusive'` and each job is sent with `singletonKey = video_id`, so a video has at most one job waiting, active or in retry (on a `standard` queue `singletonKey` alone does not prevent duplicates, and the policy cannot be changed after the queue is created); a rejected duplicate makes `send()` return `null`, which is treated as "already queued", not as an error; deterministic output keys (`videos/{id}/thumbnails/default.jpg`) so reruns overwrite; the handler does `UPDATE … WHERE processing_status IN ('uploaded','processing')`. Permanent errors (for example ffprobe says the file is not a video) set `failed` and complete the job without retry; transient errors throw to trigger retry. pg-boss 11.1.2 has no heartbeat, so crash recovery depends on `expireInSeconds` plus the sweeper (TD-06/TD-14). Delivery is at-least-once; never assume once.
**Note:** Decision (user-recorded) — A (queue-native retries + idempotent handler). **Adjusted by TD-02 decision:** pg-boss 11.1.2 has no `heartbeatSeconds`; crash recovery uses `expireInSeconds` sized to the worst-case job time (≥ the 10 GiB processing time with margin) plus the sweeper from TD-06/TD-14. A crashed worker's job is therefore retried only after the expiration window.
**Libraries:** pg-boss (TD-02)

**Revisions:**
- 2026-12-28 — The processing queue uses `policy: 'exclusive'` together with `singletonKey = video_id`. Rationale: in pg-boss 11.1.2 `singletonKey` alone does not deduplicate on a `standard` queue; confirmed in the source and in a scratch test on an in-memory PostgreSQL (PGlite).

### phase-03-videos/TD-16

**Recommendation:** Credentials: least privilege per component if the bootstrap path is confirmed, otherwise one shared set of S3 credentials (the Decision records the final choice). Policies recommended in both cases: (1) authorization in the API — initiate/complete/abort/part-URL endpoints require the JWT user to own the video's channel; playback/download URLs are issued to the owner always, draft or not; to others only when the video is published (`published_at` set) and `ready`: then anyone, including anonymous users, may play it and any logged-in user may download it. Phase 03 implements and tests these rules but exposes no publish endpoint: tests set `published_at` directly in the database, and Phase 04 adds publishing and visibility; (2) validate after upload, never trust headers — after `complete`, `HeadObject` size ≤ 10 GiB and equal to the declared size (otherwise delete and mark `failed`), trust `ffprobe` over the client `Content-Type`, run the worker non-root; (3) unguessable keys `videos/{video_uuid}/original` and `…/thumbnails/…`, the client never chooses a key; (4) throttling — tune the `ThrottlerGuard` for the new endpoints (batch part URLs, playback issuance) with explicit `@Throttle`/`@SkipThrottle`, and limit concurrent pending uploads per user (proposal 5); (5) short presigned-URL TTLs (upload parts 1 h, playback 1 h, download 15 min); (6) optional authentication for playback through an explicit optional-auth path, not by loosening the global guard.
**Note:** Decision (user-recorded) — A (one shared set of S3 credentials; private bucket, API-mediated presigned URLs only) with policies 1–6; least privilege (B) is a documented follow-up. _User answer, 2026-12-06 (OQ-2): decide A now — the earlier "B conditional on the TD-01/TD-05 spike" is superseded by this Decision._
**Libraries:** —

**Revisions:**
- 2026-12-06 — Credential model decided as A (shared credentials), with least privilege (B) as a documented follow-up. Rationale: support for service accounts/IAM on AIStor Free is unverified, and the condition on a spike would block planning.
- 2026-12-28 — Policy 1 access rule fixed for Phase 03: while `published_at` is NULL (draft) only the owner gets playback/download URLs; once it is set and the video is `ready`, anyone, including anonymous users, may play it and any logged-in user may download it. The non-owner rules are implemented now and tested with rows whose `published_at` is set directly in the database; publishing itself stays in Phase 04. Rationale: AMB-3, user answer; keeps the TD-13 download decision without exposing drafts.

---

### phase-03-videos/TD-17

**Recommendation:** Unit tests mock storage, queue and the FFmpeg spawner (pure logic: state transitions, error classification, key building); integration tests use the real `minio`, real `db` and real ffmpeg from compose (multipart flow with the 5 MiB minimum part size, a presigned `Range` request returning 206, the ownership/state authorization matrix, a worker run on a small MP4 fed through a presigned URL); e2e covers the HTTP flow against real MinIO with the worker invoked directly. All suites run in the API container (`nestjs-api`) with the existing commands; FFmpeg is available there through the shared development image (TD-08). Integration/e2e stay `--runInBand`; extend the hard-coded table lists in `cleanAllTables` and `migrations.integration-spec.ts` and clear `pgboss` job tables; use a dedicated test bucket. `aws-sdk-client-mock` is optional for unit tests.
**Note:** Decision (user-recorded) — A (mocked unit tests, real MinIO/DB integration). **Adjusted by TD-02 decision:** the Jest transform change for pg-boss 12 does not apply; `pg-boss@11.1.2` runs under the current Jest config.
**Libraries:** aws-sdk-client-mock (dev, optional)

**Revisions:**
- 2026-12-28 — All suites, including those that use FFmpeg, run in the API container with the existing commands. Rationale: AMB-5, user answer; FFmpeg comes from the shared development image.

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

**Revisions:**
- 2026-12-06 — The `ThrottlerGuard` is registered as a global `APP_GUARD`, so the limit (10 req/60 s) applies to every endpoint, not only `AuthModule`; new endpoints tune it with `@Throttle`/`@SkipThrottle`. Rationale: the `AuthModule`-scoped wording does not match the behavior of `APP_GUARD` in the code; found while planning Phase 03.

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger

### openapi-docs-nestjs/TD-02

**Recommendation:** o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

### next-frontend-openapi-typing/TD-01

**Recommendation:** Three reinforcing reasons. (1) **Strict BFF makes the SDK surface valueless on the client.** Only Route Handlers ever call the upstream Nest; they already use `fetch` (Next 16's caching extensions sit on top of native `fetch`); a generated SDK adds a third client style to learn for zero functional gain. (2) **Types-first matches the rest of the FE foundation.** Env validation is Zod-derived types; component variants are `cva` types; both are TS-first with zero generated runtime. `paths` is the natural extension — one `.d.ts` file imported wherever the contract is touched. (3) **MSW typing is solved by the same `paths` symbol.** Hand-written handlers in `mocks/handlers.ts` type their resolver returns off `paths["/videos"]["get"]["responses"][200]`, giving the contract guarantee without orval/kubb's verbose generated handlers (which would be overridden per-test anyway). The marginal cost of adding `openapi-fetch` (~6KB, server-side only) is small enough that we recommend the **types + thin-client** pair, not types alone — `openapi-fetch` removes the `fetch(API_URL + path, { method, headers, body })` boilerplate in each Route Handler while staying within the BFF model. Options B/C/D may be revisited if (a) client-side data-fetching enters the stack with TanStack Query and per-endpoint hooks are wanted, or (b) the API grows beyond ~20 operations and per-call boilerplate becomes painful.
**Libraries:** openapi-typescript, openapi-fetch

### next-frontend-openapi-typing/TD-02

**Recommendation:** Three reasons. (1) **Preserves the compose-stack independence** that `next-frontend-config-base/TD-03` Context calls out as the current architecture — neither subproject's compose file references the other. (2) **Drift is eliminated structurally when paired with TD-03's CI freshness check** — the check runs the sync script and asserts no diff on either `openapi.json` or `types.gen.ts`, so a backend PR that forgets to re-sync fails CI with a clear message. (3) **The committed local file is a real artifact in PR review** — reviewers see the contract change in `next-frontend/openapi.json`'s diff at the same time as the backend change, doubling the visibility (an `openapi.json`-only diff in a feature PR is a red flag for accidental drift). Option A is acceptable as a pre-CI fallback; Option C is rejected because the cross-stack file dependency in `docker-compose.yaml` introduces coupling that the current architecture explicitly avoids, and the "no drift" gain over B is small once TD-03 lands.
**Libraries:** —

### next-frontend-openapi-typing/TD-03

**Recommendation:** It is the only option that makes contract drift _both_ visible (in PR diffs) _and_ impossible to merge accidentally (CI fail). The complexity premium over Option A is one CI step. Option B's "no committed artifacts" purity is poorly paid for in a monorepo where the cross-subproject build coupling becomes a real ergonomic cost, and it wastes the PR visibility that TD-02 Option B's committed `openapi.json` is specifically designed to deliver. Option A is acceptable as a temporary state until the CI pipeline lands; downgrading from C to A is reversible (just remove the CI step) but upgrading to C later requires explaining `types.gen.ts` history in a separate commit. Start at C. Apply the same script-and-check pattern to any future generated artifact (e.g., if `openapi-fetch` is wrapped, the wrapper file is hand-written; the only generated artifact remains `types.gen.ts`).
**Libraries:** —

### next-frontend-openapi-typing/TD-04

**Recommendation:** It is the only option that (i) handles pass-through and reshape with the same mechanism, (ii) gives a single grep target for "what shape does the BFF expose", and (iii) decouples Component imports from App Router file paths (Components import `from "@/lib/api/contracts"`, not `from "@/app/api/videos/route"`). Option B is theoretically minimal but fragile against Next's actual RSC/Client/Route-Handler typing; Option C scatters the contract surface and creates drift opportunities. The "long file" concern is bounded — for the scope of StreamTube, the BFF will likely have <30 contract aliases at peak; sectioning by feature header comments is sufficient. Make `lib/api/contracts.ts` the only file that imports `paths` from `types.gen.ts` (lintable later); every other consumer imports from `contracts.ts`.
**Libraries:** —

### next-frontend-openapi-typing/TD-05

**Recommendation:** Reasons: (1) **Determinism over auto-generation** — BFF integration tests assert on specific values; randomized fixtures are anti-helpful. (2) **Coherence with TD-01 recommendation** — `openapi-typescript`'s `paths` type is the single contract anchor; reusing it in MSW handlers means "spec ↔ handler ↔ assertion" is one type chain. (3) **Scale fit** — Phase 02 introduces few endpoints; the manual cost is negligible at this stage. If the API grows to dozens of endpoints and authoring overhead becomes real, this TD can be superseded with a Kubb-or-hey-api MSW plugin without touching TD-01's `paths` import sites (the generator just produces additional handler files; the existing manual handlers stay valid). Option B locks the project into a heavier TD-01 choice for marginal mock-authoring savings; Option C is Option A with an unnecessary detour.
**Libraries:** —

### next-frontend-msw-foundation/TD-01

**Recommendation:** Three reasons. (1) **MSW's own best-practice recommends it** — the project should not invent its own scheme when the official one is documented and matches the codebase's domain orientation. (2) **Domain ownership tracks the codebase**, not the project plan — `components/`, `app/api/`, and any future feature folders will be organized by domain (auth, videos, channels), so handler files mirror that vocabulary and remain stable as phases come and go. (3) **Append-only growth with minimal merge conflicts** — each phase touches a new file plus one line in the barrel, which is the smallest practical concurrent-PR footprint. Option A is acceptable through Phase 02 alone (~5–7 endpoints) but accumulates costs that B avoids from day one; bootstrapping directly into B costs one extra file and one barrel and pays off by Phase 03. Option C's phase coupling is rejected outright — domain-by-phase is a category error.
**Libraries:** —

### next-frontend-msw-foundation/TD-02

**Recommendation:** The browser worker is a future capability with no documented current consumer; wiring it now (Option B) is speculative investment, and wiring it incoherently (Option C) actively misleads developers into thinking interception works when it doesn't under strict BFF. Option A keeps the foundation minimal, aligns 1:1 with everything CLAUDE.md and the existing rules currently document, and is non-breaking to extend.
**Libraries:** —

### next-frontend-msw-foundation/TD-03

**Recommendation:** Reasons: (1) **Option B's determinism + readability is the right baseline** — every fixture in Phase 02 (5–7 endpoints, single-record-mostly) is naturally hand-written, and the diff-revealing override pattern is the highest-value benefit. (2) **Bulk-collection cases will arrive (Phase 07 home page grid, Phase 06 comment threads) and inline hand-written lists of 20+ items are genuinely tedious** — keeping faker available as a scoped tool is pragmatic. (3) **Per-fixture local seeding eliminates the global-cursor pitfall** that makes Option C structurally fragile — using `faker.seed(N)` immediately before a collection-builder run scopes the determinism to that fixture and isolates it from upstream changes to other factories.
**Libraries:** —

### next-frontend-msw-foundation/TD-04

**Recommendation:** The user's "import only what it needs" requirement is satisfied at the *authoring* layer by TD-01 (per-domain files; each phase adds one file). At the *runtime* layer, loading all handlers is the canonical MSW v2 model and imposes no cost on tests that don't fetch the extra URLs. `onUnhandledRequest: "error"` enforces that a phase's test cannot accidentally invoke a route outside its scope (the fetch fails loudly with "no handler matched"), which is the strongest version of "stays inside its phase" available. Option B's per-suite composition pays real boilerplate cost for an explicitness gain that TD-01 already provides at a different layer. Option C invents a Vitest-projects-shaped problem for a phase-shaped concern.
**Libraries:** —

### next-frontend-config-base/TD-01

**Recommendation:** Three converging reasons: (1) **Type-inference matches the FE's strict-TS culture** — `lib/env.ts` exports a typed `env` object with no `as` casts, satisfying the project's "Type Safety" working principle. (2) **Ecosystem gravity in Next.js / React 19** — Zod is the de-facto schema language for App Router (Server Actions inputs, form resolvers, future contract validation), so introducing it once at the env layer compounds value for forms in Phase 02+. (3) **Direct enablement of TD-02 Option A (`@t3-oss/env-nextjs`)** — t3-env's first-citizen validator. Backend parity with Joi is not load-bearing: env schemas are not shared FE↔BE (different runtimes, different key sets); two validators across two subprojects is a bounded cost.
**Libraries:** zod

### next-frontend-config-base/TD-02

**Recommendation:** The only option that combines (i) **type-level NEXT_PUBLIC_ prefix enforcement**, (ii) **runtime Proxy-based leak detection**, and (iii) **single-file, single-import-path consumer ergonomics**. Option B reaches roughly the same _structural_ outcome at higher implementation and maintenance cost, with a weaker guarantee (no prefix enforcement, no proxy). Option C is unsafe at any non-trivial team size. The marginal cost over B is one ~3KB dep — well-spent for the strongest boundary among the three.
**Libraries:** @t3-oss/env-nextjs

### next-frontend-config-base/TD-03

**Recommendation:** Aligned with the BFF testing strategy and architectural commitment already documented in `next-frontend/CLAUDE.md` (Route Handlers as the only NestJS caller; BFF tests stub `fetch` via MSW). Eliminates CORS, eliminates public exposure of the backend URL, and produces the smallest correct foundation. Option B's `NEXT_PUBLIC_API_URL` is a future-proofing concession with no current consumer — and adding a public key later is a non-breaking change, while removing one is breaking. Option C ties a foundational decision to infra work explicitly deferred elsewhere. The Docker networking gap (how server-in-container resolves the backend) is a separate orthogonal decision, surfaced below.
**Libraries:** —

**Revisions:**
- 2026-12-06 — Strict BFF scoping: only the NestJS API URL is server-only. Object storage is outside the BFF boundary; presigned URLs (public storage endpoint, bucket CORS) are the only browser-to-storage path (Phase 03 TD-03/TD-05/TD-12). Rationale: up to 10 GiB cannot flow through the API/BFF; 'eliminates CORS' applies to the API, not to storage.

## Inherited Conventions

_(from phases-reader — sourced from prior phases)_

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01, via phase 02)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01, via phase 02)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01, via phase 02)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01, via phase 02)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01, via phase 02)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01, via phase 02)_

## Inherited Deferred Capabilities

_(from phases-reader — informational-only; plan-validate does NOT fire issues based on unaddressed entries)_

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

_(from `testing-guide-nestjs-project` — Feature Implementation Checklist)_

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — no unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |

_Phase-specific testing notes live in `phase-03-videos/TD-17` (storage/queue/worker strategy)._

### next-frontend

_Not in scope for this slice (no frontend TD is authored here)._
