# Meetzy MVP — Phased Development & Quality Plan

This plan assumes a **new build or repository-aware adaptation**. It does not claim the listed features are missing from an existing codebase. Before writing code, map each story to what is already implemented.

## 1. Release roadmap

| Phase | Build | Stories | Exit gate |
|---|---|---|---|
| 0 — Discovery | Audit existing code, resolve product defaults, migration strategy, and design conventions | MZ-001, PRD decisions | Documented baseline; no duplicate features introduced |
| 1 — Foundation | PostgreSQL schema, seed, sessions, authorization | MZ-002–005 | Sign-in/logout and owner-only endpoint tests pass |
| 2 — Digital identity | Card editor, links, themes, public routes, QR, vCard | MZ-006–011 | Priya card can be edited, publicly viewed, shared, and saved |
| 3 — Scheduling | Availability, meeting types, slot generator, bookings, conflict constraint, .ics, cancellation | MZ-012–018 | Concurrency test proves only one overlapping confirmed booking |
| 4 — Lead insights | Email-deduped leads, analytics events and dashboard aggregates | MZ-019–022 | Booking updates a lead; anonymous views remain events |
| 5 — Dashboard and communications | Booking list, navigation, UI states, bell, email simulation | MZ-023–027 | Owner sees full cross-feature demo journey; simulated label clear |
| 6 — Hardening and release | Validation, security checks, unit/integration/E2E, docs, demo review | MZ-028–030 | PRD UAT passes; setup is reproducible |

**Sequence principle:** Build the booking correctness path before polished analytics or visual extras. Keep UI vertical slices usable after each phase.

## 2. Recommended sprint/task rhythm

For **each** story:

1. Read PRD feature requirements and acceptance criteria in `04-PRODUCT-BACKLOG.md` and the corresponding `docs/stories/EPIC-XX/MZ-XXX.md`.
2. Inspect existing code and related tests; document what already exists.
3. Draft a concise implementation plan and impacted files; obtain approval before modifying code if using the Codex workflow below.
4. Add/modify DB migrations (if needed), then API, then UI; preserve existing patterns.
5. Add unit/integration tests alongside feature; run targeted tests, lint and typecheck.
6. Record implementation notes, tradeoffs, test outcomes and any known gaps.
7. Mark story complete **only when** every acceptance criterion is evidenced.

Suggested per-story notes:

```text
docs/story-execution/MZ-015/
├── implementation-plan.md
├── activity-log.md
├── technical-decisions.md
├── test-report.md
└── completion-summary.md
```

## 3. Minimum quality gates

| Gate | Checks |
|---|---|
| Build | Frontend and API compile; lint and typecheck pass |
| Auth | No access to `/me` routes without valid session; ownership isolated |
| Scheduling | UTC conversions, date rollover, allowed windows, durations, booking horizon |
| Race safety | Concurrent overlap requests produce one success and one 409 or deterministic conflict |
| Data | Repeated same-email booking creates one lead per owner; no anonymous lead inflation |
| Communication | New booking/lead/cancellation creates expected notification and simulated email exactly once |
| Privacy | No secrets in analytics, API responses or logs; fake seeded identities |
| UX | Mobile public card, share/QR, 409 retry path, keyboard booking form |

## 4. Representative test cases

**Unit**
- Availability window `09:00–10:00`, 45-minute type, 15-minute grid ⇒ valid starts `09:00`, `09:15`; `09:30` invalid.
- Host Asia/Kolkata, visitor America/New_York ⇒ slot represents same UTC instant despite different local time.
- Non-IST DST transition date ⇒ no nonexistent local time is presented.
- Lead emails `AARAV@EXAMPLE.COM` and ` aarav@example.com ` normalize to one owner lead.

**Integration**
- Same host: concurrent POSTs with overlapping intervals ⇒ exactly one confirmed booking.
- Two different hosts: overlapping UTC intervals permitted.
- Booking ends exactly when next starts ⇒ permitted when no buffer policy exists.
- Cancel confirmed booking ⇒ corresponding interval becomes bookable.
- Missing session ⇒ 401; cross-owner item reference ⇒ 404/403 consistently.

**End-to-end**
- Owner logs in → edits card → sets hours → shares link → visitor views card → opens booking → selects type/slot → confirms → downloads ICS → owner sees booking, deduplicated lead, analytics event, notification and simulated email.

## 5. Demo script for reviewers

1. Open the seeded Priya account dashboard; show card editor, eight themes, and reordered social links.
2. Open the public card from copied link/QR in an incognito view.
3. Change visitor timezone and compare displayed slot with host IST.
4. Book a 30- or 45-minute slot with fictitious prospect info.
5. Download and inspect the `.ics` invite.
6. Open Priya dashboard: booking present, lead created, `booking_created` analytics incremented, notification appears, email record labeled `Simulated — not delivered`.
7. Attempt same time again and show HTTP 409/user-friendly unavailable message.
8. Cancel first booking using secure flow; show cancellation notification/email log and reopened availability.

## 6. Definition of Done (story level)

- Feature matches user story and explicit acceptance criteria.
- Input validation and authorization are implemented.
- Booking-related writes are transactionally safe; all race-sensitive operations tested.
- Tests pass locally and documented test report states commands/outcomes.
- Existing functionality not regressed (run related smoke tests).
- Readme/API/docs updated if interface or user behavior changes.
- No unresolved high-severity defect; known limitations recorded.

## 7. Scope management and decisions before implementation

Decide: meeting slot interval, booking horizon, minimum notice, cancellation cutoff, which eight theme visuals to use, the exact anonymous-view uniqueness rule, and whether card-save means `.vcf` only. The PRD proposes defaults; do not silently assume they are final.

**Next milestone:** complete Phase 0 repository audit, then implement/verify MZ-001–005 before building the public-card experience.
