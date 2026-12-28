---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-28T19:44:34-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-28T19:44:34-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-msw-foundation.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-12-06T22:50:48-03:00"
issues:
  - id: AMB-5
    status: resolved
    summary: "Container that runs the FFmpeg-dependent test suites is undefined"
    resolved_by: "phase-03-videos/TD-07,08,17 (revisions)"
  - id: IC-1
    status: resolved
    summary: "Inherited TD-08 and FE TD-03 text in context.md predates their Revisions"
    resolved_by: "phase-02-auth/TD-08, next-frontend-config-base/TD-03 (revisions carried into context.md)"
  - id: AMB-3
    status: resolved
    summary: "Non-owner access to ready drafts is undefined until Phase 04 publishing"
    resolved_by: "phase-03-videos/TD-16 (revision)"
  - id: AMB-4
    status: resolved
    summary: "Recommendations of TD-02, 05, 07, 08 do not state the decided option"
    resolved_by: "phase-03-videos/TD-02,05,07,08 (Recommendations rewritten)"
  - id: AMB-1
    status: resolved
    summary: "Recommendation prose cites options/policies/states absent from context.md"
    resolved_by: "phase-03-videos/TD-03,06,09,10,11,12,13,14,15,16,17 (Recommendations rewritten)"
  - id: AMB-2
    status: resolved
    summary: "Cross-layer TDs need FE work, but slice excludes FE and no consumer is defined"
    resolved_by: "clarification"
  - id: ICC-1
    status: resolved
    summary: "Phase 03 throttling assumption vs inherited TD-08 (AuthModule-scoped)"
    resolved_by: "phase-02-auth/TD-08 (revision)"
  - id: ICC-2
    status: resolved
    summary: "Browser-to-MinIO presigned flow vs inherited strict-BFF/no-CORS premise"
    resolved_by: "next-frontend-config-base/TD-03 (revision)"
  - id: OQ-1
    status: resolved
    summary: "TD-01 AIStor validation (pull, license, reviewer access) still open"
    resolved_by: "phase-03-videos/TD-01 (revision)"
  - id: OQ-2
    status: resolved
    summary: "TD-16 credential model conditional on bootstrap spike"
    resolved_by: "phase-03-videos/TD-16"
  - id: OQ-3
    status: resolved
    summary: "TD-02 pg-boss 11.1.2: tsc and custom TypeORM adapter not verified"
    resolved_by: "phase-03-videos/TD-02 (revision)"
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **AMB-1** _(resolved_by phase-03-videos/TD-03, 06, 09, 10, 11, 12, 13, 14, 15, 16, 17)_ — Recommendation prose not self-contained. The Recommendations were rewritten in the decisions doc (policies, lifecycle states, numeric proposals inlined; bare option letters dropped) and the context.md `## Decisions Detail` was regenerated from it.
- **AMB-2** _(resolved_by clarification)_ — Cross-layer TDs 03/11/12/13 have no frontend consumer in this slice. Clarification (user, 2026-12-06): Phase 03 is verified by API-level e2e/integration tests against real MinIO; frontend consumption is out of scope and no frontend slice is planned now.
- **ICC-1** _(resolved_by phase-02-auth/TD-08, revision)_ — Throttler scope. Revision appended to `phase-02-auth/TD-08`: the guard is a global `APP_GUARD`, so the limit applies to every endpoint; TD-16 policy 4 stands.
- **ICC-2** _(resolved_by next-frontend-config-base/TD-03, revision)_ — Browser-to-MinIO presigned flow vs strict BFF. Revision appended to `next-frontend-config-base/TD-03`: object storage is outside the BFF boundary; presigned URLs are the only browser-to-storage path.
- **OQ-1** _(resolved_by phase-03-videos/TD-01, revision)_ — AIStor validations (`docker pull`, license agreement, reviewer access) tracked as the first implementation step; failure reverts TD-01 to Option B.
- **OQ-2** _(resolved_by phase-03-videos/TD-16)_ — Credential model decided as A (shared credentials, policies 1–6); least privilege (B) is a documented follow-up.
- **OQ-3** _(resolved_by phase-03-videos/TD-02, revision)_ — `tsc --noEmit` against `pg-boss@11.1.2` and the TypeORM `db` adapter are verified in a spike at the start of implementation.
- **IC-1** _(resolved_by phase-02-auth/TD-08 and next-frontend-config-base/TD-03, revisions)_ — Inherited text predated the ICC-1/ICC-2 Revisions. Both Revisions were copied verbatim into `## Inherited Decisions Detail` of this context.md, and the TD-08 one into `docs/phases/phase-02-auth/context.md`, from which it is inherited.
- **AMB-3** _(resolved_by phase-03-videos/TD-16, revision; TD-12 and TD-13 aligned)_ — Non-owner access to `ready` drafts. User answer, 2026-12-28: while `published_at` is NULL (draft) only the owner gets playback/download URLs; once it is set and the video is `ready`, anyone, including anonymous users, may play it and any logged-in user may download it. Non-owner rules are implemented in Phase 03 and tested with `published_at` set directly in the database.
- **AMB-4** _(resolved_by phase-03-videos/TD-02, 05, 07, 08)_ — Recommendations did not state the decided option. All four were rewritten in the decisions doc and in context.md; no decision changed.
- **AMB-5** _(resolved_by phase-03-videos/TD-07, TD-08, TD-17, revisions)_ — Container that runs the FFmpeg-dependent tests. User answer, 2026-12-28: FFmpeg is installed in the development image shared by both services, so all suites run in the API container with the existing commands; "worker image only" applies to production images.
