# CLAUDE.md — Emtel Repair & Device Loan Management Portal (RMS)

This file is read automatically by Claude Code at the start of every session. It is the single source of truth for project context, conventions, and guardrails. Specs live in `/docs` — read the relevant doc before implementing any feature.

## What we are building

An enterprise-grade, web-based **Repair & Device Loan Management Portal** for Emtel Ltd (telecom operator, Mauritius). It manages the full device repair lifecycle, warranty/out-of-warranty workflows, exchange/refund/credit-note processes, Out-of-Box Failure (OBF) handling, stock-on-loan, supplier coordination, notifications, and audit/compliance — integrated with Oracle POS (Tecnotree ecosystem), Tecnotree CLM, a DMS, and an SMS/Email gateway.

Quality bar: **Salesforce Service Cloud / ServiceNow FSM class**. This is a flagship internal product for a national operator. Never simplify a workflow to save effort; telecom-grade auditability and traceability are non-negotiable.

## Spec documents (read before coding)

| Doc | Contents |
|---|---|
| `docs/01-PRD.md` | Business requirements, repair lifecycle, all 6 use-case workflows (A–F), roles, SLAs, notification matrix |
| `docs/02-ARCHITECTURE.md` | Logical architecture, modular monolith layout, event-driven design, workflow engine, integration adapters, mock-first strategy |
| `docs/03-DATA-MODEL.md` | Full SQL Server schema (DDL), relationships, indexing, audit pattern |
| `docs/04-UIUX-SPEC.md` | Design system (tokens, typography, signature element), screen-by-screen spec, interaction patterns |
| `docs/05-BUILD-PLAN.md` | Phased implementation plan with per-phase acceptance criteria |

## Tech stack (fixed — do not substitute without asking)

- **Frontend:** React 19 + Vite + TypeScript (strict), Tailwind CSS v4, TanStack Query v5 (server state), TanStack Table (grids), Zustand (UI state only), React Router v7, Zod (shared validation), Lucide icons, Recharts (dashboards), date-fns.
- **Backend:** Node.js 22 LTS + Express 5 + TypeScript, layered as modular monolith (`modules/*`), Zod request validation, Pino structured logging, OpenAPI 3.1 generated from Zod schemas.
- **Workflow engine:** XState v5 state machines per workflow type (repair, exchange, OBF, loan) — machine definitions are the executable source of truth for status transitions. Architecture doc explains the Temporal/Camunda upgrade path; do not introduce them now.
- **Database:** SQL Server 2022. Access via `mssql` + a thin repository layer with hand-written parameterized SQL (no heavy ORM). Migrations via versioned `.sql` files in `db/migrations` run by a node migration runner.
- **Cache/locks:** Redis (ioredis) — idempotency keys, distributed locks for IMEI-level operations, work-queue counters.
- **Auth:** JWT (RS256) + refresh tokens, RBAC middleware. Designed so the identity provider can later swap to Emtel AD/Entra SSO (OIDC) without touching business code.
- **Integrations:** Adapter pattern. Every external system (Oracle POS, Tecnotree CLM, DMS, SMS/Email gateway) sits behind an interface with **two implementations: `mock` and `live`**, selected by env var. All development and demos run against mocks with realistic seeded data.
- **Testing:** Vitest (unit), Supertest (API), Playwright (E2E happy paths per workflow). State machines must have transition tests covering every guard.

## Repository layout

```
/apps
  /web          # React frontend
  /api          # Express backend
/packages
  /shared       # Zod schemas, TS types, enums, status machine definitions (shared FE/BE)
/db
  /migrations   # 0001_*.sql ... versioned, forward-only
  /seed         # realistic Mauritius/Emtel demo data (devices, IMEIs, ROs, suppliers)
/docs           # the spec documents above
/mocks          # mock POS / CLM / DMS / gateway servers (Express, in /apps/api/src/mocks or standalone)
```

## Domain rules that must never be violated

1. **One repair order = exactly one device (one IMEI).** Multi-device drop-offs create multiple ROs grouped by a `case_group_id`.
2. **Status transitions only through the state machine.** No endpoint may write `Repair_Order.status` directly. Every transition writes a `Repair_Status_History` row (who, when, from, to, reason, channel).
3. **Lifecycle statuses (canonical, revised 2026-06-11 — Emtel is NOT a repair centre):** `REPAIR_CAPTURED → DISPATCHED_TO_HO → HO_RECEIVED → UNDER_DIAGNOSIS → (UNDER_REPAIR in-house | REFERRED_TO_SC → AT_SERVICE_CENTER) → UNDER_TESTING → (REPAIRED | NOT_REPAIRED) → AWAITING_CUSTOMER_PICKUP → REPAIR_CLOSED`, plus branch states (quote/approval for OOW, exchange, OBF, loan). The shop only captures and dispatches; the HO team does the first diagnostic and either repairs minor faults in-house or refers to an external service centre (partners have no system access — HO records their updates and follows up until the unit returns). Customer collects at HO. `REPAIR_ACCEPTED` is legacy-only. Use these enum codes everywhere; UI labels map from them.
4. **IMEI is sacred.** 15 digits, Luhn-validated. Exchange flows must atomically: mark old IMEI faulty, register new IMEI, emit POS stock event, log both in the ledger. Use a Redis lock keyed on IMEI for any mutation.
5. **Append-only audit.** `Repair_Status_History`, `Stock_Ledger`, `Notification_Log`, `Audit_Event` are insert-only. No UPDATE/DELETE ever. Corrections are compensating entries.
6. **Idempotency.** All mutating endpoints accept an `Idempotency-Key` header; duplicates within 24h return the original response (Redis-backed). This mirrors Emtel's recharge-platform dedup standard.
7. **Notifications are evented.** Business code emits domain events; the notification module subscribes and renders templates (Note_01…Note_06). Corporate customers CC their account manager. Every send (and failure) is logged in `Notification_Log`.
8. **RBAC at API and UI.** Roles: Store Agent, CX Agent, Warehouse Manager, Repair Center Staff, Admin, Auditor. Auditor is strictly read-only. UI hides actions a role cannot perform; API enforces regardless.
9. **All money in cents (INT), currency MUR.** All timestamps UTC in DB (`datetime2`), rendered in Indian/Mauritius (UTC+4) in UI.
10. **No PII in logs.** Mask MSISDN (e.g. `230****1234`) and never log full ID-card numbers or document contents.

## Coding conventions

- TypeScript strict everywhere; no `any` without an inline justification comment.
- Shared Zod schemas in `/packages/shared` are the contract — FE and BE both import them. Never duplicate a type.
- API style: REST, plural nouns, `/api/v1/...`. Errors follow RFC 7807 problem+json with a stable `code` field.
- Every module gets: `routes.ts`, `service.ts`, `repository.ts`, `events.ts`, `schemas.ts`, `__tests__/`.
- SQL: parameterized only. Never interpolate values. Table/column names per `docs/03-DATA-MODEL.md`.
- Commits: conventional commits (`feat(repair): ...`). One workflow/feature per commit where practical.
- After each phase in `docs/05-BUILD-PLAN.md`, run typecheck, tests, and lint; fix before moving on.

## UI conventions (full detail in docs/04-UIUX-SPEC.md)

- The design system tokens in `apps/web/src/styles/tokens.css` are law — never hardcode a hex value in a component. Tokens derive directly from the **Emtel Brand Book (Oct 2019)**: Emtel Red `#FF0000` + Black + White primaries; secondary palette (lime `#BED600`, gold `#D7A900`, purple `#6F2C91`, teal `#00A599`, grey `#D6D9DB`) used strictly as accents per brand rules; web typeface **Asap** (brand-sanctioned website font) + IBM Plex Mono for identifiers; the brand curve device appears only in the three sanctioned placements defined in the spec. Never substitute these values.
- Signature element: the **Repair Journey Rail** (live lifecycle stepper with SLA heat) appears on the RO detail page and in compact form on queue cards. Build it once as a component; reuse everywhere.
- Density: this is an operator console used 8h/day. Compact tables, keyboard-first (global `/` search, `j/k` row navigation, `Enter` to open), optimistic updates with toasts, skeleton loaders.
- Every screen has a designed empty state, loading state, and error state. No raw spinners on white.
- Accessibility floor: WCAG AA contrast, visible focus rings, full keyboard operability, `prefers-reduced-motion` respected.

## Environment & secrets

- `.env` files are git-ignored; `.env.example` documents every variable.
- `INTEGRATION_MODE=mock|live` selects adapters globally; individual overrides via `POS_MODE`, `CLM_MODE`, `DMS_MODE`, `NOTIFY_MODE`.
- Never commit credentials, connection strings, or real subscriber data. Seed data must be synthetic.

## When unsure

Make a reasonable telecom-industry assumption, record it in `docs/ASSUMPTIONS.md` with date and rationale, and continue. Do not stall the build on missing detail — but never silently change a domain rule above.
