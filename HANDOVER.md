# Handover — Emtel RMS (Repair & Device Loan Portal)

**Purpose:** continue development on another machine with an identical app.
**Date:** 2026-06-22 · **Author:** Wasiim Fakeera

> Read `CLAUDE.md` (conventions/guardrails) and `/docs` (specs) first. This file
> covers only what is needed to reproduce the working environment and what is
> currently in flight.

---

## 1. The two things git does NOT carry (most important)

Cloning the repo is **not enough**. These are git-ignored or external and must be
brought over separately, or the app will not run the same:

| Item | Why | How to get it on the new machine |
|---|---|---|
| **`.env`** (repo root) | Holds all secrets + integration endpoints. Git-ignored (`.gitignore` line 4–6). | Copy the file securely (USB / password manager / secure share). **Do NOT commit it or paste it into chat.** Key list in §4. |
| **Database** | SQL Server UAT lives on a shared network host, not on your laptop. | New machine just needs network/VPN access to the same DB host in `.env` (`DB_HOST`). Schema is already migrated there — see §5. |
| **Network access to integrations** | CRM (Huawei CBS), Oracle POS, SMS & SMTP relays are all internal Emtel IPs. | Be on the Emtel network / VPN. Without it, set the relevant `*_MODE=mock` (see §4). |
| `keys/` (JWT PEM) | Git-ignored. | **Auto-generated on first API boot** — nothing to copy. |
| `node_modules/` | Git-ignored. | `npm install` (see §3). |

---

## 2. Git state — get the code

- **Remote:** `https://github.com/wasiimfakeera-cloud/repairmodule.git`
- **Active branch:** `feat/admin-notify-showroom-return` (pushed — see §7).
- This branch is **3 commits ahead of `origin/main`**:
  1. `feat(ui): Apple-style animated redesign … remove Warehouse menu`
  2. `feat(repair): admin notifications + return-to-showroom collection route`
  3. `feat(web): split-screen capture wizard + relax IMEI validation`

On the new machine:
```bash
git clone https://github.com/wasiimfakeera-cloud/repairmodule.git
cd repairmodule
git checkout feat/admin-notify-showroom-return
```

> Note: `origin/main` does NOT yet contain the redesign/wizard/notification work —
> it all lives on this feature branch. Don't branch from `main` expecting it.

---

## 3. Prerequisites & install

- **Node** 22 LTS recommended (spec). Developed/verified here on **Node v24.15.0, npm 11.12.1** — both work.
- npm workspaces monorepo: `packages/shared`, `apps/api`, `apps/web`.

```bash
npm install            # installs all workspaces from package-lock.json
```

---

## 4. `.env` (root) — required variables

Template is committed as **`.env.example`** (no secrets). Recreate `.env` from it.
Variables that hold **secrets are marked 🔑** — fill from the secure copy / vault,
never from this file.

```
# API
API_PORT=4100              # app runs here (NOT 4000 as the old README says)
NODE_ENV=development
LOG_LEVEL=info

# Database (SQL Server UAT, rms schema)
DB_HOST=<uat host>         DB_PORT=1433
DB_USER=<user>             🔑 DB_PASSWORD=<secret>
DB_NAME=myclm_uat          DB_SCHEMA=rms
DB_ENCRYPT=false           DB_TRUST_CERT=true

# Cache / locks
CACHE_MODE=memory          # memory = single-node dev; redis needs REDIS_URL
REDIS_URL=

# Auth (PEMs auto-generated into ./keys on first boot)
JWT_PRIVATE_KEY_PATH=./keys/jwt_private.pem
JWT_PUBLIC_KEY_PATH=./keys/jwt_public.pem
JWT_ACCESS_TTL=15m         JWT_REFRESH_TTL=7d

# Integrations: mock | live  (INTEGRATION_MODE is the global default)
INTEGRATION_MODE=mock
POS_MODE= CLM_MODE= DMS_MODE= NOTIFY_MODE=   # blank = inherit global
DMS_STORE_DIR=./mocks/dms-store

# Live SMS gateway
SMS_LIVE=true  SMS_URL=http://172.26.23.97/sendAPI/comm.php
SMS_FROM=EMTEL SMS_TIMEOUT_MS=12000

# Live email (SMTP relay). EMAIL_LIVE=false until external relay is opened (see §8)
EMAIL_LIVE=false EMAIL_HOST=172.26.12.20 EMAIL_PORT=25 EMAIL_SECURE=false
EMAIL_FROM=ITCSD_Repair@emtel.com EMAIL_FROM_NAME=ITCSD_Repair
EMAIL_USER= 🔑 EMAIL_PASS= EMAIL_TIMEOUT_MS=15000

# CRM (Huawei CBS) customer lookup
CRM_URL=http://10.80.1.24:8080/services/BcServices
CRM_LOGIN=selfcareCDRQry  🔑 CRM_PASSWORD=<secret>
CRM_BEID=101 CRM_REMOTE_IP=10.80.3.201 CRM_TIMEOUT_MS=12000

# Oracle POS (production, READ-ONLY)
ORA_ENABLED=true ORA_USER=<user> 🔑 ORA_PASSWORD=<secret>
ORA_CONNECT_STRING=172.26.64.55:1521/EMORAPDB
ORA_POOL_MIN=0 ORA_POOL_MAX=3 ORA_QUERY_TIMEOUT_MS=15000
ORA_WARRANTY_DAYS=365 ORA_ROW_CAP=50

# Worker (outbox dispatcher + SLA scanner inside API process)
WORKER_INLINE=true OUTBOX_POLL_MS=2000 SLA_SCAN_MS=300000

# Web — leave empty in dev (Vite proxies /api to the API port)
VITE_API_URL=
```

**Fastest path with no Emtel network:** set `INTEGRATION_MODE=mock`, `SMS_LIVE=false`,
`EMAIL_LIVE=false`, `ORA_ENABLED=false` and point `DB_*` at a reachable SQL Server.
The app fully runs on mock adapters + seeded data.

---

## 5. Database

The UAT DB is shared and **already migrated**, including this session's
**`db/migrations/0009_admin_notify_showroom_return.sql`** (admin notify + showroom
return). Migrations are forward-only and tracked in `rms._Migrations`.

- **Same DB host (normal case):** nothing to do. `npm run db:migrate` is a safe no-op
  (already-applied files are skipped). Do **NOT** re-run `db:seed` against the shared
  UAT DB — seeding is guarded to run only when empty, so it won't duplicate, but treat
  it as already done.
- **Fresh/empty DB:**
  ```bash
  npm run db:migrate   # creates rms.* (0001 → 0009)
  npm run db:seed      # demo world: stores, users, devices, ROs, loan pool, templates
  ```

Migration 0009 specifically adds `Store.contact_email`, `App_User.phone`, extends the
`CK_RO_status` check (new statuses `DISPATCHED_TO_SHOWROOM`, `AT_SHOWROOM`) and the
Stock_Ledger movement check (`DISPATCH_TO_STORE`), and backfills demo store emails /
admin phone.

---

## 6. Run, verify, gates

```bash
npm run dev          # concurrently: API :4100 + web :5175 (Vite proxies /api)
# open http://localhost:5175
```

**Demo logins** (seeded), password **`Emtel@2026`**:
`admin`, `store.agent`, `cx.agent`, `warehouse.mgr`, `ho.team`, `auditor`.

Quality gates (all green at handover):
```bash
npm run typecheck    # shared + api + web — clean
npm run test         # shared (59) + api — pass
npm run lint
```
API E2E smoke (server must be running): `node apps/api/scripts/smoke.mjs` then `smoke-flows.mjs`.

---

## 7. What was built this session

### A. Admin notifications (`feat(repair)` commit)
All **active ADMIN users** are notified on lifecycle events, via a dedicated outbox
consumer (separate from the customer NOTE_xx path). MSISDNs masked in logs.
- **Captured at shop** → email **+ SMS** to admins
- **Dispatched to HO** → email to admins
- **Repair closed** → email **+ SMS** to admins
- Code: `apps/api/src/modules/notification/consumer.ts`, `apps/api/src/workers/outbox.ts`.
- Admin SMS uses the new `App_User.phone`; admins without a phone get email only.

### B. Two post-repair collection routes (`feat(repair)` commit)
At `REPAIRED` / `NOT_REPAIRED` the HO action panel now offers **both**:
1. **Collect at HO** — `READY_FOR_PICKUP` → notify customer (NOTE_04) → `CLOSE_REPAIR`. (unchanged)
2. **Return to originating showroom** — `RETURN_TO_SHOWROOM` (emails the store, ledger HQ→STORE)
   → `RECEIVE_AT_SHOWROOM` (`AT_SHOWROOM`) → `NOTIFY_SHOWROOM_PICKUP` (NOTE_04 to customer)
   → `CLOSE_REPAIR` (books `CUSTOMER_OUT` from the store).
- Machine: `packages/shared/src/machines/repairMachine.ts`; statuses/enums in `enums.ts`;
  side-effects in `apps/api/src/modules/repair/service.ts`; rail in `JourneyRail.tsx`.

### C. Split-screen capture wizard + IMEI relaxation (`feat(web)` commit)
- Create Repair rebuilt as a 4-step split-screen wizard (`apps/web/src/pages/CreateRepair.tsx`
  + `apps/web/src/styles/wizard.css`), sized to fit the viewport without scrolling.
- **IMEI Luhn checksum removed** — now accepts any 14–16 digit code
  (`packages/shared/src/imei.ts`, `schemas/repair.ts`). This is a deliberate deviation
  from CLAUDE.md domain rule 4 (logged in `docs/ASSUMPTIONS.md` if you want it traceable —
  not yet recorded there; see §8).

Verified live end-to-end against the running stack (capture → dispatch → diagnose →
repair → both collection routes; admin + showroom notifications logged in
`rms.Notification_Log`).

---

## 8. Outstanding / known issues — pick up here

- [ ] **`origin/main` is behind.** Open a PR from `feat/admin-notify-showroom-return`
      → `main` and merge when ready.
- [ ] **Git author identity** on the 2 new commits is the local default
      `Wasiim Fakeera <WasiimF@Emtel.Org>`. If you want `wasiim.fakeera@gmail.com`,
      set `git config user.email` and re-author before merging.
- [ ] **Email external relay blocked** — relay returns `550 5.7.1 Unable to relay`
      for external recipients; only `@emtel.com` works. `EMAIL_LIVE=false` until IT
      opens external relay (or SMTP AUTH creds are provided). Documented in `ASSUMPTIONS.md`.
- [ ] **Rotate the CRM password** — it exists in earlier git history. Rotate it and keep
      the GitHub repo **Private**. Same caution for any secret ever committed.
- [ ] **IMEI relaxation** not yet recorded in `docs/ASSUMPTIONS.md` — add a dated entry
      if you want the domain-rule-4 deviation traceable.
- [ ] Old `README.md` "Run" block still says ports **4000/5173** and user `repair.staff`
      — actual is **4100/5175** and `ho.team`. Cosmetic; update when convenient.

---

## 9. Security reminders (from CLAUDE.md)
- Never commit `.env`, secrets, connection strings, or real subscriber data.
- Mask MSISDN in logs (`230****1234`); never log full ID numbers or document contents.
- Keep the GitHub repo Private.
