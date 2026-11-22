# Meetzy MVP — Product Requirements Document (PRD)

**Version:** 1.0 | **Status:** Proposed for review | **Product type:** Demo B2B/professional SaaS

## 1. Vision and value proposition

**One shareable link that acts as a professional digital card and a timezone-aware meeting-booking page.** Meetzy lets an individual present their identity, share contact details, receive bookings without overlapping Meetzy appointments, capture consenting prospects, and monitor engagement from a single dashboard.

**Primary user:** an individual professional, founder, consultant, or customer-facing representative.  
**Secondary user:** a visitor/prospect who opens their public card and may book a meeting.

The first MVP is a **single-user ownership model** with a seeded demo profile, not a multi-tenant enterprise/team product.

## 2. Goals and success signals

| Goal | MVP evidence |
|---|---|
| Publish a professional card quickly | Owner can edit and share a public card with a valid link and QR code |
| Allow reliable self-service scheduling | Visitors see valid times in their timezone and can book without overlap |
| Keep contact and meeting context together | A booking creates or updates a deduplicated lead by email for that owner |
| Show tangible engagement | Owner sees card views, saves, link clicks, booking counts, and simple funnel metrics |
| Demonstrate communications | Notifications and simulated email records appear on booking/cancellation/new lead |

No financial/revenue conversion claims are implied by the MVP. Track demonstrable behaviors, not unverified ROI.

## 3. User journeys

### Owner
1. Sign in as a seeded demo user (Priya) using demo credentials provided by local environment/setup.
2. Edit headline, company, bio, phone, website, location, social links, order, and select one of eight themes.
3. Set weekly available days and time windows (host timezone defaults to `Asia/Kolkata`), and enable meeting types of 30, 45, or 60 minutes.
4. Share a personal link or QR code.
5. View bookings, identified leads, analytics, notifications, and simulated email log.

### Visitor
1. Open the owner's public card using a shared link.
2. View their identity and click social/website links, download/save a vCard, or open booking flow.
3. Select an available meeting type and a date/time shown in the visitor's selected timezone.
4. Provide name and email, confirm booking, and download an `.ics` invite.
5. Optionally cancel a booking using a secure cancellation link/token if that flow is enabled.

## 4. Functional requirements and acceptance criteria

### F1 — Digital card engine (P0)
- Public page shows photo/avatar or fallback, name, headline, company, bio, phone, website, location, and ordered custom social/profile links.
- Owner can create/update fields, add/delete custom links, drag to reorder them, and choose among **eight** defined themes.
- Card has clear share/copy/save/book actions; responsive design works at common mobile widths.
- Server validates lengths and allowed URL schemes (`https:`/`http:` for site links; `mailto:` and `tel:` where explicitly used); owner edits never mutate someone else's card.
- Card **save** means a valid `.vcf` contact download (or a clearly identified client-side save action), tracked as an event. An anonymous save is **not automatically an identifiable lead**.

### F2 — Custom per-user links (P0)
- Each owner has a unique, case-insensitive handle (e.g., `priya`).
- Demo: `/#/priya`; production intent: `https://meetzy.app/priya` after routing support.
- Reserved words such as `admin`, `api`, `login`, `dashboard`, and `settings` are unavailable as handles.
- Public card offers a copy-link button and QR code representing the same URL.
- Unknown/disabled handle returns an accessible not-found state.

### F3 — Scheduling engine (P0)
- Owner configures active weekly rules as day-of-week + local start/end windows; overlapping windows are rejected or normalized.
- Each enabled meeting type has one of the durations **30, 45, 60 minutes**.
- Host availability uses an IANA timezone (`Asia/Kolkata` by default); visitor selects/detects an IANA timezone, and slots render in that timezone.
- Slot generation honors the owner's weekly windows, meeting duration, existing confirmed Meetzy bookings, and optional future booking cutoffs.
- The server validates the requested slot again at booking time. An overlapping confirmed booking must be rejected with **HTTP 409 Conflict** even when concurrent requests race.
- Bookings are persisted as absolute UTC instants; calendar output uses unambiguous UTC timestamps.
- A valid `.ics` invite can be downloaded after booking.
- **Limitation:** external Google/Outlook commitments are not considered in MVP; do not label that as full cross-calendar conflict prevention.

### F4 — Lead capture (P0)
- A booking with email creates or updates a lead belonging to the owner; email normalization is trim + lowercase for demo purposes.
- Dedupe key is **(owner_id, normalized_email)**, never globally across unrelated owners.
- Lead records retain first-seen, last-seen, source, and latest booking association where useful.
- Owner can view identified leads. Card views, unauthenticated saves, and link clicks without submitted contact information only create **analytics events**, not fictitious leads.
- Show a short privacy notice at email submission; obtain consent where needed for marketing contact (a transactional booking email does not itself imply marketing consent).

### F5 — Analytics (P0)
- Track event types `card_view`, `card_save`, `link_click`, and `booking_created` (plus `booking_cancelled` when cancellation is supported). Only the first three may arrive from public clients; booking events must be created by the server.
- Dashboard shows totals and a basic date range filter; a view-to-booking ratio must define the denominator (e.g., bookings ÷ card views).
- An event stores owner/card context and timestamp; link-click events identify the clicked link where available.
- Anonymous engagement metrics must not silently become identifiable contact profiles.
- Basic duplicate view filtering is recommended; show distinct views only if the uniqueness definition is reliable.

### F6 — Dashboard (P0)
- After login, owner can access Card, Availability, Meeting Types, Bookings, Leads, Analytics, Notifications, and Emails.
- Dashboard summary shows upcoming confirmed bookings and headline metrics with meaningful loading, empty, and error states.
- Owner-only resources require authenticated authorization checks, not just hidden UI elements.

### F7 — Notifications + simulated email (P0)
- In-app notification feed supports `new_booking`, `booking_cancelled`, and `new_lead`; unread count updates and each item can be marked read.
- The system creates **simulated email records** for booking confirmation, booking cancellation, and new lead events; Emails tab labels them `Simulated — not delivered`.
- Email log includes recipient, subject, template/event type, created timestamp, and simulation status; never claim an SMTP delivery took place.
- Email records and notifications should not be duplicated unintentionally on repeated requests/retries.

### Demo authentication (P0)
- Seed one demo account (`Priya`) with a sample card, weekly schedule, meeting types, and realistic sample data.
- Demo session token is generated securely and stored hashed server-side or delivered via an appropriately protected, httpOnly session cookie.
- Passwords are hashed; credentials come from local seed/config instead of being embedded in repository content.
- Restrict data access by owner. Production-grade account lifecycle, SSO, MFA, and email verification are excluded from the demo.

## 5. Non-functional requirements

- **Correctness:** slot generation and overlap protection work under concurrent booking requests.
- **Timezone correctness:** UTC persistence; explicit IANA zones; correct date rollover; future-proof for DST even if owner initially uses IST.
- **Security:** input validation, authorization on all private endpoints, password hashing, session expiry, CSRF defenses if cookie auth, simple rate limiting on public booking and login routes, no secret leakage.
- **Privacy:** minimize PII collection, avoid storing raw IP unless needed and disclosed, provide basic deletion/export strategy before real-user pilot.
- **Accessibility:** keyboard-usable controls, labeled inputs, sufficient contrast, discernible QR/share alternatives.
- **Reliability:** handle repeat submissions with idempotency keys or safe dedupe where appropriate; ensure transactions roll back cleanly.
- **Observability:** structured errors, request IDs, non-sensitive logging, basic error monitoring.

## 6. Explicit non-goals for this MVP

- Payments, Razorpay, subscriptions or billing
- Real SMTP delivery and transactional email provider integration
- External calendar OAuth/sync (Google Calendar, Outlook/Microsoft Graph)
- HubSpot/Salesforce integration or CRM pipeline attribution
- Event badge/business-card OCR, AI enrichment, event ROI reports
- Company directory, shared/team calendars, enterprise RBAC
- Email signature and virtual background generation

These are future product areas, not silently included in F1–F7.

## 7. Proposed defaults — product decisions to validate

These **are recommendations, not confirmed requirements**:

| Question | Proposed demo default |
|---|---|
| Booking horizon | Next 30 days |
| Minimum notice | 2 hours |
| Slot interval | 15 minutes (only starts fitting the selected duration are shown) |
| Default timezone | Host `Asia/Kolkata`; visitor detects browser zone with manual override |
| Cancellation policy | Allow via secure token until 1 hour before start |
| Booking identity | Name + email required; note optional |
| Card save behavior | Download vCard (`.vcf`) |
| Date filters | Last 7 and 30 days, with optional custom dates |

## 8. UAT checklist

1. Published public card matches latest owner edits and selected theme.
2. Reordered custom links appear in matching order publicly.
3. QR code resolves to the same public URL as copy-link.
4. A nonexistent handle displays not-found rather than another owner's data.
5. Viewer timezone changes the displayed wall-clock time, not the underlying instant.
6. 30-, 45-, and 60-minute slots fit only within allowed windows.
7. An already booked slot cannot be booked again; response is 409.
8. Two concurrent requests for overlapping slots result in at most one confirmed booking.
9. `.ics` file imports with correct start/end UTC instants.
10. Booking same normalized email for the same owner does not create a duplicate lead.
11. Anonymous card view creates an event, not a lead.
12. A booking/cancellation creates notification and clearly simulated email record.
13. An owner cannot access another owner's private leads, booking details, or emails.
14. Mobile card, booking form, keyboard navigation, and empty states function properly.

## 9. Release acceptance (demo)

All P0 stories and UAT checks pass; seeded Priya flow is reproducible; test data is safe and fictitious; no real emails or payments occur; README includes setup, known demo limitations, and test instructions.
