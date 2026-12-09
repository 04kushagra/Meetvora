# Meetzy MVP — Product Backlog

**Version:** 1.4 — all MVP stories plus MZ-031/MZ-032 scheduling extensions and MZ-033 deployment readiness delivered (2026-12-09)

**Scope:** Demo-only MVP  
**Source of truth:** Detailed story files under [`docs/stories/`](stories/); this page is the overview.

**Statuses:** To do → Ready → In Progress → In Review → Done (or Blocked). Every story below is **Done**; verification evidence is recorded in [`STORY_TRACKER.md`](STORY_TRACKER.md) and [`UAT-CHECKLIST.md`](UAT-CHECKLIST.md).

**Scope boundaries:** No Razorpay/payments, real outbound SMTP, external calendar sync, full CRM integration, event badge scanning, company directory or enterprise team management.

## EPIC summary

| EPIC | Name | Stories | Status |
|---|---|---|---|
| [EPIC-01](epics/EPIC-01-Foundation.md) | Project Foundation & Dashboard Shell | 4 | Done |
| [EPIC-02](epics/EPIC-02-Authentication.md) | User Authentication & Ownership | 2 | Done |
| [EPIC-03](epics/EPIC-03-Digital-Cards.md) | Digital Business Cards | 4 | Done |
| [EPIC-04](epics/EPIC-04-Personal-Links.md) | Personal Links & QR Sharing | 2 | Done |
| [EPIC-05](epics/EPIC-05-Scheduling.md) | Availability & Slot Generation | 4 | Done |
| [EPIC-06](epics/EPIC-06-Booking-Management.md) | Booking Management & Calendar Exports | 6 | Done |
| [EPIC-07](epics/EPIC-07-Lead-Capture.md) | Lead Capture & Management | 2 | Done |
| [EPIC-08](epics/EPIC-08-Analytics.md) | Engagement Analytics | 2 | Done |
| [EPIC-09](epics/EPIC-09-Notifications.md) | Notifications & Simulated Emails | 2 | Done |
| [EPIC-10](epics/EPIC-10-Testing-Release.md) | Quality Assurance & Demo Release | 5 | Done |

## Prioritized user stories

### [EPIC-01 — Project Foundation & Dashboard Shell](epics/EPIC-01-Foundation.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-001](stories/EPIC-01/MZ-001.md) | Establish repository structure | P0 | none | Done |
| [MZ-002](stories/EPIC-01/MZ-002.md) | Install database and migration pipeline | P0 | MZ-001 | Done |
| [MZ-003](stories/EPIC-01/MZ-003.md) | Seed Priya demo data | P0 | MZ-002 | Done |
| [MZ-023](stories/EPIC-01/MZ-023.md) | Dashboard navigation and overview | P0 | MZ-004, core endpoint shells | Done |

### [EPIC-02 — User Authentication & Ownership](epics/EPIC-02-Authentication.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-004](stories/EPIC-02/MZ-004.md) | Demo login and logout | P0 | MZ-002 | Done |
| [MZ-005](stories/EPIC-02/MZ-005.md) | Owner authorization | P0 | MZ-004 | Done |

### [EPIC-03 — Digital Business Cards](epics/EPIC-03-Digital-Cards.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-006](stories/EPIC-03/MZ-006.md) | Edit card details | P0 | MZ-004, MZ-002 | Done |
| [MZ-007](stories/EPIC-03/MZ-007.md) | Manage and reorder social links | P0 | MZ-006 | Done |
| [MZ-008](stories/EPIC-03/MZ-008.md) | Select eight card themes | P0 | MZ-006 | Done |
| [MZ-009](stories/EPIC-03/MZ-009.md) | Public card and contact save | P0 | MZ-006–008 | Done |

### [EPIC-04 — Personal Links & QR Sharing](epics/EPIC-04-Personal-Links.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-010](stories/EPIC-04/MZ-010.md) | Resolve unique personal handles | P0 | MZ-009 | Done |
| [MZ-011](stories/EPIC-04/MZ-011.md) | Copy link and show QR code | P0 | MZ-010 | Done |

### [EPIC-05 — Availability & Slot Generation](epics/EPIC-05-Scheduling.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-012](stories/EPIC-05/MZ-012.md) | Weekly availability editor | P0 | MZ-004, MZ-002 | Done |
| [MZ-013](stories/EPIC-05/MZ-013.md) | Meeting types 30/45/60 | P0 | MZ-002, MZ-004 | Done |
| [MZ-014](stories/EPIC-05/MZ-014.md) | Generate timezone-correct slots | P0 | MZ-012, MZ-013 | Done |
| [MZ-031](stories/EPIC-05/MZ-031.md) | Configurable booking buffers and limits | P1 | MZ-014, MZ-015 | Done |

### [EPIC-06 — Booking Management & Calendar Exports](epics/EPIC-06-Booking-Management.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-015](stories/EPIC-06/MZ-015.md) | Create a booking | P0 | MZ-014, MZ-002 | Done |
| [MZ-016](stories/EPIC-06/MZ-016.md) | Prevent double booking under concurrency | P0 | MZ-015 | Done |
| [MZ-017](stories/EPIC-06/MZ-017.md) | Provide `.ics` calendar invitation | P0 | MZ-015 | Done |
| [MZ-018](stories/EPIC-06/MZ-018.md) | Cancel booking securely | P0 | MZ-015, MZ-016 | Done |
| [MZ-024](stories/EPIC-06/MZ-024.md) | Owner booking list | P0 | MZ-015, MZ-005 | Done |
| [MZ-032](stories/EPIC-06/MZ-032.md) | Visitor self-service rescheduling | P1 | MZ-015, MZ-018 | Done |

### [EPIC-07 — Lead Capture & Management](epics/EPIC-07-Lead-Capture.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-019](stories/EPIC-07/MZ-019.md) | Upsert lead from booking | P0 | MZ-015 | Done |
| [MZ-020](stories/EPIC-07/MZ-020.md) | View captured leads | P0 | MZ-019, MZ-005 | Done |

### [EPIC-08 — Engagement Analytics](epics/EPIC-08-Analytics.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-021](stories/EPIC-08/MZ-021.md) | Capture card and link events | P0 | MZ-009, MZ-015 | Done |
| [MZ-022](stories/EPIC-08/MZ-022.md) | Analytics aggregates and funnel | P0 | MZ-021, MZ-005 | Done |

### [EPIC-09 — Notifications & Simulated Emails](epics/EPIC-09-Notifications.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-026](stories/EPIC-09/MZ-026.md) | Owner notification bell | P0 | MZ-015, MZ-018, MZ-019 | Done |
| [MZ-027](stories/EPIC-09/MZ-027.md) | Simulated email records | P0 | MZ-015, MZ-018, MZ-019 | Done |

### [EPIC-10 — Quality Assurance & Demo Release](epics/EPIC-10-Testing-Release.md)

| ID | User story | Priority | Depends on | Status |
|---|---|---|---|---|
| [MZ-025](stories/EPIC-10/MZ-025.md) | UI loading/error/empty states | P0 | MZ-023, core feature screens | Done |
| [MZ-028](stories/EPIC-10/MZ-028.md) | API input validation and secure defaults | P0 | API implementation | Done |
| [MZ-029](stories/EPIC-10/MZ-029.md) | Automated critical path tests | P0 | MZ-004–027 | Done |
| [MZ-030](stories/EPIC-10/MZ-030.md) | Demo release checklist and documentation | P0 | MZ-029 | Done |
| [MZ-033](stories/EPIC-10/MZ-033.md) | Deployment readiness and CI | P1 | MZ-030 | Done |

## Feature traceability

| MVP feature | User stories |
|---|---|
| F1 Digital card | MZ-006–009 |
| F2 Unique links & QR | MZ-010–011 |
| F3 Scheduling | MZ-012–018 (plus booking list MZ-024 and extensions MZ-031–032) |
| F4 Leads | MZ-019–020 |
| F5 Analytics | MZ-021–022 |
| F6 Dashboard | MZ-023–025 plus feature screens |
| F7 Notifications & email log | MZ-026–027 |
| Deployment readiness | MZ-033 (Docker Compose, health probes, CI, runbook) |
| Demo auth & foundation | MZ-001–005 |
| QA & release | MZ-028–030 |

## Later (not part of this MVP)

- **MZ-033** — Google/Outlook calendar busy-time sync.
- **MZ-034** — CRM integration and event badge scanning.
- **MZ-035** — Team directory and shared branding.

These are proposals, not committed work or completed functionality. MZ-031 (booking buffers/limits) and MZ-032 (self-service rescheduling) were delivered as post-MVP extensions and are now tracked as Done above.
