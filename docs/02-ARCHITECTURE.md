# 02 — System Architecture

## 1. Architecture decision: modular monolith, event-driven inside, adapter-walled outside

For a single-operator internal platform with ~6 roles and hundreds (not millions) of daily transactions, microservices would add deployment and consistency cost with no payoff. We build a **modular monolith** with strict module boundaries (enforced by ESLint import rules), an **in-process domain event bus** with a transactional outbox, and an **adapter layer** isolating every external system. This gives microservice-grade separation with monolith-grade simplicity — and any module can be extracted later because modules only talk via events and service interfaces.

```
┌────────────────────────────────────────────────────────────┐
│  FRONTEND  React 19 + Vite (apps/web)                      │
│  Design system · Journey Rail · queues · dashboards        │
└──────────────────────────┬─────────────────────────────────┘
                           │ REST /api/v1 (OpenAPI, JWT)
┌──────────────────────────┴─────────────────────────────────┐
│  API GATEWAY LAYER (apps/api)                              │
│  auth · RBAC · idempotency · rate limit · problem+json     │
├────────────────────────────────────────────────────────────┤
│  DOMAIN MODULES (modules/*)                                │
│  repair · exchange · refund · obf · loan · quote           │
│  notification · document · stock · customer · admin · audit│
│        each: routes / service / repository / events        │
├────────────────────────────────────────────────────────────┤
│  WORKFLOW ENGINE  XState v5 machines (packages/shared)     │
│  EVENT BUS  in-process + SQL outbox → async consumers      │
├────────────────────────────────────────────────────────────┤
│  INTEGRATION ADAPTERS (mock | live per env)                │
│  POSAdapter · CLMAdapter · DMSAdapter · NotifyAdapter      │
├────────────────────────────────────────────────────────────┤
│  DATA  SQL Server 2022 · Redis (locks, idempotency, cache) │
└────────────────────────────────────────────────────────────┘
```

## 2. Workflow engine

- **Choice: XState v5** state machines compiled into the shared package, executed server-side. Machines define states, transitions, role guards, required payload schemas (Zod), emitted events, and notification triggers — one machine each for `repair`, `exchange`, `obf`, `loan`, `quote`.
- Why not Camunda/Temporal now: both are excellent but add a JVM/cluster dependency and operational surface Emtel doesn't need at this volume. The machine definitions are declarative JSON-like configs, so a future migration to Temporal (if volumes or long-running human tasks across systems demand it) is a translation exercise, not a rewrite. Document this in the README as the scale path.
- Execution pattern: `POST /repair-orders/:id/transitions` with `{ event, payload, idempotencyKey }` → load RO + machine → validate guard (role, payload, SLA/loan/payment guards) → apply in a single SQL transaction: update RO, insert `Repair_Status_History`, insert outbox events → respond with new state + allowed next events (the UI renders its action panel from this list, so FE and BE can never disagree on what's possible).

## 3. Event-driven design (transactional outbox)

- Domain events (`RepairCaptured`, `StatusChanged`, `ExchangeCompleted`, `LoanIssued`, `QuoteSent`, …) are inserted into an `Event_Outbox` table inside the same transaction as the state change.
- A dispatcher worker polls the outbox (FOR UPDATE SKIP LOCKED pattern via `READPAST`), publishes to in-process subscribers, marks rows dispatched. At-least-once delivery; consumers are idempotent (keyed on event id).
- Consumers: notification module (renders + sends Note_xx), stock module (ledger postings), POS sync (stock update calls), audit module, dashboard counters (Redis).
- This guarantees no notification or stock posting is lost if the process crashes mid-request — the telecom-grade reliability requirement.

## 4. Integration adapters

Every adapter is an interface in `packages/shared` with `mock` and `live` implementations chosen by env:

| Adapter | Operations (v1) | Mock behavior |
|---|---|---|
| `POSAdapter` | `lookupDeviceByIMEI`, `validateInvoice`, `getWarrantyInfo`, `postStockMovement`, `createSalesReturn`, `getExchangePoolStock` | Seeded device/invoice DB; deterministic warranty windows; ~5% simulated latency/failure toggle for resilience testing |
| `CLMAdapter` | `getSubscriberByMSISDN`, `getCustomerProfile`, `getCorporateAccount` (incl. account manager email) | Seeded individual + corporate customers |
| `DMSAdapter` | `uploadDocument`, `getDocumentLink`, `getMetadata` | Local disk store under `/mocks/dms-store`, returns signed-style URLs |
| `NotifyAdapter` | `sendSMS`, `sendEmail` | Writes to `Notification_Log` + a dev "outbox viewer" page in the web app showing rendered messages |

Live adapters get: timeout + retry with jitter, circuit breaker (opossum), structured request/response logging (PII-masked), and a health endpoint per integration surfaced on the Admin screen.

## 5. Cross-cutting concerns

- **Idempotency:** middleware stores `Idempotency-Key → response hash` in Redis (24h TTL); replays return the cached response. Mandatory on all POST/PATCH.
- **Locking:** `withIMEILock(imei, fn)` Redis lock (SET NX PX + token release) wraps exchange/OBF/loan mutations; lock both IMEIs in sorted order for swaps to prevent deadlock.
- **AuthN/Z:** JWT RS256 access (15 min) + refresh rotation; `requireRole(...roles)` middleware; permission map generated from the same machine guard definitions used by the workflow engine.
- **Observability:** Pino JSON logs with request id; `/health` (liveness) and `/health/integrations` (adapter checks); basic Prometheus-style metrics endpoint (request durations, outbox lag, SLA breach count).
- **Errors:** problem+json with stable machine-readable `code` (e.g. `RO_INVALID_TRANSITION`, `IMEI_LOCKED`, `LOAN_BLOCKS_CLOSURE`) — the FE maps codes to friendly messages.

## 6. Data layer

- Hand-written parameterized SQL via `mssql` connection pool; repository per module; transactions via a small `withTransaction` helper passed into repositories.
- Migrations: forward-only numbered `.sql` files, applied by `npm run db:migrate`, tracked in `_Migrations` table. Seed script builds a full demo world: 3 stores, 2 repair centers, 4 suppliers, 60 devices, 25 ROs across all workflow types and statuses, loans, an SLA-red cluster for dashboard demos.

## 7. Deployment shape (v1)

Docker Compose: `web` (nginx static), `api`, `worker` (outbox dispatcher + SLA scanner cron), `mssql`, `redis`. Single VM-deployable; later split-out path documented. SLA scanner runs every 5 min: recompute SLA color, emit `SlaThresholdCrossed` events (drives amber/red notifications to internal queues).

## 8. Non-functional targets

- P95 API latency < 300ms on queue/search endpoints (proper indexes per data model doc).
- Search across 100k ROs sub-300ms (covering indexes on IMEI, RO number, MSISDN).
- Zero data loss on crash (outbox + transactions); restart-safe workers.
- All times stored UTC; UI renders UTC+4 (Indian/Mauritius).
