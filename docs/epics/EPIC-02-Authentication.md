# EPIC-02 — User Authentication & Ownership

**Status:** To do  
**Priority:** MVP  
**Scope:** Demo MVP, F1–F7 as applicable

## Goal

Protect owner-specific data with demo login/logout and correctly scoped sessions.

## Outcome / definition of success

Priya can log in and log out; unauthenticated and cross-owner private access is denied.

## User stories

| Story | Title | Priority | Status |
|---|---|---|---|
| [MZ-004](../stories/EPIC-02/MZ-004.md) | Demo login and logout | P0 | To do |
| [MZ-005](../stories/EPIC-02/MZ-005.md) | Owner authorization | P0 | To do |

## Acceptance / delivery rules

- Implement and verify every linked story's acceptance criteria.
- Follow [`01-PRD.md`](../01-PRD.md) and [`02-SYSTEM-ARCHITECTURE.md`](../02-SYSTEM-ARCHITECTURE.md).
- Add relevant validation, authorization, error-handling and automated tests.
- Update [`STORY_TRACKER.md`](../STORY_TRACKER.md) when each story is started, blocked or completed.

## Explicitly out of scope

No social login, SSO, identity verification, or production-grade IAM rollout.

## Exit gate

Document test evidence and outstanding limitations for each story. No story is marked Done based only on UI appearance.
