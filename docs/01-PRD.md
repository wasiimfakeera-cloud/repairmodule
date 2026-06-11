# 01 — Product Requirements: Emtel Repair & Device Loan Management Portal

## 1. Executive summary

Emtel sells devices through retail stores and enterprise channels, backed by an Oracle-based POS (Tecnotree ecosystem), Tecnotree CLM, an inventory system, and a DMS. Repairs today are tracked manually/semi-manually. This portal becomes the system of record for the **entire post-sale device service lifecycle**: warranty repairs, out-of-warranty (OOW) quoted repairs, supplier exchanges, refunds/credit notes, out-of-box failures (OBF), and stock-on-loan devices issued to customers while their device is in service.

Success criteria:
- Every device handed over by a customer is traceable end-to-end by IMEI, with a complete who/what/when history.
- CX agents resolve "where is my phone?" calls in under 15 seconds from any identifier (IMEI / MSISDN / RO number / customer name).
- SLA breaches are visible *before* they happen (amber warnings), not after.
- Zero stock leakage: every exchange, loan, and faulty unit reconciles against the stock ledger.
- Customers receive proactive notifications at every meaningful state change.

## 2. Actors & roles

| Role | Primary screens | Key permissions |
|---|---|---|
| **Store Agent** | Create Repair Order, RO detail, store queue, loan issue/return | Capture repairs, accept device, attach documents, issue/receive loan devices, hand over repaired device, collect OOW payment confirmation |
| **CX Agent** | Work queue, RO detail, search, customer comms | Update progress, add comments, trigger/resend notifications, manage customer approvals (OOW quotes), escalate |
| **Warehouse Manager** | Warehouse console, stock loan management, OBF requisitions | Approve loan allocations, process stock transfers, receive faulty stock, dispatch to/receive from repair centers, exchange stock postings |
| **Repair Center Staff** | Repair center queue, RO detail (restricted) | Accept repair jobs, set Under Repair / Under Testing, record diagnosis & repair actions, record parts, mark Repaired/Not Repaired, raise exchange recommendation, submit OOW quotes |
| **Admin** | Everything + settings | User/role management, SLA configuration, notification template editing, supplier/repair-center master data, holiday calendar |
| **Auditor** | All screens read-only + audit explorer | Read-only on everything; export audit trails; no mutation of any kind |

Customer types: **Individual** and **Corporate**. Corporate ROs carry an account manager reference; all corporate notifications CC the account manager.

## 3. Repair lifecycle (canonical state machine)

Core path (every RO):

```
REPAIR_CAPTURED → REPAIR_ACCEPTED → UNDER_REPAIR → UNDER_TESTING
      → REPAIRED → REPAIR_CLOSED
      → NOT_REPAIRED → REPAIR_CLOSED
```

Branch states (entered from the core path depending on workflow type):

| State | Enters from | Meaning |
|---|---|---|
| `AWAITING_QUOTE` | REPAIR_ACCEPTED (OOW) | Repair center diagnosing to produce quote |
| `QUOTE_SENT` | AWAITING_QUOTE | Quote issued to customer, approval pending |
| `QUOTE_APPROVED` / `QUOTE_REJECTED` | QUOTE_SENT | Customer decision; rejected → device returned, RO → NOT_REPAIRED path with reason `CUSTOMER_DECLINED` |
| `EXCHANGE_PROPOSED` | UNDER_REPAIR / UNDER_TESTING | Supplier recommends replacement instead of repair |
| `EXCHANGE_APPROVED` | EXCHANGE_PROPOSED | Internal approval; triggers exchange sub-flow |
| `EXCHANGE_COMPLETED` | EXCHANGE_APPROVED | New IMEI registered, old marked faulty, stock posted |
| `REFUND_INITIATED` → `CREDIT_NOTE_ISSUED` | various | Refund/credit note sub-flow |
| `AWAITING_CUSTOMER_PICKUP` | REPAIRED / NOT_REPAIRED / EXCHANGE_COMPLETED | Device at store, customer notified |
| `LOAN_ACTIVE` (parallel flag, not a status) | any open state | Customer holds a loan device |

Rules:
- Transitions are defined **only** in the shared XState machines (`packages/shared/src/machines`). Each transition declares: allowed roles, guard conditions, required payload, emitted domain events, and notification triggers.
- Every transition writes `Repair_Status_History` (RO id, from, to, actor, role, timestamp, reason, channel, metadata JSON).
- `REPAIR_CLOSED` is terminal and requires: device returned to customer OR retained-as-faulty disposition recorded, loan returned (if any), all financial sub-flows settled.

## 4. SLA model

- SLA clock starts at `REPAIR_CAPTURED`, pauses during `QUOTE_SENT` (waiting on customer) and `AWAITING_CUSTOMER_PICKUP`, resumes otherwise.
- Default targets (Admin-configurable per workflow type and supplier): acceptance ≤ 1 business day; warranty repair ≤ 10 business days; OOW quote issuance ≤ 3 business days; exchange completion ≤ 7 business days; OBF replacement ≤ 2 business days.
- Business-day calendar with Mauritius public holidays (Admin-maintained table).
- Thresholds: **green** < 70% of target elapsed, **amber** 70–100%, **red** breached. These drive the Journey Rail heat, queue sorting, and the SLA dashboard.

## 5. Use-case workflows

### A. Warranty repair
1. Store Agent searches device by IMEI → portal calls POS adapter: returns sale date, invoice no., store, customer link, warranty window. CLM adapter enriches subscriber (name, MSISDN, segment, corporate account + account manager).
2. Warranty validation: in-window → warranty RO; out-of-window or physical/liquid damage flags → route to OOW flow (D). Agent can override warranty decision with mandatory reason (logged, Admin-reportable).
3. Capture: fault category + description, device condition checklist (screen, housing, buttons, liquid indicator), accessories received, customer declarations, photos/documents → DMS. Print/issue acknowledgment receipt. → `REPAIR_CAPTURED`, **Note_01** sent.
4. Device travels to repair center via warehouse dispatch (batch manifest). Repair center accepts → `REPAIR_ACCEPTED`.
5. Repair center: `UNDER_REPAIR` (**Note_02**), records diagnosis, actions, parts; progress comments (**Note_03** optional, agent-triggered); `UNDER_TESTING`; then `REPAIRED` or `NOT_REPAIRED` (with reason: BER, no fault found, parts unavailable…).
6. Return dispatch to store → `AWAITING_CUSTOMER_PICKUP`, **Note_04** (repaired) or **Note_05** (not repaired / pickup).
7. Customer collects: identity check, condition sign-off, loan return if active → `REPAIR_CLOSED`.

### B. Exchange scenario (supplier replaces device)
1. From `UNDER_REPAIR`/`UNDER_TESTING`, Repair Center Staff raises `EXCHANGE_PROPOSED` with justification + supplier reference.
2. Warehouse Manager (or Admin per threshold) approves → `EXCHANGE_APPROVED`.
3. Exchange execution (atomic transaction + IMEI Redis locks on both IMEIs):
   - New device IMEI scanned and validated (Luhn + POS lookup: must be in supplier-exchange stock pool).
   - Old IMEI status → `FAULTY_RETURNED_SUPPLIER`; new IMEI bound to RO and customer.
   - Stock ledger postings: old unit out of customer-hands into faulty pool; new unit out of exchange pool to customer.
   - POS stock update event emitted via POS adapter; warranty inheritance rule recorded (replacement carries remaining original warranty unless supplier grants fresh — Admin-config per supplier).
4. → `EXCHANGE_COMPLETED` → `AWAITING_CUSTOMER_PICKUP` → **Note_04** variant (exchange wording) → closure as in A.

### C. Refund / credit note
1. Initiated by CX Agent or Store Agent from an open RO (typically NOT_REPAIRED or repeated-failure policy) → `REFUND_INITIATED` with reason and approval per threshold matrix (amount-based: Store Manager < X, Admin ≥ X).
2. Two scenarios:
   - **Internal (POS sales return):** portal emits sales-return request to POS adapter with original invoice ref; POS confirms; credit note number stored.
   - **External credit note** (e.g., supplier settlement / non-POS sale): credit note generated in portal with its own sequence, PDF stored to DMS, finance export flag.
3. → `CREDIT_NOTE_ISSUED`, financial fields locked, **Note_04** variant (refund wording) → `REPAIR_CLOSED` once device disposition recorded (returned to faulty pool).

### D. Out-of-warranty repair
1. Capture as in A but flagged OOW → after acceptance, `AWAITING_QUOTE`.
2. Repair center submits quote: line items (parts, labour), total, validity period → `QUOTE_SENT`, customer notified with approve/decline instructions (SMS short link + email with PDF quote from DMS).
3. Customer approval recorded by CX/Store Agent (channel: in-store signature, recorded call, email — channel logged). Approved → `QUOTE_APPROVED` → resumes `UNDER_REPAIR`. Declined or validity expired → `QUOTE_REJECTED` → device return path, **Note_05**.
4. Payment tracking (extension-ready): payment status field (UNPAID / PAID / WAIVED), receipt ref from POS; closure guard requires PAID or WAIVED for approved OOW repairs.

### E. Out-of-Box Failure (OBF)
1. Separate entry point: OBF window check (default 7 days from invoice, Admin-config). Store Agent captures OBF RO routed to **Cust Ops OBF location** queue, fault verified.
2. Verified OBF → immediate replacement path: stock requisition raised against store stock; if store lacks stock, **parallel stock transfer logic**: requisition to warehouse executes alongside the OBF RO so customer wait is minimized (the two flows synchronize at "replacement unit available at store").
3. Replacement issuance mirrors exchange execution (IMEI swap, ledger postings, POS events). Faulty unit → OBF faulty pool → supplier return manifest.
4. **Note_06** notifications at OBF capture, replacement ready, and completion. OBF ROs are flagged for the supplier-performance dashboard (OBF rate per model/supplier).

### F. Stock on loan
1. From any open RO, Store Agent requests a loan device (model tier matched to customer device tier; corporate entitlement rules Admin-config).
2. Warehouse Manager approves allocation from the loan pool → loan record created: loan IMEI, condition checklist out, accessories, customer undertaking (signed doc → DMS), expected return = RO closure.
3. Loan IMEI tracked in stock ledger (`LOAN_OUT`). RO shows persistent `LOAN_ACTIVE` badge; closure is **blocked** until loan return is recorded.
4. Return: condition checklist in, damage assessment (damage → chargeable note / new RO), ledger `LOAN_IN`, device to refurb-check queue before re-entering loan pool. Manual return tracking includes an overdue-loan view (loans whose RO closed-pending or aged > N days) with reminder notifications.

## 6. Notification matrix

| Code | Trigger | Individual template | Corporate additions |
|---|---|---|---|
| Note_01 | `REPAIR_CAPTURED` | SMS + email: RO no., device, store, expected timeline, tracking reference | CC account manager; PO/account ref line |
| Note_02 | `UNDER_REPAIR` | SMS: device now under repair | CC AM |
| Note_03 | Agent-triggered progress comment marked "customer-visible" | SMS/email with comment summary | CC AM |
| Note_04 | `REPAIRED` / `EXCHANGE_COMPLETED` / refund issued | SMS + email: ready for pickup at {store}, hours, what to bring | CC AM |
| Note_05 | `NOT_REPAIRED` / quote rejected | SMS + email: pickup request + reason summary | CC AM |
| Note_06 | OBF capture / replacement ready / OBF complete | SMS + email per stage | CC AM |

Engine requirements: template versioning, EN default with FR variant field, variable placeholders validated at save, retry with backoff on gateway failure, every attempt logged (`Notification_Log`: RO, code, channel, recipient, rendered body hash, status, gateway message id, error). Resend action available to CX Agent (logged).

## 7. Search & queues

- **Global search** (`/` hotkey): IMEI (exact), RO number, MSISDN, customer name (fuzzy), invoice number. Results grouped by type, keyboard-navigable, sub-300ms target against indexed columns.
- **Queues:** My Store Queue (Store Agent), CX Work Queue (filter: needs-customer-contact, SLA amber/red, awaiting approval), Repair Center Queue (per center), Warehouse Console (dispatch manifests, requisitions, loan approvals, faulty pools), OBF Queue (Cust Ops). All queues: saved filters, bulk actions where safe (e.g., batch dispatch), SLA-aware default sort (red first).

## 8. Dashboards & reports

KPIs and visuals: repairs by status (live funnel), SLA compliance % + breach list, average repair time (overall / by supplier / by model), supplier performance (turnaround, repeat-repair rate, exchange rate, OBF rate), warranty vs OOW mix, credit-note & exchange cost impact (MUR, monthly trend), stock-on-loan utilization (pool size, out, overdue, turn rate), aging buckets (0–3, 4–7, 8–14, 15+ days). All dashboard tiles click through to the filtered queue behind the number. CSV export on every report; Auditor sees all.

## 9. Compliance & audit

- Append-only history/ledger/notification/audit tables (no UPDATE/DELETE).
- `Audit_Event` records every privileged action (override warranty, approve exchange, edit template, role change) with before/after snapshots.
- Document retention via DMS references; portal stores metadata only.
- Data Protection Act (Mauritius) posture: PII masked in logs, role-gated visibility of ID documents, export actions audited.

## 10. Assumptions (carry into ASSUMPTIONS.md)

- POS/CLM/DMS expose request-response interfaces we wrap with adapters; exact protocols (REST/SOAP/DB-link) confirmed later — mock-first keeps the build unblocked.
- Customer self-service portal is out of scope v1 (notifications carry the experience); architecture leaves room for it.
- Payments for OOW are taken at POS; portal tracks status only.
- Single currency MUR; English UI with FR notification variants.
