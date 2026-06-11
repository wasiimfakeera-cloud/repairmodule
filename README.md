# Emtel RMS — Repair & Device Loan Management Portal

Repair lifecycle, warranty/OOW workflows, exchange/refund, OBF, stock-on-loan, notifications and audit for Emtel Ltd. Specs in `/docs`; conventions in `CLAUDE.md`.

## Stack

React 19 + Vite + Tailwind v4 + TanStack Query (web) · Express 5 + TypeScript (api) · XState v5 machine in `packages/shared` as the single source of truth for status transitions · SQL Server (UAT: `myclm_uat`, all objects under the **`rms` schema**) · pluggable memory/Redis locks & idempotency.

## Run (dev)

```bash
npm install
npm run db:migrate     # creates rms.* tables in the UAT DB (.env)
npm run db:seed        # demo world: stores, users, devices, 25 ROs, loans
npm run dev            # api on :4000, web on :5173
```

Login (UAT demo, password `Emtel@2026`): `store.agent`, `cx.agent`, `warehouse.mgr`, `repair.staff`, `admin`, `auditor`.

## Quality gates

```bash
npm run typecheck && npm run test && npm run lint
```

## Architecture notes

- **Status transitions** only via `POST /api/v1/repair-orders/:id/transitions`; the shared TRANSITIONS table drives guards, RBAC, notifications and the UI Actions panel (`allowedEvents`). No endpoint writes `status` directly.
- **Transactional outbox** (`rms.Event_Outbox`) + in-process dispatcher worker delivers notifications and POS stock postings at-least-once.
- **Adapters** (POS/CLM/DMS/Notify) are mock-first; `INTEGRATION_MODE=live` raises until live implementations land.
- **Scale path**: machine definitions are declarative; migration to Temporal/Camunda is a translation exercise if volumes demand it (see docs/02-ARCHITECTURE.md §2).
- Deviations from spec (SQL 2016, `rms` schema, memory locks) are logged in `docs/ASSUMPTIONS.md`.
