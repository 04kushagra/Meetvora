# EPIC-05 — Availability & Slot Generation

**Status:** Done

**Priority:** MVP + post-MVP extension

**Scope:** Demo MVP, F1–F7 as applicable

## Goal

Configure weekly windows, booking limits and generate valid, timezone-aware meeting slots.

## Outcome / definition of success

30-, 45-, and 60-minute meetings fit availability and correctly convert between IST and visitor timezones; owner buffers, minimum notice and the booking horizon are enforced consistently.

## User stories

| Story | Title | Priority | Status |
|---|---|---|---|
| [MZ-012](../stories/EPIC-05/MZ-012.md) | Weekly availability editor | P0 | Done |
| [MZ-013](../stories/EPIC-05/MZ-013.md) | Meeting types 30/45/60 | P0 | Done |
| [MZ-014](../stories/EPIC-05/MZ-014.md) | Generate timezone-correct slots | P0 | Done |
| [MZ-031](../stories/EPIC-05/MZ-031.md) | Configurable booking buffers and limits | P1 | Done |

## Acceptance / delivery rules

- Implement and verify every linked story's acceptance criteria.
- Follow [`01-PRD.md`](../01-PRD.md) and [`02-SYSTEM-ARCHITECTURE.md`](../02-SYSTEM-ARCHITECTURE.md).
- Add relevant validation, authorization, error-handling and automated tests.
- Update [`STORY_TRACKER.md`](../STORY_TRACKER.md) when each story is started, blocked or completed.

## Explicitly out of scope

No Google/Outlook calendar integration; only Meetzy confirmed bookings are conflict-checked.

## Exit gate

Document test evidence and outstanding limitations for each story. No story is marked Done based only on UI appearance.
