# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

StreamTube — a video sharing platform (YouTube-like). Users can upload, manage, and publish videos. Anonymous users can watch freely; social features (comments, subscriptions, likes) require authentication.

More info in the project overview: [docs/project-plan.md](docs/project-plan.md) (written in Portuguese; 7 phases — Phases 01 and 02 are done, backend + frontend; the backend of Phase 03, upload/processing, is implemented, its frontend is not; Phase 04 onward — video management, watch page, social, home/search — is not started).

## Repository Structure

Monorepo with two independently-dockerized subprojects. **Each has its own `CLAUDE.md` with its commands, test conventions, and environment rules — read it before working there.**

- `nestjs-project/` — Backend API (NestJS 11, TypeORM, PostgreSQL 17, Mailpit, MinIO) and the video worker, a second entrypoint of the same project. Modules today: `auth`, `users`, `channels`, `mail`, `videos`, `storage`, `queue`, `media`, `worker`.
- `next-frontend/` — Next.js 16 (App Router, React 19, Tailwind v4, shadcn/ui). Auth screens only so far.
- `docs/` — project plan, per-phase/per-task planning artifacts, technical decisions, diagrams.
- `.claude/` — rules (path-scoped, auto-load when you edit matching files), skills, and sub-agents. The rules in `.claude/rules/` are binding; skim the ones matching the files you touch.
- `scripts/sync-openapi.sh` — copies `nestjs-project/openapi.json` to `next-frontend/openapi.json` (run on the host).
- `FC Tube*.fig`, `whiteboard.svg` — Figma design system sources and whiteboard (large binaries; don't read them).

## Architecture (C4 Container Diagram)

See `docs/diagrams/software-arch.mermaid` for the full diagram. Key containers:

- **Frontend** (Next.js) → calls API via REST, streams from Object Storage
- **API** (Nest.js) → business rules, auth, reads/writes DB, signs storage URLs, publishes jobs to queue, sends emails
- **Video Worker** (FFmpeg) → separate process (`nestjs-project/src/worker/main.ts`); consumes jobs from queue, processes videos, updates DB and storage
- **Database** (PostgreSQL) → users, channels, videos, comments, likes
- **Object Storage** (S3/MinIO) → video files and thumbnails
- **Message Queue** (pg-boss, in the same PostgreSQL) → video processing job queue
- **Email Service** (SMTP; Mailpit locally, UI on :8025) → account confirmation and password recovery

### Cross-project contracts (the parts that span both subprojects)

- **BFF model.** The browser never calls the NestJS API. All browser traffic goes to same-origin Route Handlers in `next-frontend/app/api/**`, which proxy server-side via a typed `openapi-fetch` client (`lib/api/upstream.ts`). The upstream URL (`API_URL`) is server-only; never introduce a `NEXT_PUBLIC_*` backend URL.
- **OpenAPI is the single source of truth for wire shapes.** Chain: backend `npm run openapi:export` → `nestjs-project/openapi.json` → `scripts/sync-openapi.sh` → `next-frontend/openapi.json` → `npm run openapi:types` → `lib/api/types.gen.ts` (generated, never hand-edit). After changing any backend controller/DTO, regenerate and sync, otherwise frontend types drift. No DTO is hand-duplicated on the frontend. Two known gaps, to solve before the Phase 03 frontend: the video endpoints are exported but not yet synced to the frontend, and request DTOs are exported without properties, because the export runs without the Swagger plugin.
- **Auth.** Backend: JWT access + refresh-token rotation with token families and a grace window; `JwtAuthGuard` and `ThrottlerGuard` are global `APP_GUARD`s, so every endpoint is protected unless marked `@Public()`; every signed token needs a unique `jti` (details in `.claude/rules/auth-jwt.md`). Frontend: tokens live in an `iron-session` cookie (`lib/auth/session.ts`), refreshed server-side with a single-flight promise (`lib/auth/refresh.ts`).
- **Error contract.** Backend services throw `DomainException` subclasses (`errorCode` + `httpStatus`), mapped to a common error envelope by global exception filters; the BFF translates these via `lib/auth/error-mapping.ts`.
- **Video files never go through the API or the BFF.** Clients upload parts to and read from storage with presigned URLs. A video changes to `uploaded` and its job is queued in one DB transaction (`queue/typeorm-db.adapter.ts`); every status change is a conditional `UPDATE`, so repeated jobs and requests are safe.
- **Database schema** is migration-only (`synchronize: false`). Never edit an already-run migration — create a new one.

## Common Commands

Everything runs **inside the containers** except where noted; the full command lists (including test layers, migrations, seeds) are in each subproject's `CLAUDE.md` and README. The two stacks are separate Compose projects — bring up the backend first, run migrations, then the frontend.

```bash
# Backend (from nestjs-project/)
docker compose up -d                                          # api + worker + db + mailpit + minio (needs minio.license, see its README)
docker compose exec nestjs-api npm run migration:run          # required on first run
docker compose exec nestjs-api npm test -- path/to/file.spec.ts   # single unit/integration test
docker compose exec nestjs-api npm test -- --runInBand        # full unit + integration (shared test DB: always in band)
docker compose exec nestjs-api npm run test:e2e               # supertest e2e
docker compose exec nestjs-api npx tsc --noEmit && docker compose exec nestjs-api npm run lint

# Frontend (from next-frontend/)
docker compose up -d
docker compose exec next-frontend npm test -- path/to/file.test.ts   # Vitest (unit + MSW integration)
docker compose exec next-frontend npx tsc --noEmit && docker compose exec next-frontend npm run lint
npx playwright test tests/foo.e2e-spec.ts                     # E2E runs on the HOST; needs dev server up with MSW_ENABLED=true
```

Do not start the app servers (`start:dev`, `start:worker:dev`, `npm run dev`) unless the user explicitly asks to run the app; "start the environment" means containers only. Long-running commands must go to the background.

### Test suffixes (different per subproject)

| | Unit | Integration | E2E |
|---|---|---|---|
| `nestjs-project` (Jest) | `*.spec.ts` | `*.integration-spec.ts` (real DB) | `*.e2e-spec.ts` in `test/` |
| `next-frontend` (Vitest/Playwright) | `*.test.ts(x)` | `*.integration.test.ts(x)` (route handlers + MSW) | `*.e2e-spec.ts` in `tests/` |

Frontend tests never hit the real NestJS API: MSW fakes it (in Vitest via `mocks/setup.ts`; in E2E via server-side MSW started from `instrumentation.ts`). E2E specs must not use `page.route()`.

## Planning & Implementation Workflow (skills in `.claude/skills/`)

Work in this repo is driven by a documented pipeline; artifacts live under `docs/` and each stage skill aborts with the next command if a precondition is missing:

`/research` → `docs/decisions/technical-decisions-{slug}.md` → `/plan-context` → `/plan-validate` ⇄ `/plan-resolve` → `/plan-build` → (`/plan-test-specs`) → `/implement` (consumes `docs/phases/phase-NN-{slug}/` or `docs/tasks/task-{slug}/`). `/decide` handles free-text decision changes against existing decisions; `/screen-inventory` precedes planning for frontend work (Figma → component inventory). The plan document is the contract: `/implement` follows it SI by SI and does not make technical decisions. See `docs/diagrams/skills-workflow.mermaid` and `.claude/skills/plan-pipeline/SKILL.md`.

Figma-driven UI work follows the rules at the bottom of `next-frontend/CLAUDE.md`; design tokens live only in `next-frontend/app/globals.css` (no `tailwind.config.js`).

`_claude-sessions/` holds exported transcripts of past sessions — reference only.

## Docker Networking

This project runs entirely in Docker containers. When configuring connections between services (database, cache, queue, etc.), **always use the Docker Compose service name** as the host — never `localhost` or `127.0.0.1`.

Inside a container, `localhost` refers to the container itself, not the host machine or other containers. Services communicate through the Docker Compose network using their service names (e.g., `db`, `nestjs-api`).

- **Correct:** `DB_HOST=db` (the Compose service name)
- **Wrong:** `DB_HOST=localhost`

This applies to all environment variables, configuration files, and code that references service hosts.

The one exception: the frontend and backend are separate Compose projects, so the frontend reaches the API via `host.docker.internal:3000` (`API_URL` in `next-frontend/.env.local`, `extra_hosts` in its compose file) until the stacks are unified.

## Working Principles

- **Single Responsibility:** each module, service, and function should have a clear, focused responsibility. Re-evaluate adherence at every step — when a module starts owning logic or entities that are not its own (e.g., a service creating an entity from another domain), extract it immediately into the proper module instead of deferring to a later corrective task.
- **Type Safety:** Strict TypeScript usage across all layers.
- **Testing:** Strong emphasis on pyramid testing at all levels to ensure reliability and maintainability.
- **Code Quality:** Use ESLint and Prettier for consistent code style. Code reviews should focus on readability, maintainability, and adherence to best practices.
- **Documentation:** Comprehensive docs for architecture, setup, and troubleshooting in `docs/`.

## Definition of Done (Technical)

A change is only considered complete when **all** of the following pass:

1. The relevant test suite passes (unit + integration + e2e affected by the change).
2. The full test suite passes before finishing the task.
3. TypeScript compiles cleanly: `npx tsc --noEmit` exits with code 0. Compilation errors must never be left as debt for future tasks.
4. Lint passes: `npm run lint`.

If any of these fails, the task is not done — fix the underlying issue before declaring completion.

## Git Conventions

- **Main branch:** `main` — committing directly to it is allowed in this project
- **Branches:** optional; when one is useful, start it from `main`, merge it back into `main`, and name it `feature/*`, `bugfix/*`, `hotfix/*` or `docs/*`
- **Commits:** short, descriptive messages focused on the "why" of the change

## Testing Policy

Every change must be tested. During development, run only the tests related to the modified code. Before finishing, always run the full test suite to ensure nothing is broken.

## Scope Limits

- Work on **one feature, fix, or refactoring at a time** — do not mix scopes
- Do not include cosmetic changes (formatting, renaming) alongside functional changes
- If something out of scope comes up during work, note it as a separate task instead of acting on it
- Focus on the defined scope for each task to ensure clarity and maintainability of the codebase.
- If you identify a necessary change that is out of scope, create a new issue or task for it instead of including it in the current work.

## Agent Skill Usage

When working on any task (planning, implementing, debugging, refactoring, 
reviewing, etc.), decompose the request into its underlying subtasks and 
concerns, then identify which available skills match any of them and activate 
those skills.

## Library Documentation Lookup

Before implementing any feature, you MUST use the **context7** MCP tool to look up the relevant library APIs and official documentation.

Always:

- Check the installed library version in the project manifest
- Retrieve the corresponding documentation using context7
- Cross-reference APIs to avoid deprecated or incompatible patterns
- Follow the official documentation over training data

Skip documentation lookup only for trivial operations such as:

- Variable declarations
- Basic control flow
- Simple CRUD using established project patterns

If a library is involved and there is uncertainty, documentation lookup is mandatory.
If the documentation returned does not match the installed version, flag the discrepancy before proceeding.
