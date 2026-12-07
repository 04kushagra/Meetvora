# EPIC-06 — Booking Management & Calendar Exports

**Status:** Done

**Priority:** MVP + post-MVP extension

**Scope:** Demo MVP, F1–F7 as applicable

## Goal

Make meeting booking reliable, prevent races, enable secure cancellation and rescheduling, and provide .ics exports.

## Outcome / definition of success

Parallel overlapping bookings cannot both succeed; a conflicting booking receives HTTP 409. Visitors can securely move a confirmed booking to another valid slot.

## User stories

| Story | Title | Priority | Status |
|---|---|---|---|
| [MZ-015](../stories/EPIC-06/MZ-015.md) | Create a booking | P0 | Done |
| [MZ-016](../stories/EPIC-06/MZ-016.md) | Prevent double booking under concurrency | P0 | Done |
| [MZ-017](../stories/EPIC-06/MZ-017.md) | Provide `.ics` calendar invitation | P0 | Done |
| [MZ-018](../stories/EPIC-06/MZ-018.md) | Cancel booking securely | P0 | Done |
| [MZ-024](../stories/EPIC-06/MZ-024.md) | Owner booking list | P0 | Done |
| [MZ-032](../stories/EPIC-06/MZ-032.md) | Visitor self-service rescheduling | P1 | Done |

## Acceptance / delivery rules

- Implement and verify every linked story's acceptance criteria.
- Follow [`01-PRD.md`](../01-PRD.md) and [`02-SYSTEM-ARCHITECTURE.md`](../02-SYSTEM-ARCHITECTURE.md).
- Add relevant validation, authorization, error-handling and automated tests.
- Update [`STORY_TRACKER.md`](../STORY_TRACKER.md) when each story is started, blocked or completed.

## Explicitly out of scope

No paid bookings or external calendar write access.

## Exit gate

Document test evidence and outstanding limitations for each story. No story is marked Done based only on UI appearance.
