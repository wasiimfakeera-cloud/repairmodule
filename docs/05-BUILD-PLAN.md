# 05 — Build Plan & Claude Code Session Prompts

Eight phases, each independently verifiable. Run phases in order; each prompt below is designed to be pasted into Claude Code as-is. After every phase: `npm run typecheck && npm run test && npm run lint` must pass before continuing.

---

## Phase 0 — Workspace scaffold

**Prompt:**
> Read CLAUDE.md and all docs in /docs. Scaffold the monorepo exactly per the repository layout in CLAUDE.md: npm workspaces with apps/web (React 19 + Vite + TS strict + Tailwind v4 + TanStack Query + React Router v7), apps/api (Express 5 + TS + Pino + Zod), packages/shared (Zod schemas, enums, types). Add docker-compose.yml with mssql 2022, redis, api, worker, web services. Set up Vitest, ESLint (with module-boundary import rules), Prettier, .env.example covering every variable mentioned in the docs, and npm scripts: dev, build, typecheck, test, lint, db:migrate, db:seed. Create docs/ASSUMPTIONS.md. Verify the dev stack boots end-to-end with a /health endpoint and a placeholder web page showing API health. Do not implement any business logic yet.

**Accept:** `docker compose up` works; web shows API health; all scripts green.

## Phase 1 — Database, auth, RBAC

**Prompt:**
> Implement docs/03-DATA-MODEL.md completely: migration runner, all tables as numbered migration files, vw_Imei_Location view, sequences for RO/QT/CN/RQ/MF numbers. Build the seed script described in docs/02-ARCHITECTURE.md §6 (3 stores, 2 repair centers, 4 suppliers, 60 devices, 25 ROs spanning every workflow type and status, active loans, an SLA-red cluster). Implement auth: argon2id passwords, JWT RS256 access + refresh rotation, requireRole middleware, login/refresh/logout endpoints, and seed one user per role. Add the idempotency middleware (Redis) and the withIMEILock helper per CLAUDE.md rules 4 and 6, with unit tests for both.

**Accept:** migrate + seed clean on fresh DB; login works per role; idempotency replay test passes; lock contention test passes.

## Phase 2 — Workflow engine + Repair core (Warranty flow A)

**Prompt:**
> Implement the XState v5 repair state machine in packages/shared per docs/01-PRD.md §3 and §5A: states, role guards, payload schemas, emitted events. Build the repair module: create RO endpoint (POS + CLM adapter lookups — implement mock adapters per docs/02-ARCHITECTURE.md §4 with seeded data), the generic POST /repair-orders/:id/transitions endpoint (single transaction: RO update + Repair_Status_History + Event_Outbox), GET endpoints for RO detail (including history and allowed-next-events for the caller's role), queues, and global search (IMEI/RO/MSISDN/name). Build the outbox dispatcher worker. Write transition tests covering every guard in the machine, including illegal-transition and wrong-role rejections.

**Accept:** full warranty lifecycle drivable via API from capture to closed; every transition appears in history; outbox drains; search returns under 300ms on seeded data.

## Phase 3 — Design system + shell + capture & detail screens

**Prompt:**
> Read docs/04-UIUX-SPEC.md and treat it as law. Implement tokens.css verbatim, load Asap and IBM Plex Mono via Fontsource per the Emtel Brand Book token spec, and build: the app shell (nav, top bar, global search with keyboard navigation, shortcuts overlay), the JourneyRail component in full and compact sizes exactly as specified in §3 including SLA heat, spur geometry for branch states, loan thread, hover history, and prefers-reduced-motion handling — build JourneyRail first with a Storybook-style demo route showing every state. Then build the Create Repair Order screen (§5.2) and the Repair Order detail page (§5.3) wired to the Phase 2 API, including the activity feed and the machine-driven Actions panel. Designed empty/loading/error states for everything. Mono+copy treatment for every identifier.

**Accept:** capture-to-detail flow fully usable; Rail demo route shows all states; keyboard shortcuts work; AA contrast verified on token pairs.

## Phase 4 — OOW quotes, Exchange, Refund/Credit note (flows B, C, D)

**Prompt:**
> Extend the machines and modules for flows B, C, D per docs/01-PRD.md §5: quote lifecycle with PDF generation stored via the mock DMS adapter, approval/rejection with decision channel and validity expiry job; exchange flow with dual-IMEI locking, atomic ledger postings, POS stock event, warranty inheritance modes; refund/credit-note flow with internal (POS sales return via adapter) and external scenarios, amount-threshold approvals. Build the corresponding UI: Quote panel, Exchange panel, refund flow on the RO detail page, with the Rail spur rendering for each branch. Tests: exchange atomicity (kill mid-transaction leaves no partial state), closure guards (loan open, OOW unpaid).

## Phase 5 — OBF + Stock on Loan + Warehouse console (flows E, F)

**Prompt:**
> Implement OBF per docs/01-PRD.md §5E including the parallel stock requisition that synchronizes with the RO at "replacement available", and Stock on Loan per §5F including pool management, warehouse approval, condition checklists, undertaking document, closure blocking, overdue tracking. Build the Warehouse console (§5.5) with scan-driven manifest build/receive and the Stock loan management screen (§5.6). Ledger postings for every movement type; the vw_Imei_Location view must reconcile after a full E2E run of each flow — write a reconciliation test that asserts it.

## Phase 6 — Notification engine

**Prompt:**
> Build the notification module per docs/01-PRD.md §6: template store with versioning, placeholder validation, EN/FR variants, individual vs corporate (CC account manager); event-bus consumers mapping domain events to Note_01–Note_06; retry with backoff; full Notification_Log writes; resend endpoint (audited); the Admin template editor with live preview against a sample RO; and the dev "outbox viewer" page rendering what the mock gateway would have sent. Wire customer-visible comments to Note_03 with SMS preview before send.

## Phase 7 — Dashboards, reports, admin, audit, dark mode

**Prompt:**
> Build the Repair Dashboard (docs/04-UIUX-SPEC.md §5.1) with click-through tiles, the reports in docs/01-PRD.md §8 with CSV export, the CX work queue (§5.4) with saved filters and bulk actions, Admin screens (users/roles, SLA policies, holiday calendar, masters), the Audit explorer with before/after diff viewer, the SLA scanner worker (5-min recompute + threshold-crossed events), and the dark warehouse theme. Then a hardening pass: Playwright E2E for one happy path per workflow A–F, print stylesheets (acknowledgment, manifest, quote, credit note), PII masking audit of all log output, and a README with architecture diagram, runbook, and the Temporal/Camunda scale path note.

**Accept (project):** all six workflows E2E green in Playwright; demo seed tells a complete story on the dashboard; an Auditor account can see everything and change nothing.

---

## Working agreements for every session

- Begin each session: "Read CLAUDE.md, then docs/05-BUILD-PLAN.md Phase N and its referenced docs, then continue."
- Never let Claude Code substitute the stack, rename statuses, or bypass the state machine "for simplicity" — these are domain rules.
- Record every assumption in docs/ASSUMPTIONS.md in the same commit.
- Commit per logical unit with conventional commits; ask for a phase summary + what changed + how to verify at the end of each phase.
