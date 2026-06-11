# Assumptions Log

| Date | Assumption | Rationale | Confirmed? |
|---|---|---|---|
| (seed) | POS/CLM/DMS interfaces wrapped by adapters; protocols TBC | Mock-first keeps build unblocked | No |
| 2026-06-11 | Target database is **SQL Server 2016 Standard** at `192.168.0.232 / myclm_uat` (UAT), not the SQL Server 2022 Docker container in the spec. | Instructed by stakeholder at project kickoff. DDL audited for 2016 compatibility: `ISJSON`, `SEQUENCE`, filtered indexes, `DATETIME2(3)`, `SYSUTCDATETIME()` all exist since 2016; `STRING_AGG` (2017+) avoided. | Yes (user instruction) |
| 2026-06-11 | All RMS tables live in a dedicated **`rms` SQL schema** inside `myclm_uat`. | `myclm_uat` is a live Tecnotree CLM UAT database; generic table names (`Customer`, `Store`, …) risk collision with existing CLM objects. A dedicated schema isolates the module and simplifies a later move to its own database. | No |
| 2026-06-11 | **No Redis available** on the dev machine (no Docker). Locks and idempotency use a pluggable provider: in-memory implementation by default (`CACHE_MODE=memory`), ioredis implementation activated by `REDIS_URL`. | Unblocks the build; in-memory provider is correct for a single API process (dev/UAT). Redis must be enabled before any multi-node deployment — interface identical, config-only swap. | No |
| 2026-06-11 | Node.js 24 on the dev machine (spec says Node 22 LTS). | Code targets Node 22 APIs only; 24 is backward compatible. CI/deploy should pin 22 LTS. | No |
| 2026-06-11 | Append-only DENY triggers are **not** created in UAT (deferred to a production-hardening migration). | The `clm` login's DDL trigger rights on `myclm_uat` are uncertain; append-only is enforced in the repository layer (no UPDATE/DELETE code paths exist). | No |
| 2026-06-11 | Demo seed users share the password `Emtel@2026` (argon2id-hashed), one user per role. | UAT demo convenience; forced change / SSO swap before production. | No |
| 2026-06-11 | Mauritius public holidays seeded for 2026 only; Admin screen maintains future years. | PRD §4 says Admin-maintained table. | No |
| 2026-06-11 | OBF window default 7 days from invoice date. | PRD §5E default, Admin-configurable. | No |
| 2026-06-11 | **Playwright E2E deferred**; `apps/api/scripts/smoke.mjs` + `smoke-flows.mjs` cover one happy path per workflow A–F against the live API instead. | The dev machine's network cannot reliably download Playwright browser bundles (~100MB; npm installs required 6 retry attempts). Browser E2E to be added in CI where network is stable. | No |
| 2026-06-11 | Quote validity expiry marks the Quote row `EXPIRED` (SLA scanner); the RO transition to `QUOTE_REJECTED` is performed by a CX/Store agent from the queue. | Auto-transitioning would need a synthetic "system" actor in `Repair_Status_History`, diluting the who-did-what audit guarantee. | No |
| 2026-06-11 | OBF replacement accepts any Luhn-valid IMEI (store stock), unlike supplier exchange which validates against the POS exchange pool. | PRD §5E replaces from store/requisitioned stock, not the supplier exchange pool; POS device registration for the new unit follows via the stock event. | No |
