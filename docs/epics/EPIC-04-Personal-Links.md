# EPIC-04 — Personal Links & QR Sharing

**Status:** To do  
**Priority:** MVP  
**Scope:** Demo MVP, F1–F7 as applicable

## Goal

Give every owner a unique easy-to-share address and QR code for their card.

## Outcome / definition of success

The sample `/#/priya` route, copied URL and QR all open the same published card.

## User stories

| Story | Title | Priority | Status |
|---|---|---|---|
| [MZ-010](../stories/EPIC-04/MZ-010.md) | Resolve unique personal handles | P0 | To do |
| [MZ-011](../stories/EPIC-04/MZ-011.md) | Copy link and show QR code | P0 | To do |

## Acceptance / delivery rules

- Implement and verify every linked story's acceptance criteria.
- Follow [`01-PRD.md`](../01-PRD.md) and [`02-SYSTEM-ARCHITECTURE.md`](../02-SYSTEM-ARCHITECTURE.md).
- Add relevant validation, authorization, error-handling and automated tests.
- Update [`STORY_TRACKER.md`](../STORY_TRACKER.md) when each story is started, blocked or completed.

## Explicitly out of scope

Production path-based routes such as `/priya` require server rewrites and are a later deployment decision.

## Exit gate

Document test evidence and outstanding limitations for each story. No story is marked Done based only on UI appearance.
