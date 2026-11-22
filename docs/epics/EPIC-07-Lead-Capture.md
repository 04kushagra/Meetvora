# EPIC-07 — Lead Capture & Management

**Status:** To do  
**Priority:** MVP  
**Scope:** Demo MVP, F1–F7 as applicable

## Goal

Turn consented/identified visitors into deduplicated owner-visible leads.

## Outcome / definition of success

Bookings with the same normalized email create one owner-scoped lead; anonymous views are never fabricated as contacts.

## User stories

| Story | Title | Priority | Status |
|---|---|---|---|
| [MZ-019](../stories/EPIC-07/MZ-019.md) | Upsert lead from booking | P0 | To do |
| [MZ-020](../stories/EPIC-07/MZ-020.md) | View captured leads | P0 | To do |

## Acceptance / delivery rules

- Implement and verify every linked story's acceptance criteria.
- Follow [`01-PRD.md`](../01-PRD.md) and [`02-SYSTEM-ARCHITECTURE.md`](../02-SYSTEM-ARCHITECTURE.md).
- Add relevant validation, authorization, error-handling and automated tests.
- Update [`STORY_TRACKER.md`](../STORY_TRACKER.md) when each story is started, blocked or completed.

## Explicitly out of scope

No CRM push, badge scanning, AI enrichment or inferred personal details.

## Exit gate

Document test evidence and outstanding limitations for each story. No story is marked Done based only on UI appearance.
