---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-06
scope_description: "Backend, infrastructure and processing side of Phase 03 — video upload (up to 10GB) straight to S3-compatible storage (MinIO), background processing through a queue and an independent worker (FFmpeg/ffprobe), unique video URLs, Range streaming, download, lifecycle/failure handling and object security. UI work is out of scope of this document."
---

# Technical Decisions — Phase 03: Video Upload & Processing (Backend / Infra / Worker)

_Subprojects in scope:_

- `nestjs-project/` — primary subproject. Receives the `videos` domain, the S3 storage integration, queue producer, a second (worker) entrypoint, Docker/compose changes and every TD below.
- `next-frontend/` — **no TD is authored for the frontend in this document** (explicit scoping of this delivery: backend, infrastructure and processing only; no UI work). Four TDs are nevertheless marked `Scope: Cross-layer` (TD-03, TD-11, TD-12, TD-13) because their wire contract is shared; they are decided **once, here**, and describe the frontend impact as a constraint only. UI/BFF consumption (upload client, player, download button) is left to a complementary frontend research document (`scope_type: ad-hoc`, `related_phases: [3]`) that MUST NOT contradict these TDs.

> **How to read this document — three kinds of statements are kept apart:**
>
> - **[Requirement]** — imposed by the challenge or by the user's brief. Not up for debate here.
> - **[Project fact]** — verified in this repository (file/line cited).
> - **[External fact]** — verified against an external source on 2026-12-06 (URL cited in _Sources_). Items I could not verify are tagged **[Unverified]**.
> - **[Recommendation]** — my architectural opinion. A recommendation is never a requirement until the user records a `**Decision:**`.

---

## Constraints and facts used by every TD

### Requirements (not reopened)

| ID | Requirement | Origin |
|----|-------------|--------|
| REQ-1 | MinIO (S3-compatible API) is the object storage. Storage backend is **not** a decision here. | Challenge / user brief |
| REQ-2 | Stack: NestJS 11, TypeORM, PostgreSQL 17. | Existing stack |
| REQ-3 | Files up to 10GB must **not** pass through the API's upload process. | User brief |
| REQ-4 | No synchronous processing inside the HTTP request. | User brief |
| REQ-5 | The worker is independent of the API (own process/container). | User brief; `docs/diagrams/software-arch.mermaid` |
| REQ-6 | Phase 03 capabilities: the 9 bullets of `docs/project-plan.md` §Fase 03 (quoted in each TD's `Capability:`). | `docs/project-plan.md:67-84` |

### Project facts (verified in the repo)

- **PF-1** Runtime image `node:25.6.0-slim` (Debian 12 "bookworm") with no ffmpeg (`nestjs-project/Dockerfile.dev`). The service container idles on `tail -f /dev/null`; processes are started with `docker compose exec`.
- **PF-2** `compose.yaml` has only `nestjs-api`, `db` (postgres:17) and `mailpit`; **no volumes** are declared for `db`. Bind mount `.:/home/node/app`.
- **PF-3** Installed (from `package-lock.json`): TypeScript 5.9.3, Jest 30.3.0, ts-jest 29.4.6, Nest 11.1.16, TypeORM 0.3.28, pg 8.20.0, Joi 18.1.2, `@types/node` 22.19.15. The package is **CommonJS** (no `"type": "module"`), `module: nodenext`, `isolatedModules: true`.
- **PF-4** Config convention: `registerAs` namespaces + Joi schema (`src/config/*.config.ts`, `env.validation.ts`); `.env` must be shell-safe; Phase 01 TD-03 already anticipates `storage.config.ts`.
- **PF-5** Entities: `@Entity('snake_name')`, UUID PK, `created_at/updated_at`; FKs without `ON DELETE`; schema only through migrations (`synchronize: false`); `Channel` belongs 1:1 to `User` (`src/channels/entities/channel.entity.ts`).
- **PF-6** `JwtAuthGuard` and `ThrottlerGuard` are global `APP_GUARD`s registered in `AuthModule` (`auth.module.ts:34-35`); throttler = 10 req / 60 s; the guard accepts **only** `Authorization: Bearer …` and has no optional-auth mode (`jwt-auth.guard.ts`).
- **PF-7** Errors: `DomainException(errorCode, httpStatus, message)` + two global filters; validation: global `ValidationPipe({whitelist, forbidNonWhitelisted, transform})`.
- **PF-8** Tests: `*.spec.ts` (no I/O), `*.integration-spec.ts` (real DB), `*.e2e-spec.ts` (supertest). Integration helpers use the **same database as development** and hard-coded table lists (`src/test/create-test-data-source.ts`, `migrations.integration-spec.ts`); e2e specs re-declare `main.ts`' pipes/filters manually (`test/auth.e2e-spec.ts`).
- **PF-9** C4 diagram: Frontend → Storage "Streams"; API → Storage "Uploads"; API → Queue "Publishes job"; Queue → Worker; Worker → Storage "Reads/Saves"; Worker → DB "Updates". Queue technology is marked "TBD".
- **PF-10** `next-frontend/CLAUDE.md`: strict BFF — the browser never calls the NestJS API; "media streaming will eventually come from Object Storage — TBD".
- **PF-11** Phase 04 (depends on 03) owns categories, visibility (public/unlisted), draft → publish flow, thumbnail customization and title/description edits.
- **PF-12** `docs/project-plan.md` does **not** ask for transcoding; processing = duration/metadata extraction + thumbnail.
- **PF-13** The `context7` MCP mandated by the root `CLAUDE.md` is **not available in this session** (no such tool, and `.mcp.json` does not declare it). Library research was done against official docs, GitHub APIs and the npm registry instead — flagged here per the "flag discrepancies" rule.

### External facts that shape the decisions (details/URLs in _Sources_)

- **EF-1 (MinIO status).** `github.com/minio/minio` is **archived** (GitHub API `archived: true`, last push 2026-04-24); its README says "THIS REPOSITORY IS NO LONGER MAINTAINED" and points to **AIStor Free** / AIStor Enterprise. `minio/mc` is archived too (2025-11-20). `minio/minio-js` is not archived (last push 2026-10-12). Image `quay.io/minio/aistor/minio:latest` exists (manifest inspected). `quay.io/minio/minio:latest` and two sample `RELEASE.*` tags returned "no such manifest", and `minio/minio` on Docker Hub returned "denied" — **[Unverified]** whether any community image is still pullable.
- **EF-2 (S3 multipart).** 10,000 parts max; part size 5 MiB–5 GiB (last part exempt); object up to 48.8 TiB; completing requires the part number + ETag of every part; there is **no automatic expiry** of incomplete uploads on AWS S3 (lifecycle `AbortIncompleteMultipartUpload` recommended).
- **EF-3 (S3 GetObject).** One byte range per request; `response-content-disposition` / `response-content-type` overrides require a signed request (header or presigned URL).
- **EF-4 (MinIO behaviour, AIStor docs).** Stale multipart uploads are cleaned by the server (`api stale_uploads_expiry`, default 24h; sweep every 6h). Global CORS via `MINIO_API_CORS_ALLOW_ORIGIN`; per-bucket CORS rules supported, with `ExposeHeader ETag` in the doc example. **[Unverified]** that the archived community build behaves identically; `AbortIncompleteMultipartUpload` lifecycle was **not found** in MinIO docs.
- **EF-5 (pg-boss).** 12.41.0 (2026-12-04), **ESM-only** (`"type": "module"`), Node ≥ 22.12, PostgreSQL ≥ 13; retries with exponential backoff, dead-letter queues with redrive, `singletonKey` policies, `heartbeatSeconds` + `expireInSeconds`, job creation **inside an existing DB transaction** (`db` option; README lists adapters for Drizzle/Knex/Kysely/Prisma — **not TypeORM**). Line 11.x (CJS) lived 2025-09-26 → 2025-11-04 and was superseded; line 10.4.2 (CJS, Node ≥ 20) last released 2026-01-27.
- **EF-6 (empirical, run for this document — throwaway `node:25.6.0-slim` container, scratch project outside the repo, project-like config: ts-jest 29.4.6, Jest 30.3.0, `module: nodenext`):**
  - pg-boss 12 → plain Node `require()` **works**; under Jest with the default config it **fails** (`Cannot use import statement outside a module`); with `transformIgnorePatterns: []` + `allowJs: true` it **passes**.
  - pg-boss 11.1.2 (CJS) → passes with the default config.
  - `bullmq@6` + `@nestjs/bullmq@11.0.5` + Nest 11.1.16 → passes with the default config.
  - Not tested: `tsc --noEmit` of an ESM-only import from this CJS project.
- **EF-7 (BullMQ).** 6.7.13 (2026-12-06), CJS build; production guidance: Redis with AOF persistence and `maxmemory-policy noeviction`. BullMQ 6 also ships an **optional PostgreSQL backend** (docs: "the Redis backend remains the default and the most battle-tested"); `@nestjs/bullmq` 12.0.2 exposes `backendFactory` for it but is ESM (`"type": "module"`), while 11.0.5's config typings (the line compatible with Nest 11 and CJS) do not show that option.
- **EF-8 (tooling).** `fluent-ffmpeg` 2.1.3 is **deprecated on npm** ("Package no longer supported", last release 2024-05-19). `ffprobe-static` last release 2022. `execa` 10 and `nanoid` 6 are ESM-only (nanoid `engines` = `^22 || ^24 || >=26`, i.e. excludes Node 25). Debian 12's `ffmpeg` apt candidate is `7:5.1.9-0+deb12u1`.
- **EF-9 (FFmpeg docs).** The MP4 `moov` atom is normally written at the end of the file; `-movflags +faststart` moves it to the start. The HTTP protocol exposes `seekable`, `offset`, `reconnect`.

---

## TD-01: MinIO Distribution and Image Sourcing

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context (problem):** REQ-1 fixes MinIO, and this TD does **not** reopen it — the application only depends on the S3 API. What the research found (EF-1) is that the upstream community project is archived and its images are not reliably pullable, so *which MinIO build runs in `compose.yaml`* is a real, unavoidable choice (reproducibility for anyone cloning the repo, licensing, and security patches).

**Options:**

### Option A: AIStor Free (official, maintained) — `quay.io/minio/aistor/minio`
- Official successor named by the archived README; image verified to exist. Standalone single node is what Phase 03 needs.
- **Pros:** actively maintained, same S3 API; no dependence on unmaintained binaries.
- **Cons:** requires a license file (Free tier, no SLA); license terms differ between agreement versions found (an older one: non-commercial dev/test with a 10 TiB cap; the 2025-12-22 one: standalone, any purpose) — **[Unverified] which one applies**; a license file cannot be committed, so cloning the repo needs one extra setup step.

### Option B: Last community build, pinned by tag/digest (AGPLv3, unmaintained)
- Keep the open-source image pinned to a specific release (or build it from the archived repo's Dockerfile).
- **Pros:** no license file; behaviour known from the previous 2025 releases.
- **Cons:** no security fixes; **[Unverified] that any tag is still pullable** (my probes failed); building from source adds a Go build to the project.

### Option C: Third-party maintained MinIO fork/image (e.g., Chainguard's or community forks)
- Surfaced by secondary sources only (not verified).
- **Pros:** may keep patches flowing without a license file.
- **Cons:** provenance/trust unknown; not "MinIO" as defined by the challenge unless the user accepts it as such.

**Impacts (of the recommended option):** _Operational_ — a license secret must be supplied per environment; document it in `.env.example` (key only). _Docker_ — `minio` service with pinned tag (never `latest`), data volume (PF-2: none exist today). _Tests_ — integration tests need the same image; CI (none today) would need the license too.

**Candidate libraries:** none (image-level decision).

**Risks & limitations:** licence acceptance for a graded/shared repository; if the image cannot be obtained by reviewers, the whole phase cannot be run. Mitigation: the app depends only on the S3 API (TD-04), so swapping the image later is a one-file compose change.

**Recommendation:** Option A, **provisional** — it is the only maintained MinIO distribution; validate (1) `docker pull`, (2) which license agreement applies, (3) that a reviewer can obtain the license, before the plan is built. If (3) fails, fall back to B pinned by digest. I cannot make this choice safely without your confirmation.

**Decision:** A (AIStor Free, `quay.io/minio/aistor/minio`). _User answer, 2026-12-06: AIStor Free accepted._ Still to be confirmed during `plan-build`/spike, as recorded in the Recommendation: `docker pull` works, which license agreement applies, and that a reviewer can obtain the license file. If that fails, fall back to B pinned by digest (re-open this TD).

**Revisions:**
- 2026-12-06 — The three validations (`docker pull` of `quay.io/minio/aistor/minio`, which license agreement applies, reviewer access to the license file) are the first implementation step; if any fails, this TD reverts to Option B (community image pinned by digest). Rationale: AIStor Free accepted; validations tracked as a plan prerequisite instead of an open question.

---

## TD-02: Messaging / Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context (problem):** REQ-4/REQ-5 need a queue between API (producer) and an independent worker (consumer). The diagram leaves the technology "TBD" (PF-9). Workload profile (from the plan): one job per uploaded video — very low rate, long duration (minutes for a 10GB file), must survive worker crashes, needs retries and a dead-letter path. The worker already needs PostgreSQL access to update the video (PF-9).

**Options:**

### Option A: pg-boss on the existing PostgreSQL 17
- Queue state lives in a `pgboss` schema using `SKIP LOCKED`. Producer and worker are just processes with a DB connection.
- **Pros:** **zero new infrastructure**; job creation can join the **same transaction** that marks the video `uploaded` (EF-5) — removes the DB↔queue dual-write problem; retries/backoff, DLQ with redrive, `singletonKey` dedupe, heartbeat for crashed workers (EF-5); queue state is queryable with SQL.
- **Cons:** current line (12.x) is **ESM-only** and, as tested (EF-6), breaks Jest with the project's current config → requires a global Jest/ts config change (`transformIgnorePatterns`, `allowJs`) or pinning an older CJS line (10.4.2 frozen since 2026-01; 11.x orphaned); no TypeORM adapter for transactional send (a small custom `executeSql` adapter is needed); library churn (majors 11 and 12 were released six weeks apart, 2025-09-26 → 2025-11-05, and 12.x has had 83 releases since); owns a schema outside TypeORM migrations (PF-5 convention gap); queue throughput bounded by PostgreSQL (irrelevant at this volume).

### Option B: BullMQ + Redis (`@nestjs/bullmq` 11.x)
- Redis-backed queues; API uses `@nestjs/bullmq`, worker can be a plain Node process using BullMQ's `Worker`.
- **Pros:** most battle-tested Node queue; first-class NestJS integration; **CJS**, works with the current Jest config (EF-6); rich features (flows, rate limiting, events).
- **Cons:** **new stateful service** (Redis with AOF + `noeviction`, EF-7) to run, secure, back up and mock in tests; enqueue is not transactional with PostgreSQL → needs an outbox/reconciler to avoid "video `uploaded` but no job"; Redis licensing/distribution choice (Redis vs Valkey) is one more decision **[Unverified]**.

### Option C: RabbitMQ (AMQP) via `@nestjs/microservices` / `amqplib`
- Broker with acks, DLX, TTL.
- **Pros:** real message broker; decouples languages; mature semantics.
- **Cons:** heaviest new infra for the lowest volume; no job-state store (you would still keep state in PostgreSQL); long-running job + ack timeout tuning; not researched in depth here (**[Unverified]** versions/peer-deps) because A and B already cover the need.

### Option D: BullMQ with its PostgreSQL backend (no Redis)
- Same BullMQ API on PostgreSQL via `createPostgresBackend`.
- **Pros:** BullMQ API without Redis.
- **Cons:** new in the 6.x line (bug-fix releases through 2026-11); docs call Redis "the most battle-tested"; `@nestjs/bullmq` support exists only in the ESM 12.x line (EF-7) → inherits A's ESM problem plus immaturity. Not recommended for this phase.

**Impacts (of the recommended option):** _Operational_ — one fewer service; DB connection budget grows (API pool + worker pool + pg-boss pools); retention/archiving of `pgboss.job` rows needs a policy; schema is created/upgraded by pg-boss at start. _Docker_ — **no new container**; only the worker service (TD-07). Update the C4 diagram: "Message Queue" becomes a PostgreSQL schema. _Tests_ — queue integration tests use the real `db` (consistent with PF-8); test cleanup must also clear `pgboss` job tables; with 12.x the Jest config change (EF-6) applies to **every** suite (unit, integration, e2e configs).

**Candidate libraries:** `pg-boss@^12.41.0` (Node ≥ 22.12 ✔ image is 25.6; PG ≥ 13 ✔) · fallback `pg-boss@10.4.2` (CJS). For B: `bullmq@^6.7.13`, `@nestjs/bullmq@11.0.5`, `ioredis@^6.1.1`.

**Risks & limitations:** ESM-only dependency inside a CJS Nest build (runtime `require(esm)` works on Node ≥ 22.12 — verified; `tsc` behaviour **not verified**); the Jest change is a deliberate edit of a documented project convention (PF-8 / `nestjs-project/CLAUDE.md` "Jest Configuration"); pg-boss `db` adapter for TypeORM must be written and tested.

**Recommendation:** pg-boss on the existing PostgreSQL 17, pinned to exactly `pg-boss@11.1.2` (CommonJS), with no change to the Jest configuration. Queue state lives in pg-boss's own `pgboss` schema, which pg-boss creates and upgrades itself, outside the TypeORM migrations. The API is the producer and the worker (TD-07) the consumer. The job is enqueued in the same DB transaction that marks the video `uploaded`, through a small custom TypeORM adapter for pg-boss's `db` option (`executeSql`) (TD-06). No Redis or RabbitMQ: at one job per uploaded video the load does not justify a new stateful service, the worker already needs PostgreSQL, and transactional enqueue removes the database/queue dual-write problem. 11.1.2 has no heartbeat, so crash recovery relies on `expireInSeconds` and the sweeper (TD-15). Before any domain code, a spike verifies `tsc --noEmit` and the TypeORM adapter.

**Decision:** A (pg-boss on the existing PostgreSQL), **11.x CJS line, pinned to `11.1.2`** — _not_ the ESM-only 12.x line. _User answer, 2026-12-06: do not change the Jest configuration; use pg-boss 11.x (CJS)._ Consequences verified on 2026-12-06 by reading the `pg-boss@11.1.2` package: CommonJS (`"main": "./src/index.js"`), `engines.node >= 22`; supports `retryLimit`/`retryBackoff`/`retryDelayMax`, `deadLetter`, `singletonKey`, `expireInSeconds`, and a custom `db` adapter (`Db.executeSql`, `types.d.ts`) so transactional enqueue (TD-06) is still possible; **has no heartbeat** (no `heartbeat` in source or README) — crash recovery therefore relies on `expireInSeconds` (see TD-15 note). 11.1.2 is the last 11.x release (2025-11-04); no 11.x security/bug-fix line should be assumed. The Jest/ESM changes (EF-6) are **not** applied; no change to `package.json` jest config or `test/jest-e2e.json`.

**Revisions:**
- 2026-12-06 — `tsc --noEmit` against `pg-boss@11.1.2` and the custom TypeORM `db` adapter (`Db.executeSql`) for the transactional enqueue of TD-06 are verified in a spike at the start of implementation, before any domain code. Rationale: not verifiable at planning time; tracked as the first implementation step.

---

## TD-03: Upload Protocol, Part Sizing and Limits

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context (problem):** REQ-3 forbids moving the file through the API process; REQ-1 fixes S3-compatible storage. A single presigned `PUT`/POST policy is limited to **5 GB** per request (AWS SDK guidance; the S3 limits page itself does not state it — **[Unverified]** on MinIO), so it cannot carry 10GB; streaming through the API (or embedding `@tus/server` in Nest) violates REQ-3. Both of those are therefore **excluded by constraints**, not by preference. The browser must be able to upload directly to storage, resume after failure, and run parts in parallel. Cross-layer: the client side must `PUT` parts to the storage endpoint and read each part's `ETag` (needs CORS `ExposeHeader`).

**Options:**

### Option A: S3 multipart upload driven by the API, parts uploaded by the client through presigned `UploadPart` URLs
- API: `POST` initiate (creates the video draft + `CreateMultipartUpload`), `POST` batch-presign part URLs, `GET` list uploaded parts (resume), `POST` complete (parts + ETags), `DELETE` abort. Client `PUT`s parts straight to MinIO.
- **Pros:** native S3 semantics (EF-2), no extra service, resumable by re-listing parts, parallel parts, API handles only small JSON requests; authorization stays in the existing guard.
- **Cons:** the client must implement chunking/retry/ETag handling (cross-layer cost); presigned-`UploadPart` on MinIO is **[Unverified]** against the official docs (must be proven by a spike); total size cannot be enforced by the URL (see TD-16).

### Option B: tus resumable protocol with `tusd` (Go) as a separate container using its S3 store
- Client speaks tus (`tus-js-client`/Uppy) to `tusd`, which writes to MinIO via multipart; hooks notify the API.
- **Pros:** standardized resumable protocol and mature client libraries; protocol handled by a dedicated, actively maintained server (pushed 2026-12-02); bytes do not touch the API.
- **Cons:** **a new container** to run, secure and test; tusd must authenticate users itself (hooks → API) — a second auth surface next to the global `JwtAuthGuard`; upload bytes flow through tusd (an extra hop and bandwidth hop vs. direct-to-S3); client would reach tusd directly, adding another browser-visible endpoint (BFF tension, PF-10).

**Impacts (of the recommended option):** _Operational_ — API remains cheap (JSON only); incomplete multipart uploads must be aborted by the app (TD-14) because AWS-style expiry is not guaranteed (EF-2, EF-4). _Docker_ — MinIO must be reachable from the browser (TD-05). _Tests_ — multipart flow testable end-to-end against real MinIO with small part sizes (5 MiB minimum) — no need for GB-size fixtures.

**Candidate libraries:** `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (TD-04). Option B: `tusd` image; client `tus-js-client` **[Unverified]**.

**Proposed limits and policies (defaults I recommend, all configurable via env):** max object size **10 GiB** (10,737,418,240 bytes — covers both "10GB" readings); part size **32 MiB** default (≈ 320 parts at the cap; min allowed by S3 is 5 MiB, 10,000-part ceiling leaves ample headroom); presigned part-URL TTL **1 h**; batch up to ~50 part URLs per call; the upload `Content-Type` is **not trusted** (TD-16).

**Risks & limitations:** 32 MiB × concurrency is browser memory; part-URL expiry on very slow links (client must request fresh URLs); the MinIO `ETag`/CORS behaviour must be validated on the chosen image (TD-01).

**Recommendation:** S3 multipart upload driven by the API, with parts uploaded by the client through presigned `UploadPart` URLs (no tus/`tusd` container). It is the only option that satisfies REQ-3 with no new component and keeps authorization in one place (the API's existing guard). Flow: initiate (creates the draft video and calls `CreateMultipartUpload`) → batch-presign part URLs → list uploaded parts (resume) → complete (parts + ETags) or abort. Proposed limits, all configurable via env: maximum object size 10 GiB (10,737,418,240 bytes); part size 32 MiB; presigned part-URL TTL 1 h; up to about 50 part URLs per call; the upload `Content-Type` is never trusted. The tus alternative is not chosen because it adds a container and a second auth surface.

**Decision:** A (S3 multipart + presigned part URLs). _User answer, 2026-12-06: "10GB" is a cap of ≤ 10 GiB._

---

## TD-04: S3 Client Library

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails); Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context (problem):** Both the API (multipart orchestration, presigning, HeadObject, deletes) and the worker (GetObject/PutObject) need one S3 client, and it shapes the test doubles (TD-17). It must work with CommonJS + Jest (PF-3) and not tie the app to a single storage vendor, given EF-1.

**Options:**

### Option A: AWS SDK for JavaScript v3 (`@aws-sdk/client-s3` + `s3-request-presigner`)
- **Pros:** reference S3 implementation; modular; dual CJS/ESM build (`main: ./dist-cjs`); local (no network) presigning; Apache-2.0; actively released (3.1185.0 on 2026-12-04); vendor-neutral — works with any S3-compatible store; mock library available.
- **Cons:** verbose command-style API; must set `forcePathStyle` and `region` for MinIO; many transitive packages.

### Option B: `minio` (minio-js)
- **Pros:** compact API; maintained by MinIO Inc. (repo not archived); dual CJS/ESM; Apache-2.0.
- **Cons:** tied to the vendor whose community edition was just archived (EF-1); less common mock tooling; presigning individual `UploadPart` URLs relies on `presignedUrl(method, …, reqParams)` — **[Unverified]**.

**Impacts (recommended):** _Operational_ — one credential set per component (TD-16). _Docker_ — none. _Tests_ — unit tests mock the SDK client (`aws-sdk-client-mock`@4.1.0, last release 2024-10 — acceptable, or hand-written fakes behind a small `StorageService` interface); integration tests hit real MinIO.

**Candidate libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0` (optional `@aws-sdk/lib-storage@^3.1185.0` for the **worker's** server-side uploads of thumbnails — not needed for client uploads).

**Risks & limitations:** SDK version churn is high (daily releases) — pin and update deliberately.

**Recommendation:** Option A — official S3 semantics keep the app independent of whichever MinIO build TD-01 ends up using. Wrap it in one `StorageService` inside a `storage` module so the SDK is imported in a single place (single responsibility).

**Decision:** A (AWS SDK v3)

---

## TD-05: Docker Endpoint Topology, Bucket Provisioning and Storage Config Contract

**Scope:** Repo-wide

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails); Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Reprodução via streaming (sem necessidade de download completo)

**Context (problem):** Inside Docker the API reaches MinIO at `minio:9000` (CLAUDE.md "use the service name"); the **browser** will use presigned URLs and can only reach `localhost:<published-port>`. A SigV4 presigned URL is bound to the host it was signed for (SigV4 signs the `host` header — general AWS behaviour; **[Unverified]** against MinIO on this stack), so a URL signed with `minio:9000` is useless to the browser. Also, bucket creation and CORS must be provisioned reproducibly, and `minio/mc` (the usual init tool) is archived (EF-1). The canonical env keys span Joi schema + `compose.yaml` + `.env.example` (cross-component contract).

**Options:**

### Option A: Two endpoints — internal for server-side calls, public only for signing; bucket/CORS bootstrap done by the app (idempotent)
- Config keys (proposal): `S3_ENDPOINT` (e.g. `http://minio:9000`), `S3_PUBLIC_ENDPOINT` (e.g. `http://localhost:9000`), `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`. Two SDK clients: internal for Head/Complete/Get; a signer client built with the public endpoint (presigning is local).
- **Pros:** no new container; each side uses the host it can resolve; bootstrap (`CreateBucket`, `PutBucketCors`) is plain S3 API, no `mc` dependency.
- **Cons:** two client instances to keep consistent; bootstrap logic lives in app code (needs an owner module, runs on API start or via a script).

### Option B: One public hostname resolvable on both sides (compose network alias + `extra_hosts`/host entry)
- **Pros:** a single endpoint key; URLs are valid anywhere.
- **Cons:** needs a host-level `/etc/hosts` entry or fixed-port trick (platform-dependent, e.g. `host.docker.internal` differences already exist, PF-10); fragile for reviewers.

### Option C: Reverse proxy (nginx/Caddy) publishing MinIO under the same origin/host as the app
- **Pros:** single browser origin (removes CORS); a place for caching/limits.
- **Cons:** a new component without a demonstrated need; request-body buffering/timeouts must be tuned for 10GB.

**Impacts (recommended):** _Operational_ — CORS origin list must match the frontend origin(s) (`http://localhost:3001` today). _Docker_ — `minio` service (ports 9000/9001), named volume, healthcheck, `depends_on` for API and worker. _Tests_ — integration tests run against `minio:9000` with the internal client; the public-endpoint signer is unit-testable (assert the URL host).

**Candidate libraries:** none new beyond TD-04.

**Risks & limitations:** forgetting `forcePathStyle: true` breaks bucket-in-hostname resolution; region mismatch breaks signatures; CORS must expose `ETag` (EF-4) or the client cannot complete multipart uploads.

**Recommendation:** Two S3 endpoints, because a presigned URL is only valid for the host it was signed for. An internal client uses the Compose service name (`http://minio:9000`) for all server-side calls from the API and the worker; a separate signer client uses the browser-reachable endpoint (`http://localhost:9000` in dev) only to generate presigned URLs. Proposed environment keys, which must match across the Joi schema, `compose.yaml` and `.env.example`: `S3_ENDPOINT` (internal), `S3_PUBLIC_ENDPOINT` (signer), `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` (`true` for MinIO). The application creates the bucket and its CORS rules idempotently through the S3 API (`CreateBucket`, `PutBucketCors`), with no `mc` init container; CORS allows the frontend origin (`http://localhost:3001` in dev) and exposes `ETag`, which the client needs to complete a multipart upload. A single shared hostname and a reverse proxy are not used. This is the smallest footprint that gives the browser valid URLs while server traffic stays on the Compose network.

**Decision:** A (internal + public signer endpoints; app-side bucket/CORS bootstrap)

---

## TD-06: Upload Completion Signalling and Job Publication (API ↔ Storage ↔ Queue ↔ Worker)

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados); Serviço de processamento em segundo plano (filas)

**Context (problem):** After the last part is uploaded something must (1) finalize the multipart object, (2) verify it, (3) move the video to "uploaded" and (4) create a processing job, without doing any media work inside the request (REQ-4), and without the classic failure "row updated but job lost" (or the reverse).

**Options:**

### Option A: Client-confirmed completion → API finalizes, verifies and enqueues in one DB transaction
- Client calls `complete` with part ETags; API runs `CompleteMultipartUpload`, `HeadObject` (size/existence), then one transaction: video `processing_status = uploaded` **and** `boss.send(...)` through the same connection (TD-02 A). Worker is notified only through the queue.
- **Pros:** deterministic, easy to test, no extra moving parts; transactional enqueue; the client gets an immediate answer.
- **Cons:** if the client never calls `complete`, the object stays incomplete (handled by TD-14's sweeper); depends on TD-02 A for atomicity (with TD-02 B an outbox would be required).

### Option B: Storage-event driven — MinIO bucket notifications (webhook/AMQP/Redis/PostgreSQL targets) trigger job creation
- **Pros:** decouples from the client; reacts to any object creation.
- **Cons:** MinIO still needs the finalizing `CompleteMultipartUpload` call first; notification targets are configured through admin tooling (the archived `mc` or admin API) and add an authenticated webhook endpoint; at-least-once delivery means duplicates; behaviour on the archived community build is **[Unverified]**; no necessity demonstrated.

### Option C: A + periodic reconciliation (sweeper) of videos stuck in intermediate states
- **Pros:** closes the "client vanished" and "transaction lost" gaps (see TD-14).
- **Cons:** one more scheduled job to build and test.

**Impacts (recommended):** _Operational_ — a single failure-recovery mechanism (the sweeper) instead of two. _Docker_ — none. _Tests_ — `complete` is covered by integration tests (real DB, real MinIO); the transactional-enqueue adapter gets its own integration test (rollback ⇒ no job).

**Candidate libraries:** pg-boss (TD-02); TypeORM `EntityManager`/`QueryRunner` for the shared transaction.

**Risks & limitations:** `complete` can be called twice (idempotency, TD-15); `HeadObject` size must be compared with the declared size and the 10 GiB cap (TD-16).

**Recommendation:** Client-confirmed completion with transactional enqueue, plus a sweeper. The client calls `complete` with the part ETags; the API runs `CompleteMultipartUpload` and `HeadObject` (size and existence) and then, in one DB transaction, sets the video `processing_status` to `uploaded` and enqueues the processing job through the same connection (pg-boss custom `db` adapter, TD-02). A periodic sweeper (TD-14) closes the gaps where the client never calls `complete` or a transaction is lost. Storage-event notifications (MinIO bucket notifications) are not used. `complete` must be idempotent (TD-15).

**Decision:** C (client-confirmed completion with transactional enqueue, plus a sweeper)

---

## TD-07: Worker Packaging and Code Placement

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context (problem):** REQ-5: the worker must be independent of the API (own process and container). The repository has one Nest package and one `Dockerfile.dev` without ffmpeg (PF-1). Where the worker's code and image live determines duplication, DB ownership and dependency hygiene.

**Options:**

### Option A: Second entrypoint in `nestjs-project` (Nest standalone application context, no HTTP), separate compose service/image target
- e.g. `src/worker/main.ts` using `NestFactory.createApplicationContext(WorkerModule)`; same `package.json`/entities/config; dedicated Dockerfile (or multi-stage target) that adds ffmpeg; own compose service `video-worker`.
- **Pros:** smallest change; reuses entities, `registerAs` configs, Joi schema, TypeORM; independent process/container with no HTTP or DI link to the API; one lockfile.
- **Cons:** API and worker share dependencies (API image carries worker deps unless multi-staged); discipline needed so API modules never import worker modules (module boundaries/lint).

### Option B: New top-level subproject `video-worker/` (own `package.json`, Dockerfile, CLAUDE.md)
- **Pros:** hard isolation, minimal worker dependencies, independent release cadence.
- **Cons:** entity/config duplication or an extraction of shared code; a new subproject needs its own rules, tests, Docker docs; migrations ownership must stay with the API; largest delta.

### Option C: Convert to Nest monorepo mode (`apps/api`, `apps/worker`, `libs/*`)
- **Pros:** official pattern for multiple apps with shared libs.
- **Cons:** restructures the existing layout and all paths used by rules/skills/tests — out of scope for this phase.

**Impacts (recommended):** _Operational_ — two processes scale independently (`docker compose up --scale` or by concurrency). _Docker_ — new `video-worker` service (idle `tail -f /dev/null` default is the repo's pattern, PF-1; the worker is then started explicitly like the API), CPU/memory limits, `depends_on: db, minio`. _Tests_ — worker service/processor are plain providers → unit/integration-testable without a container; one integration test runs the processor against real PG + MinIO + ffmpeg.

**Candidate libraries:** none new (Nest core already installed).

**Risks & limitations:** coupling through shared entities means a schema change affects both processes (migrations remain owned by the API image).

**Recommendation:** The worker is a second entrypoint inside `nestjs-project`: a Nest standalone application context with no HTTP server (for example `src/worker/main.ts` calling `NestFactory.createApplicationContext(WorkerModule)`). It runs as its own process in its own Compose service (`video-worker`), separate from the API. In development, both services use the same image, which includes FFmpeg (TD-08), so the existing test command keeps working in the API container; in production, the worker has its own image or Dockerfile target, the only one that installs FFmpeg. It shares `package.json`, entities, `registerAs` configs and the Joi schema with the API; API modules never import worker modules, and migrations stay owned by the API. This is the lowest-cost layout that still satisfies "independent worker". A separate `video-worker/` subproject is reconsidered only if dependency weight or release cadence diverge; converting to Nest monorepo mode is not used.

**Decision:** A (second Nest entrypoint in `nestjs-project`, separate container/image)

**Revisions:**
- 2026-12-28 — Development uses one image, including FFmpeg, for the API and worker services; "only the worker image installs FFmpeg" applies to production images. Rationale: AMB-5, user answer; the test suites run in the API container and need FFmpeg.

---

## TD-08: FFmpeg / ffprobe Invocation and Binary Provisioning

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context (problem):** The worker must run `ffprobe` and `ffmpeg` safely (untrusted input files), in a container other than the API's. Node wrapper libraries are in poor shape (EF-8) and binary provenance affects reproducibility.

**Options:**

### Option A: `child_process.spawn` (argument array, no shell) around the Debian 12 `ffmpeg` apt package
- Thin typed wrapper: `ffprobe -v error -print_format json -show_format -show_streams`; `ffmpeg -nostdin …`; timeouts via `AbortSignal`.
- **Pros:** no npm dependency; no ESM problem; apt version is the distro's patched 5.1.9 (EF-8); reproducible via base-image tag.
- **Cons:** we own the wrapper (output parsing, error mapping); FFmpeg 5.1 is not the newest.

### Option B: Pinned static FFmpeg build copied into the image
- **Pros:** newest FFmpeg, identical across hosts.
- **Cons:** checksum/provenance handling; manual security updates; extra Dockerfile logic.

### Option C: Wrapper libraries (`fluent-ffmpeg`, `ffmpeg-static`, `ffprobe-static`)
- **Pros:** fluent API; bundled binaries.
- **Cons:** `fluent-ffmpeg` is deprecated; `ffprobe-static` unreleased since 2022; `ffmpeg-static` is GPL-3.0-or-later (licensing impact) — **not recommended**.

**Impacts (recommended):** _Operational_ — worker image adds ~tens of MB of apt packages; CVE updates arrive with base image rebuilds. _Docker_ — `apt-get install -y --no-install-recommends ffmpeg` in the worker image only (the API image stays lean). _Tests_ — generate tiny sample videos at test time with `ffmpeg -f lavfi -i testsrc …` (no binary fixtures in git); unit tests mock the spawner.

**Candidate libraries:** none (Node built-ins). System package: `ffmpeg` (Debian 12: `7:5.1.9-0+deb12u1`, provides `ffprobe`).

**Risks & limitations:** never interpolate user-controlled values into a shell; limit arguments to server-generated paths/URLs; FFmpeg parsers have a long CVE history — untrusted-file processing must run non-root with resource limits (TD-09, TD-16).

**Recommendation:** Call `ffprobe` and `ffmpeg` with Node's `child_process.spawn`, passing an argument array and never a shell, behind a thin typed wrapper that owns output parsing, error mapping and timeouts (`AbortSignal`). `ffprobe` is called with `-v error -print_format json -show_format -show_streams`; `ffmpeg` with `-nostdin`. Both binaries come from the Debian 12 `ffmpeg` apt package (5.1.9), installed with `--no-install-recommends` in the development image shared by the API and worker services, and in production in the worker image only. The API never calls FFmpeg at runtime; it is in the shared development image so that the test suites can run there (TD-17). Arguments contain only server-generated paths and URLs, never user-controlled values. Wrapper libraries (`fluent-ffmpeg`, `ffmpeg-static`, `ffprobe-static`) and pinned static builds are not used: the first are deprecated, stale or GPL, and the second adds checksum handling and manual security updates.

**Decision:** A (`spawn` + Debian apt ffmpeg)

**Revisions:**
- 2026-12-28 — FFmpeg is also installed in the shared development image; "worker image only" applies to production. Rationale: AMB-5, user answer.

---

## TD-09: Media Input/Output Access and Worker Resource Limits

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context (problem):** How does FFmpeg read a file that can be 10GB and lives in MinIO, and how do we keep one bad file from exhausting the container? The answer decides whether the worker needs large local disk.

**Options:**

### Option A: FFmpeg/ffprobe read directly from a short-lived presigned GET URL (HTTP input, byte-range seeks)
- **Pros:** no local copy of the 10GB file; fast start (only the needed ranges are fetched); no temp-disk sizing problem for probe + thumbnail.
- **Cons:** `moov`-at-end files cause extra seeks/ranges (works, slower); URL TTL must outlive the job; network errors mid-read (use `reconnect` options, EF-9); the worker needs the **public or internal** endpoint consistently (internal is fine — only the worker uses it).

### Option B: Download to a worker-local temp file first
- **Pros:** most robust to flaky reads; required if the worker must rewrite the whole file (e.g., faststart remux, TD-10 B).
- **Cons:** needs a volume ≥ 10 GiB × concurrency (+ output for remux); download time before any result; cleanup obligations on failure.

### Option C: Hybrid — A for probe/thumbnail, B only when a step needs the full file
- **Pros:** pays disk cost only when needed.
- **Cons:** two code paths to test.

**Impacts (recommended):** _Operational_ — set per-worker `localConcurrency` (default 1), hard timeout per job (= queue `expireInSeconds`), `-nostdin`, kill on timeout. _Docker_ — `cpus`/`mem_limit` on `video-worker`; no large volume needed under A; read-only root fs + a small `tmpfs` for thumbnail output is possible. _Tests_ — worker integration test feeds a small MP4 through a presigned URL from real MinIO.

**Candidate libraries:** none.

**Risks & limitations:** presigned URL appears in process arguments (visible via `ps` inside the container — acceptable only because the TTL is short and the URL is object-scoped).

**Recommendation:** Read the media straight from a short-lived presigned GET URL (FFmpeg/ffprobe HTTP input with byte-range seeks), with no local copy of the file. Worker limits: per-worker concurrency 1 by default; a hard per-job timeout shorter than the queue `expireInSeconds`, because pg-boss does not stop a handler when the job expires and a retry could otherwise overlap with the first attempt; `-nostdin`; kill on timeout; `cpus` and `mem_limit` on the worker container. The URL TTL must outlive the job. A worker-local download (or a hybrid) is only needed if a later phase adds a step that rewrites the whole file.

**Decision:** A (presigned-URL input)

**Revisions:**
- 2026-12-28 — The per-job timeout is shorter than `expireInSeconds`, not equal to it. Rationale: pg-boss 11.1.2 fails an expired job without stopping its handler, so equal limits could let a retry overlap with the first attempt.

---

## TD-10: Processing Scope — Metadata, Thumbnail and Playback Readiness

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo; Reprodução via streaming (sem necessidade de download completo)

**Context (problem):** PF-12: the plan asks only for duration/metadata and a thumbnail. But "streaming without full download" depends on the stored file being progressively playable (MP4 `moov` at the start or Range-seek to the tail, EF-9) and in a browser-playable codec. What the worker does to the file is a strategic scope choice.

**Options:**

### Option A: Probe + validate + thumbnail only; serve the original object as uploaded
- Extract (proposal) `duration`, `width`, `height`, `container`, `video_codec`, `audio_codec`, `bit_rate`, verified `size_bytes`; reject files with no video stream or an unsupported container; one JPEG thumbnail at a clamped timestamp (e.g. 10% of duration, bounded to 1–10 s), max 1280×720, key `videos/{id}/thumbnails/default.jpg`.
- **Pros:** matches the plan bullets exactly; cheap; no rewrite of 10GB.
- **Cons:** playback quality depends on the source: sources with HEVC, odd containers, or `moov` at the end start slower or may not play in some browsers.

### Option B: A + lossless faststart remux for MP4/MOV (`-c copy -movflags +faststart`) replacing the original
- **Pros:** fast progressive start for MP4 family without re-encoding.
- **Cons:** full read + full write (needs TD-09 B temp disk ≈ 2× file size), temporary storage doubling, only fixes MP4/MOV; risk of a failed overwrite on a 10GB object.

### Option C: Transcode to browser-safe renditions (H.264/AAC MP4 or HLS)
- **Pros:** consistent playback everywhere; adaptive streaming possible.
- **Cons:** **not in the plan** (PF-12); heavy CPU/time/storage; a new playback contract for the frontend. Requires a plan change before being considered.

**Impacts (recommended):** _Operational_ — short jobs (seconds, not hours) under A. _Docker_ — no scratch volume. _Tests_ — assertions on parsed ffprobe JSON from generated fixtures (valid mp4, audio-only, truncated, non-video file).

**Candidate libraries:** none (TD-08).

**Risks & limitations:** the accepted container/codec allowlist is a product decision; thumbnails of black/very short videos; rotation metadata (modern FFmpeg autorotates by default — verify in the spike).

**Recommendation:** Probe + validate + thumbnail only; the original object is served as uploaded (no transcode, no remux). Extract duration, width, height, container, video codec, audio codec, bit rate and verified size; reject files with no video stream or an unsupported container (an explicit container/codec allowlist, to be fixed in `plan-build`); produce one JPEG thumbnail at a clamped timestamp (about 10% of the duration, bounded to 1–10 s), at most 1280×720, at key `videos/{id}/thumbnails/default.jpg`. If real playback tests show unacceptable start latency, the follow-up is a lossless faststart remux for MP4/MOV; transcoding to renditions needs a conscious plan change, not a quiet scope increase.

**Decision:** A (probe + thumbnail; serve the original file). _User answer, 2026-12-06: serving the original without transcoding is acceptable._

---

## TD-11: Unique Public Video Identifier (URL)

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context (problem):** The identifier appears in public URLs (watch page in Phase 05, "unlisted — only via link" in Phase 04) and in storage keys. Title is not known at draft time and is editable in Phase 04. Changing public IDs after links exist is costly, so this must be decided now. Cross-layer because frontend routes will embed it.

**Options:**

### Option A: Expose the existing UUID v4 primary key
- **Pros:** zero extra code/columns (PF-5 convention); 122 bits of randomness (unguessable → fits "unlisted"); collisions are not a practical concern.
- **Cons:** 36-character URLs.

### Option B: Separate short `public_id` (e.g., 11 chars base64url/base62 from `crypto.randomBytes`), unique index, retry on collision
- **Pros:** YouTube-like short URLs; PK stays UUID; no library needed (avoid ESM-only/`engines`-incompatible `nanoid` 6 on Node 25, EF-8).
- **Cons:** extra column, generator, collision-retry logic and tests; 66 bits of entropy (still unguessable).

### Option C: Slug derived from the title
- **Pros:** readable URLs.
- **Cons:** title does not exist at draft time and changes in Phase 04; needs collision suffixes and redirect handling — rejected for this phase.

**Impacts (recommended):** _Operational_ — none. _Docker_ — none. _Tests_ — A needs none beyond existing entity tests; B needs a uniqueness/collision-retry integration test.

**Candidate libraries:** none for A or B (Node `crypto`).

**Risks & limitations:** choosing A and later wanting short URLs means a migration and dual-URL support.

**Recommendation:** Expose the existing UUID v4 primary key as the public video identifier. The requirement is uniqueness, and UUID v4 needs no extra column or generator (122 bits of randomness, unguessable, which fits the Phase 04 'unlisted' model). A separate short `public_id` and title-derived slugs are not used in this phase; adding short URLs later would need a migration and dual-URL support.

**Decision:** A (UUID v4)

---

## TD-12: Streaming Delivery with HTTP Range

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo)

**Context (problem):** Playback must work without downloading the whole file, anonymously for public/unlisted videos (project plan), and without sending video bytes through the API unnecessarily. PF-6: the global guard only accepts a Bearer header (a `<video src>` cannot send one) and the throttler is 10 req/min globally. PF-9: the diagram has the Frontend streaming from storage. PF-10: the BFF rule concerns the NestJS API; bytes from storage are a separate path (still "TBD" in the frontend docs).

**Options:**

### Option A: API authorizes, then returns a short-lived presigned GET URL; the player does Range requests directly against MinIO
- `GET /videos/:id/playback` (public endpoint with optional auth) → `{ url, expires_at }` (or 302).
- **Pros:** zero bytes through the API; native Range (single range per request, EF-3); authorization at URL-issue time fits Phase 04 visibility; matches the C4 diagram.
- **Cons:** URL expires mid-playback if TTL is short (client must refresh); needs an **optional-auth** mechanism (the guard has none, PF-6); browser must reach the storage public endpoint (TD-05); signed URLs are bearer secrets within TTL.

### Option B: API proxies the bytes (`GetObject` with `Range` → `206` + `Content-Range`)
- **Pros:** one origin; full control (headers, logging, access checks per request); works behind BFF without exposing storage.
- **Cons:** API bandwidth/CPU/connections scale with viewers; must implement Range/206/416 correctly; contradicts the diagram path; the Nest process becomes the media server.

### Option C: Public-read objects for published videos (bucket policy), unsigned URLs
- **Pros:** simplest delivery, cacheable by any CDN later.
- **Cons:** cannot represent drafts/unlisted privacy (Phase 04) without separate buckets/prefixes; URLs are permanent; weakens TD-16.

**Impacts (recommended):** _Operational_ — TTL policy (proposal: 1 h, configurable; the player re-requests when expired); issuing endpoint must be exempt from the 10 req/min global limit or tuned (TD-16). _Docker_ — MinIO public port reachable from the browser. _Tests_ — e2e: URL issued only for authorized states; integration: a real `Range: bytes=0-99` request to a presigned URL returns `206`.

**Candidate libraries:** `@aws-sdk/s3-request-presigner` (TD-04).

**Risks & limitations:** only one Range per GET (EF-3); CORS on the storage origin for `<video>` with `crossOrigin`; presigned-URL expiry during long sessions.

**Recommendation:** The API authorizes, then returns a short-lived presigned GET URL, and the player makes Range requests directly against MinIO (no video bytes through the API). Endpoint: `GET /videos/:id/playback` → `{ url, expires_at }`, public with optional authentication. URL TTL 1 h by default (configurable); the client refreshes the URL when it expires. The issuing endpoint must be exempt from, or tuned against, the global 10 req/60 s limit. API proxying and public-read objects are not used. Consumers of this contract (the frontend) must implement URL refresh; no frontend slice exists yet.

**Decision:** A (API-issued presigned GET for streaming with Range). Anonymous playback of allowed videos remains an explicit optional-auth path (TD-16 policy 6).

**Revisions:**
- 2026-12-28 — "Allowed videos" for anonymous or non-owner playback means published (`published_at` set) and `ready`; drafts are playable by the owner only. Rationale: AMB-3, user answer; full rule in TD-16 policy 1.

---

## TD-13: Video Download Delivery

**Scope:** Cross-layer

**Capability:** Download do vídeo pelo usuário

**Context (problem):** Users must be able to download the original file. Who may download is **not specified** by the plan ("pelo usuário") — see _Open questions_. Delivery should not route multi-GB files through the API.

**Options:**

### Option A: Presigned GET with `response-content-disposition=attachment; filename*=…` override
- **Pros:** bytes go straight from storage; override is a documented signed-request feature (EF-3); streaming URLs (TD-12) stay `inline`; no per-object metadata.
- **Cons:** needs the original filename stored at upload init (sanitize; never trust client header); URL is a bearer secret within TTL.

### Option B: API proxy with `Content-Disposition`
- **Pros:** per-request authorization and auditing.
- **Cons:** multi-GB transfers through the API (the exact thing REQ-3 avoids for uploads); throttler/timeouts interplay.

### Option C: Store `Content-Disposition: attachment` as object metadata at upload time
- **Pros:** plain presigned GET works.
- **Cons:** every URL to that object (including streaming) becomes an attachment; no per-use choice.

**Impacts (recommended):** _Operational_ — download TTL independent from streaming TTL (proposal: 15 min). _Docker_ — none beyond TD-05. _Tests_ — integration: presigned URL response carries the `Content-Disposition` header.

**Candidate libraries:** TD-04.

**Risks & limitations:** filename sanitization (RFC 5987/6266 encoding) and length; resumable downloads rely on Range (supported).

**Recommendation:** Presigned GET with a `response-content-disposition=attachment; filename*=…` override, so the bytes go straight from storage and streaming URLs stay `inline`. Download URL TTL 15 min (configurable). The original filename is stored at upload initiation and sanitized (never trusted from the client header). API proxying and object-level `Content-Disposition` metadata are not used.

**Decision:** A (presigned GET with attachment override). _User answer, 2026-12-06: download is allowed to the video owner and to any logged-in user — anonymous users cannot download._ Per TD-16 policy 1, non-owners only for allowed states (`ready`, and Phase 04 visibility once it exists).

**Revisions:**
- 2026-12-28 — Download by logged-in non-owners requires the video to be published (`published_at` set) and `ready`; drafts are downloadable by the owner only. Rationale: AMB-3, user answer; full rule in TD-16 policy 1.

---

## TD-14: Video Lifecycle Model, Failure States and Abandoned Uploads

**Scope:** Backend

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context (problem):** The plan says the video is pre-registered **as a draft** when the upload starts. "Draft" is a *publication* state that Phase 04 extends (draft → published, visibility; PF-11), while upload/processing needs its own states and failure handling. Mixing both in one enum would force Phase 04 to rewrite Phase 03's state machine. Also, abandoned or failed uploads leave multipart garbage (EF-2, EF-4).

**Options:**

### Option A: One `status` enum covering upload, processing and publication
- **Pros:** one column.
- **Cons:** combinatorial states (e.g., "published but failed"?), forces a rewrite in Phase 04; hard to query.

### Option B: Orthogonal columns on `videos` — `processing_status` (Phase 03) and a minimal publication marker defaulting to draft (Phase 04 extends with visibility)
- Proposal: `pending_upload → uploading → uploaded → processing → ready | failed`, plus `abandoned`; publication: `published_at NULL` = draft (Phase 04 adds visibility/category). Columns for the S3 `upload_id`, storage keys, failure code/message, extracted metadata (TD-10), `channel_id` (owner via `Channel`, PF-5), original filename (TD-13).
- **Pros:** clean separation; Phase 04 extends without touching Phase 03 states; queryable; reuses pg-boss for attempt history instead of a custom table.
- **Cons:** two concepts to explain; state-transition guard code to write and test.

### Option C: B plus a separate `video_uploads` table (one video ↔ many upload/processing attempts)
- **Pros:** full attempt history; supports "replace the video file" later.
- **Cons:** extra table/entity/tests with no requirement behind it today.

**Impacts (recommended):** _Operational_ — a **sweeper** (scheduled queue job) aborts multipart uploads and marks `abandoned` for `pending_upload/uploading` older than a TTL (proposal 24 h, ≥ MinIO's own stale-upload window, EF-4) and re-checks videos stuck in `uploaded`/`processing`; failed videos keep the original object until the owner deletes or retries. _Docker_ — none. _Tests_ — state-transition table tests (allowed/forbidden), sweeper integration test with a fake clock.

**Candidate libraries:** pg-boss scheduling (TD-02); TypeORM enum column.

**Risks & limitations:** orphan objects if a delete fails between DB and storage (compensation order: delete storage first, then row, with a retry); MinIO `stale_uploads_expiry` cannot be relied on for app semantics (EF-4 unverified on the community build).

**Recommendation:** Orthogonal columns on `videos`: `processing_status` (Phase 03) and a minimal publication marker defaulting to draft (Phase 04 extends it with visibility). Proposed `processing_status` values: `pending_upload → uploading → uploaded → processing → ready | failed`, plus `abandoned`; publication: `published_at NULL` means draft. Proposed columns: S3 `upload_id`, storage keys, failure code/message, extracted metadata (TD-10), `channel_id` (owner via `Channel`), original filename (TD-13). A sweeper (scheduled queue job) aborts multipart uploads and marks `abandoned` for `pending_upload`/`uploading` videos older than 24 h, and re-checks videos stuck in `uploaded`/`processing`; failed videos keep the original object until the owner deletes or retries; deletion order is storage first, then the row, with retry. State and column names are proposals, to be fixed in `plan-build`.

**Decision:** B (orthogonal processing and publication states; state names remain proposals for `plan-build`)

---

## TD-15: Retry, Idempotency and Job Recovery

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context (problem):** Jobs can fail transiently (storage hiccup), permanently (not a video), or be abandoned (worker killed mid-job), and can be delivered more than once. The worker must converge to the same result regardless.

**Options:**

### Option A: Queue-native policies + DB-guarded idempotent handler
- Queue config (proposal): `retryLimit` 3–5, exponential `retryBackoff`, `expireInSeconds` sized to worst-case job time, `heartbeatSeconds` for crash detection (pg-boss 12, EF-5), dead-letter queue; `singletonKey = video_id` to prevent duplicates; deterministic output keys (`videos/{id}/thumbnails/default.jpg`) so reruns overwrite; handler does `UPDATE … WHERE processing_status IN ('uploaded','processing')`; **permanent errors** (ffprobe says "not a video") set `failed` and complete the job without retry, **transient errors** throw to trigger retry.
- **Pros:** uses mature queue features; small custom code; safe to re-run.
- **Cons:** depends on TD-02 choice (heartbeat is a 12.x feature; absent in 10.x as far as the docs I read show — **[Unverified]**); error classification code must be maintained.

### Option B: Application-level retry (attempt counter + sweeper re-enqueue), queue used only for delivery
- **Pros:** library-agnostic; full control.
- **Cons:** re-implements what the queue provides; more code and more failure modes.

**Impacts (recommended):** _Operational_ — DLQ must be monitored/redrivable (manual `redrive` initially); alerting is out of scope. _Docker_ — none. _Tests_ — handler idempotency (run twice ⇒ same row/object), permanent vs transient error paths, simulated worker death (job becomes retryable after the heartbeat/expiry window) using a short test window.

**Candidate libraries:** pg-boss (TD-02).

**Risks & limitations:** at-least-once delivery ⇒ never assume "once"; very long `expireInSeconds` + heartbeat tuning needs real measurements.

**Recommendation:** Queue-native policies plus a DB-guarded idempotent handler. Proposed queue config: `retryLimit` 3–5, exponential `retryBackoff`, `expireInSeconds` sized to the worst-case job time, a dead-letter queue; the processing queue is created with `policy: 'exclusive'` and each job is sent with `singletonKey = video_id`, so a video has at most one job waiting, active or in retry (on a `standard` queue `singletonKey` alone does not prevent duplicates, and the policy cannot be changed after the queue is created); a rejected duplicate makes `send()` return `null`, which is treated as "already queued", not as an error; deterministic output keys (`videos/{id}/thumbnails/default.jpg`) so reruns overwrite; the handler does `UPDATE … WHERE processing_status IN ('uploaded','processing')`. Permanent errors (for example ffprobe says the file is not a video) set `failed` and complete the job without retry; transient errors throw to trigger retry. pg-boss 11.1.2 has no heartbeat, so crash recovery depends on `expireInSeconds` plus the sweeper (TD-06/TD-14). Delivery is at-least-once; never assume once.

**Decision:** A (queue-native retries + idempotent handler). **Adjusted by TD-02 decision:** pg-boss 11.1.2 has no `heartbeatSeconds`; crash recovery uses `expireInSeconds` sized to the worst-case job time (≥ the 10 GiB processing time with margin) plus the sweeper from TD-06/TD-14. A crashed worker's job is therefore retried only after the expiration window.

**Revisions:**
- 2026-12-28 — The processing queue uses `policy: 'exclusive'` together with `singletonKey = video_id`. Rationale: in pg-boss 11.1.2 `singletonKey` alone does not deduplicate on a `standard` queue; confirmed in the source and in a scratch test on an in-memory PostgreSQL (PGlite).

---

## TD-16: Object Access Control, Credential Model and Upload-Side Validation

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails); Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context (problem):** Who can write and read which objects, with which credentials, and how do we validate a file the client uploaded directly to storage (so the API never saw its bytes)? Facts: presigned `UploadPart` URLs cannot bound the total object size or verify the type (EF-2/TD-03); the throttler is global at 10 req/min (PF-6), which would throttle part-URL batches and playback-URL issuance; admin tooling for IAM is tied to the archived `mc`/AIStor tooling (EF-1).

**Options:**

### Option A: Private bucket, API-mediated presigned URLs only, one shared set of S3 credentials (API and worker)
- **Pros:** simplest provisioning; fits TD-05 A.
- **Cons:** a compromise of either process exposes full bucket access; no least privilege.

### Option B: Same access model + separate least-privilege credentials per component (API: multipart/Head/Get/Delete on the bucket; worker: Get + Put on `videos/*/thumbnails/*`/metadata keys), provisioned by the bootstrap step
- **Pros:** limits blast radius, especially for the worker that parses untrusted files.
- **Cons:** needs the storage admin API/tooling for service accounts (TD-01 dependent); more config keys; more integration setup.

### Option C: Public-read policy for ready thumbnails (and possibly published videos), presigned URLs only for the rest
- **Pros:** thumbnails are fetched without signing (many per page).
- **Cons:** permanent URLs; interplay with draft/unlisted (Phase 04); a policy to maintain in addition to API checks.

**Policies recommended regardless of the option (not requirements until you decide):**
1. **Authorization in the API**: initiate/complete/abort/part-URL endpoints require the JWT user to own the video's channel (`video.channel.user_id = sub`); playback/download URLs are issued only for allowed states (owner: always; others: per Phase 04 visibility + `ready`).
2. **Validate after upload, never trust headers**: after `complete`, `HeadObject` size ≤ 10 GiB and equals the declared size (delete + `failed` otherwise); trust `ffprobe` results, not the client `Content-Type`; run the worker non-root.
3. **Unguessable keys**: `videos/{video_uuid}/original` and `…/thumbnails/…`; the client never chooses a key.
4. **Throttling**: tune the global `ThrottlerGuard` for the new endpoints (batch part URLs, playback issuance) with explicit `@Throttle`/`@SkipThrottle`; limit concurrent pending uploads per user (proposal 5).
5. **Short TTLs** on presigned URLs (upload parts 1 h, playback 1 h, download 15 min — proposals).
6. **Optional authentication** for playback: add an explicit optional-auth path rather than loosening the global guard.

**Impacts (recommended):** _Operational_ — credentials/secrets rotation story needed. _Docker_ — extra env keys; for B a bootstrap that creates service accounts. _Tests_ — authorization matrix tests (owner / other user / anonymous × draft/ready/failed); oversize/size-mismatch integration test; throttler override tests.

**Candidate libraries:** none new.

**Risks & limitations:** B depends on admin tooling not verified for the chosen MinIO build; the global throttler (G8 in the diagnostic) can silently degrade UX if not tuned.

**Recommendation:** Credentials: least privilege per component if the bootstrap path is confirmed, otherwise one shared set of S3 credentials (the Decision records the final choice). Policies recommended in both cases: (1) authorization in the API — initiate/complete/abort/part-URL endpoints require the JWT user to own the video's channel; playback/download URLs are issued to the owner always, draft or not; to others only when the video is published (`published_at` set) and `ready`: then anyone, including anonymous users, may play it and any logged-in user may download it. Phase 03 implements and tests these rules but exposes no publish endpoint: tests set `published_at` directly in the database, and Phase 04 adds publishing and visibility; (2) validate after upload, never trust headers — after `complete`, `HeadObject` size ≤ 10 GiB and equal to the declared size (otherwise delete and mark `failed`), trust `ffprobe` over the client `Content-Type`, run the worker non-root; (3) unguessable keys `videos/{video_uuid}/original` and `…/thumbnails/…`, the client never chooses a key; (4) throttling — tune the `ThrottlerGuard` for the new endpoints (batch part URLs, playback issuance) with explicit `@Throttle`/`@SkipThrottle`, and limit concurrent pending uploads per user (proposal 5); (5) short presigned-URL TTLs (upload parts 1 h, playback 1 h, download 15 min); (6) optional authentication for playback through an explicit optional-auth path, not by loosening the global guard.

**Decision:** A (one shared set of S3 credentials; private bucket, API-mediated presigned URLs only) with policies 1–6; least privilege (B) is a documented follow-up. _User answer, 2026-12-06 (OQ-2): decide A now — the earlier "B conditional on the TD-01/TD-05 spike" is superseded by this Decision._

**Revisions:**
- 2026-12-06 — Credential model decided as A (shared credentials), with least privilege (B) as a documented follow-up. Rationale: support for service accounts/IAM on AIStor Free is unverified, and the condition on a spike would block planning.
- 2026-12-28 — Policy 1 access rule fixed for Phase 03: while `published_at` is NULL (draft) only the owner gets playback/download URLs; once it is set and the video is `ready`, anyone, including anonymous users, may play it and any logged-in user may download it. The non-owner rules are implemented now and tested with rows whose `published_at` is set directly in the database; publishing itself stays in Phase 04. Rationale: AMB-3, user answer; keeps the TD-13 download decision without exposing drafts.

---

## TD-17: Test Strategy for Storage, Queue and Worker

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails); Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

> Added beyond the 12 topics of the brief because every other TD lists test impacts and PF-8 conventions (suffix = contract; integration = real I/O) do not yet cover S3, queue or ffmpeg. Drop it if you prefer to treat testing as implementation detail.

**Context (problem):** New collaborators (MinIO, queue, ffmpeg) must fit the existing pyramid without making the suite flaky or requiring Docker-in-Docker (tests run inside the `nestjs-api` container, PF-8).

**Options:**

### Option A: Unit = mocked storage/queue/spawner; Integration = real `minio` + real `db` + real ffmpeg from compose; E2E = HTTP flow with real MinIO, worker invoked directly
- **Pros:** same rule as today (unit mocked, integration real); no extra tooling; fast unit tests; tiny generated videos keep integration quick.
- **Cons:** integration suite needs `minio` (and the license, TD-01) running; integration/e2e must stay `--runInBand`.

### Option B: Testcontainers (`@testcontainers/minio`, `@testcontainers/postgresql`)
- **Pros:** self-contained, isolated resources per run.
- **Cons:** needs Docker socket access inside the dev container (not available today); `testcontainers` 12.x needs Node ≥ 22.22; changes how every suite boots.

### Option C: In-process S3 fake only
- **Pros:** no infra.
- **Cons:** a fake cannot prove MinIO-specific behaviour (ETag exposure, CORS, presign host) that carries the risk here.

**Impacts (recommended):** _Operational_ — a dedicated test bucket (prefix or bucket name) and, ideally, a dedicated test database to stop `cleanAllTables` from wiping development data (PF-8). _Docker_ — `minio` (and for the worker suite, ffmpeg in the worker image) in compose. _Tests_ — extend `cleanAllTables`/`migrations.integration-spec.ts` hard-coded lists with the new tables; add `pgboss` job cleanup; replicate global pipes/filters in e2e via a shared bootstrap helper (PF-8) when new globals appear.

**Candidate libraries:** `aws-sdk-client-mock@4.1.0` (optional for unit tests; last release 2024-10).

**Risks & limitations:** if TD-02 chooses pg-boss 12, the Jest transform change must be applied consistently to `package.json` jest config **and** `test/jest-e2e.json`.

**Recommendation:** Unit tests mock storage, queue and the FFmpeg spawner (pure logic: state transitions, error classification, key building); integration tests use the real `minio`, real `db` and real ffmpeg from compose (multipart flow with the 5 MiB minimum part size, a presigned `Range` request returning 206, the ownership/state authorization matrix, a worker run on a small MP4 fed through a presigned URL); e2e covers the HTTP flow against real MinIO with the worker invoked directly. All suites run in the API container (`nestjs-api`) with the existing commands; FFmpeg is available there through the shared development image (TD-08). Integration/e2e stay `--runInBand`; extend the hard-coded table lists in `cleanAllTables` and `migrations.integration-spec.ts` and clear `pgboss` job tables; use a dedicated test bucket. `aws-sdk-client-mock` is optional for unit tests.

**Decision:** A (mocked unit tests, real MinIO/DB integration). **Adjusted by TD-02 decision:** the Jest transform change for pg-boss 12 does not apply; `pg-boss@11.1.2` runs under the current Jest config.

**Revisions:**
- 2026-12-28 — All suites, including those that use FFmpeg, run in the API container with the existing commands. Rationale: AMB-5, user answer; FFmpeg comes from the shared development image.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|----------------|--------|
| TD-01 | Repo-wide | MinIO distribution / image sourcing | A (AIStor Free) — provisional, needs your validation | A (AIStor Free) |
| TD-02 | Backend | Queue technology | A (pg-boss on PostgreSQL) | A — pg-boss **11.1.2** (CJS), no Jest change |
| TD-03 | Cross-layer | Upload protocol, part size, limits | A (S3 multipart + presigned parts) | A (cap 10 GiB) |
| TD-04 | Backend | S3 client library | A (AWS SDK v3) | A |
| TD-05 | Repo-wide | Endpoint topology, provisioning, config keys | A (internal + public signer endpoints) | A |
| TD-06 | Backend | Completion signalling & job publication | C (A + sweeper) | C |
| TD-07 | Backend | Worker packaging | A (second entrypoint, separate container) | A |
| TD-08 | Backend | FFmpeg/ffprobe invocation & binaries | A (spawn + Debian apt ffmpeg) | A |
| TD-09 | Backend | Media input access & limits | A (presigned URL input) | A |
| TD-10 | Backend | Processing scope | A (probe + thumbnail, serve original) | A (original served) |
| TD-11 | Cross-layer | Unique public identifier | A (UUID v4) | A |
| TD-12 | Cross-layer | Streaming delivery (Range) | A (API-issued presigned GET) | A |
| TD-13 | Cross-layer | Download delivery | A (presigned GET + attachment override) | A (owner + any logged-in user) |
| TD-14 | Backend | Lifecycle & failure states | B (orthogonal processing/publication states) | B |
| TD-15 | Backend | Retry, idempotency, recovery | A (queue-native + idempotent handler) | A (expireInSeconds, no heartbeat) |
| TD-16 | Backend | Access control, credentials, validation | B (least privilege) if provisioning confirmed, else A | A (B as follow-up) |
| TD-17 | Backend | Test strategy | A (mock unit / real MinIO+DB integration) | A |

**Dependencies between TDs:** TD-01 → TD-05, TD-16, TD-17 · TD-02 → TD-06, TD-15, TD-17 · TD-03 → TD-05, TD-16 · TD-04 → TD-05, TD-12, TD-13 · TD-07 → TD-08, TD-09 · TD-09 ↔ TD-10 · TD-14 → TD-06, TD-15.

## New Dependencies (candidates — versions from the npm registry on 2026-12-06)

| Package | Candidate | Used by | Notes |
|---------|-----------|---------|-------|
| `pg-boss` | **`11.1.2`** (decided; CJS, Node ≥ 22, no heartbeat) · _not chosen:_ `^12.41.0` (ESM-only, needs Jest change) | TD-02 | No Jest change; pin exact version (last 11.x release) |
| `@aws-sdk/client-s3` | `^3.1185.0` | TD-04 | Dual CJS/ESM, Apache-2.0 |
| `@aws-sdk/s3-request-presigner` | `^3.1185.0` | TD-03/12/13 | Local presigning |
| `@aws-sdk/lib-storage` | `^3.1185.0` | TD-04 (worker, optional) | Server-side uploads only |
| `aws-sdk-client-mock` | `^4.1.0` (dev, optional) | TD-17 | Last release 2024-10 |
| System: `ffmpeg` (incl. `ffprobe`) | Debian 12 `7:5.1.9-0+deb12u1` | TD-08 | Shared development image; worker image only in production |
| Image: MinIO | `quay.io/minio/aistor/minio` (pin tag) | TD-01 | License file; see TD-01 |
| _If TD-02 = B:_ `bullmq` / `@nestjs/bullmq` / `ioredis` + Redis image | `^6.7.13` / `11.0.5` / `^6.1.1` | TD-02 | Adds a stateful service |
| _Not recommended:_ `fluent-ffmpeg`, `ffprobe-static`, `ffmpeg-static`, `nanoid`, `execa` | — | — | Deprecated / stale / GPL / ESM-only |

## Inherited decisions (not reopened)

Phase 01: namespaced `registerAs` config, Joi env validation (`phase-01-configuracao-base/TD-02, TD-03`). Phase 02: class-validator DTOs (`TD-06`), `DomainException` + filters (`TD-07`), `@nestjs/throttler` (`TD-08` — its "scoped to AuthModule" wording does not match `APP_GUARD` behaviour; see TD-16), custom JWT guard (`TD-02`). OpenAPI tooling and contract chain: `openapi-docs-nestjs`, `next-frontend-openapi-typing` (new endpoints require Swagger decorators + `openapi:export` + `sync-openapi.sh`; multipart is **not** used by the API under TD-03 A, so the spec stays JSON-only).

## Open questions for the user (answered 2026-12-06)

1. **TD-01:** are you able/willing to use AIStor Free (license file) — or must the repo run with no license? Which agreement applies to your challenge? **Answer:** AIStor Free.
2. **TD-13/TD-12:** who may download? Owner only, any authenticated user, anyone with access to a public/unlisted video? **Answer:** the owner and any logged-in user may download.
3. **TD-03:** does "10GB" mean ≤ 10 GiB (my assumption: cap at 10 GiB)? **Answer:** yes, ≤ 10 GiB.
4. **TD-02:** is a global Jest configuration change acceptable (pg-boss 12), or should the queue choice favour the current Jest setup (BullMQ + Redis)? **Answer:** the Jest configuration is not to be changed → pg-boss 11.x (CJS). _(The first reply to this item referred to the frontend; clarified with the user on 2026-12-06.)_
5. **TD-10:** is serving the original file (no transcoding) acceptable for the challenge? **Answer:** yes, serving the original is acceptable.
6. **Frontend:** confirm that the complementary frontend document will consume TD-03/11/12/13 as decided here. **Answer:** yes. The user also stated that changing anything in the frontend is not an option.

## Notes

- **Not verified in this research:** `tsc --noEmit` with an ESM-only import from the CJS project; MinIO presigned `UploadPart` and `ETag` exposure on the chosen image; community-image pullability; AIStor license applicability; RabbitMQ package versions. **Verified after the TD-02 decision:** `pg-boss@11.1.2` is CommonJS, has no heartbeat, and exposes a custom `db` adapter. **Still unverified for 11.1.2:** `tsc --noEmit` and the custom TypeORM adapter (spike before `plan-build`); the `heartbeat` item for 10.x is moot.
- **Scratch work** for EF-6 ran in a throwaway container with a scratch project outside the repository; nothing in the repository other than this document was created or changed.
- Divergences found in the earlier diagnostic that directly affect Phase 03 (not fixed here, to respect the one-scope-at-a-time rule): shared dev/test database and hard-coded cleanup lists (PF-8), global throttler vs AuthModule wording, missing `dev` branch, missing `context7` MCP (PF-13).

## Sources

- AWS S3 limits and multipart: https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html · https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html · https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-upload-object.html · https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html · https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html
- MinIO status: https://github.com/minio/minio (README notice; GitHub API `archived: true`) · https://github.com/minio/mc (archived) · https://github.com/minio/minio-js · AIStor free-tier agreement: https://www.min.io/legal/aistor-free-agreement · AIStor container install: https://docs.min.io/aistor/installation/container/install/ · lifecycle/CORS/stale uploads: https://docs.min.io/aistor/administration/object-lifecycle-management/ · https://docs.min.io/aistor/administration/cors-configuration/ · https://docs.min.io/aistor/operations/troubleshoot-system-path-growth/ · bucket notifications: https://docs.min.io/community/minio-object-store/administration/monitoring/bucket-notifications.html
- pg-boss: https://github.com/timgit/pg-boss (README, `docs/api/queues.md`, `docs/api/workers.md`) · npm registry metadata (`registry.npmjs.org/pg-boss`).
- BullMQ: https://docs.bullmq.io/guide/going-to-production · https://docs.bullmq.io/guide/postgresql · NestJS queues: https://docs.nestjs.com/techniques/queues · npm registry metadata for `bullmq`, `@nestjs/bullmq`.
- FFmpeg: https://ffmpeg.org/ffmpeg-protocols.html · https://ffmpeg.org/ffmpeg-formats.html · `fluent-ffmpeg` deprecation: https://www.npmjs.com/package/fluent-ffmpeg
- tus: https://github.com/tus/tusd · https://github.com/tus/tus-node-server
- Repository evidence: files cited inline (`nestjs-project/*`, `docs/project-plan.md`, `docs/diagrams/software-arch.mermaid`, `next-frontend/CLAUDE.md`).
