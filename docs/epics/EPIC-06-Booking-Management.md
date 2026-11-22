# EPIC-06 — Booking Management & Calendar Exports

**Status:** To do  
**Priority:** MVP  
**Scope:** Demo MVP, F1–F7 as applicable

## Goal

Make meeting booking reliable, prevent races, enable secure cancellation, and provide .ics exports.

## Outcome / definition of success

Parallel overlapping bookings cannot both succeed; a conflicting booking receives HTTP 409.

## User stories

| Story | Title | Priority | Status |
|---|---|---|---|
| [MZ-015](../stories/EPIC-06/MZ-015.md) | Create a booking | P0 | To do |
| [MZ-016](../stories/EPIC-06/MZ-016.md) | Prevent double booking under concurrency | P0 | To do |
| [MZ-017](../stories/EPIC-06/MZ-017.md) | Provide `.ics` calendar invitation | P0 | To do |
| [MZ-018](../stories/EPIC-06/MZ-018.md) | Cancel booking securely | P0 | To do |
| [MZ-024](../stories/EPIC-06/MZ-024.md) | Owner booking list | P0 | To do |

## Acceptance / delivery rules

- Implement and verify every linked story's acceptance criteria.
- Follow [`01-PRD.md`](../01-PRD.md) and [`02-SYSTEM-ARCHITECTURE.md`](../02-SYSTEM-ARCHITECTURE.md).
- Add relevant validation, authorization, error-handling and automated tests.
- Update [`STORY_TRACKER.md`](../STORY_TRACKER.md) when each story is started, blocked or completed.

## Explicitly out of scope

No paid bookings, self-service rescheduling or external calendar write access.

## Exit gate

Document test evidence and outstanding limitations for each story. No story is marked Done based only on UI appearance.
