# EPIC-10 — Quality Assurance & Demo Release

**Status:** Done

**Priority:** MVP + deployment extension

**Scope:** Demo MVP, F1–F7 as applicable

## Goal

Ensure the MVP is secure enough for a demo, testable, accessible, reproducible and packageable for a self-hosted deployment.

## Outcome / definition of success

Core end-to-end flow and concurrency tests pass; public and private pages handle errors and empty states; the Docker Compose stack starts with health-gated migrations and CI verifies the same paths.

## User stories

| Story | Title | Priority | Status |
|---|---|---|---|
| [MZ-025](../stories/EPIC-10/MZ-025.md) | UI loading/error/empty states | P0 | Done |
| [MZ-028](../stories/EPIC-10/MZ-028.md) | API input validation and secure defaults | P0 | Done |
| [MZ-029](../stories/EPIC-10/MZ-029.md) | Automated critical path tests | P0 | Done |
| [MZ-030](../stories/EPIC-10/MZ-030.md) | Demo release checklist and documentation | P0 | Done |
| [MZ-033](../stories/EPIC-10/MZ-033.md) | Deployment readiness and CI | P1 | Done |

## Acceptance / delivery rules

- Implement and verify every linked story's acceptance criteria.
- Follow [`01-PRD.md`](../01-PRD.md) and [`02-SYSTEM-ARCHITECTURE.md`](../02-SYSTEM-ARCHITECTURE.md).
- Add relevant validation, authorization, error-handling and automated tests.
- Update [`STORY_TRACKER.md`](../STORY_TRACKER.md) when each story is started, blocked or completed.

## Explicitly out of scope

No payments, production service guarantees or unsupported enterprise features.

## Exit gate

Document test evidence and outstanding limitations for each story. No story is marked Done based only on UI appearance.
