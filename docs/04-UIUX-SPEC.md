# 04 — UI/UX Specification & Design System

## 1. Design intent

This is an **operator-grade service console** used eight hours a day by store agents, CX teams, warehouses, and repair technicians — the bar is Salesforce Service Cloud / ServiceNow FSM, but the personality is Emtel's: an island operator that moves devices through a physical pipeline (store → warehouse → repair bench → store → customer). The interface should feel like a **control room for that pipeline**: calm, dense, legible at a glance, with motion and color spent only where state changes.

One deliberate aesthetic risk, justified: status and SLA are expressed as a single continuous visual language — the **Repair Journey Rail** — rather than scattered badges. Everything else stays quiet so the Rail reads instantly.

## 2. Design tokens (`apps/web/src/styles/tokens.css`) — per Emtel Brand Book (Oct 2019)

Never hardcode colors in components; consume these variables. Values below are taken directly from the Emtel Brand Book: primary colours Emtel Red `#FF0000`, Emtel Black `#000000`, White; secondary colours (`#BED600` lime, `#D7A900` gold, `#6F2C91` purple, `#00A599` teal, `#D6D9DB` grey) which per the brand book are **accent-only, never standalone main elements** — exactly how this system uses them (workflow chips, rail accents, gauges).

```css
:root {
  /* Surfaces — white-led per brand (white is a primary colour) */
  --surface-0: #F7F7F8;   /* app background */
  --surface-1: #FFFFFF;   /* cards, panels */
  --surface-2: #F1F1F3;   /* table headers, wells */
  --ink-900: #111111;     /* primary text (Emtel Black-derived) */
  --ink-600: #4B4B50;     /* secondary text */
  --ink-400: #87878E;     /* placeholders, meta */
  --line: #E2E2E6;        /* hairlines (from secondary grey #D6D9DB family) */

  /* Brand — Emtel Red, Pantone 485C */
  --emtel-red: #FF0000;        /* primary actions, brand moments, focus accents */
  --emtel-red-deep: #C40000;   /* hover/pressed */
  --emtel-red-tint: #FFECEC;   /* selected rows, alert wells */
  --emtel-red-text: #D40000;   /* red used as small text — AA-safe on white */
  --emtel-black: #000000;      /* top bar, strong headings, secondary buttons */

  /* SLA heat — teal=healthy, gold=at-risk, Emtel Red=breached.
     Red is shared between brand and urgency deliberately: in this console,
     red always means "act now", which is also the brand's energy. */
  --sla-good:  #00A599;   /* Pantone 3272C */
  --sla-amber: #D7A900;   /* Pantone 110C  */
  --sla-red:   #FF0000;   /* Pantone 485C  */
  --sla-red-bg:#FFECEC;

  /* Workflow accents — mapped 1:1 to the brand's secondary palette */
  --wf-warranty: #00A599;   /* teal   */
  --wf-oow:      #6F2C91;   /* purple */
  --wf-obf:      #D7A900;   /* gold   */
  --wf-loan:     #BED600;   /* lime — always paired with ink text for contrast */

  --radius-card: 12px; --radius-chip: 999px;
  --shadow-1: 0 1px 2px rgb(17 17 17 / .06), 0 1px 8px rgb(17 17 17 / .05);
  --focus-ring: 0 0 0 3px rgb(255 0 0 / .30);
}
[data-theme="dark"] { /* night-shift warehouse mode: near-black surfaces (brand black), same accents, defined in Phase 7 */ }
```

Red discipline rule: Emtel Red is reserved for (a) primary action buttons, (b) SLA-breached heat, (c) the brand bar and curve device. It never decorates neutral chrome — that's what keeps it powerful.

Typography — per the brand book's **website typography: Asap** (Google Fonts; the print faces Cocon / Tisa Sans Pro / Amsi Pro are licensed print assets and are not embedded in the app):
- **Display — `Asap` SemiBold/Bold** (600/700): page titles, KPI numbers, the Rail's current-state label. Asap's subtle rounded corners echo the logotype's soft forms.
- **Body — `Asap`** (400/500): all UI text, tables, forms. Type scale: 12 / 13 (table default) / 14 (body) / 16 / 20 / 28 / 40 (KPI).
- **Data — `IBM Plex Mono`** (450): IMEIs, RO/quote/CN numbers, MSISDNs, timestamps — a utility face for identifiers only (brand book governs communications type; a mono data face is an operational necessity and stays subordinate). Every identifier renders mono with one-click copy.

**Curve device:** the brand's corner curve appears in exactly three places — the white curve sweeping out of the red top bar (top-corner device), the RO-capture success card, and printed documents (acknowledgment, quote, credit note use the bottom-corner device with the master logo). Implemented as a single reusable SVG path; never stretched or redrawn.

Spacing: 4px base grid. Density default "compact" (32px table rows); user-toggleable to "comfortable" (40px).

## 3. Signature element: the Repair Journey Rail

A horizontal lifecycle rail rendered once as `<JourneyRail/>` and reused at two sizes:

- **Full (RO detail page header):** nodes for each canonical state, connected by a track that **fills with the workflow accent color** as the RO progresses. The segment currently in progress carries the SLA heat: a subtle animated shimmer in teal (healthy), a steady pulse in gold (at risk), and a solid red fill with a "breached +2d" tag when red (all animation removed under `prefers-reduced-motion`). Branch states (quote, exchange, OBF requisition) appear as a **spur** dropping below the main track — the user literally sees the journey detour and rejoin. Hovering any node shows who moved it, when, and the transition reason from `Repair_Status_History`. A `LOAN_ACTIVE` RO shows a lime companion thread running beneath the rail until return.
- **Compact (queue cards / table rows):** a 96px micro-rail — same geometry, no labels — so a queue of 40 ROs reads as a field of progress bars where the red ones jump out. This replaces status badge soup.

The Rail derives entirely from the shared state machine + history; it never has its own state.

## 4. Application shell

- Left nav (64px icons, expands to 240px): Dashboard, Queues (role-aware), Create Repair, Search, Loans, Warehouse, Reports, Admin, Audit. Role determines visibility.
- Top bar: global search (`/` focuses; accepts IMEI/RO/MSISDN/name; grouped results with keyboard nav), environment chip (MOCK/LIVE integrations), notification bell (SLA alerts), user menu.
- Keyboard-first: `/` search, `c` new repair, `g d` dashboard, `j/k` row nav, `Enter` open, `.` action menu on focused row. Shortcuts overlay on `?`.
- Toasts bottom-right, action-named ("Repair order RO-2026-000132 captured · View"); optimistic updates with rollback on failure.

## 5. Screens

### 5.1 Repair Dashboard
Hero strip of four Asap-bold KPI tiles — Open repairs, SLA at risk (amber), SLA breached (red), Avg repair days — each tile is a button that opens the filtered queue. Below: live status funnel (horizontal bars in workflow accents), aging heat strip (0–3/4–7/8–14/15+), supplier turnaround mini-leaderboard, loan utilization gauge, and a "Needs attention" list (red ROs, overdue loans, failed notifications) with inline actions. Auto-refresh 60s with a quiet "updated 12s ago" stamp.

### 5.2 Create Repair Order (the flow that must be flawless)
Single-page progressive form, not a wizard maze — five collapsible sections that auto-advance:
1. **Device** — IMEI field (auto-focus, scanner-friendly, Luhn-validated as typed, mono). On valid IMEI the POS card slides in: model, invoice, sale date, and a **warranty verdict banner** (green "In warranty — 214 days remaining" / red "Out of warranty"). Override control behind a click, mandatory reason.
2. **Customer** — prefilled from CLM; corporate accounts show account-manager chip ("notifications CC J. Ramsamy").
3. **Fault & condition** — category select, description, condition checklist with tap-targets (screen/housing/buttons/liquid indicator), accessories received chips, photo upload (drag/drop → DMS, thumbnails inline).
4. **Workflow** — auto-suggested (Warranty/OOW/OBF — OBF offered automatically when invoice ≤ OBF window) with the routing consequence spelled out in one sentence.
5. **Review & capture** — summary card, "Capture repair order" primary button → success screen with RO number (huge, mono, copy button), printable acknowledgment, Note_01 confirmation, and "Issue loan device" shortcut.
Target: an experienced agent completes capture in under 90 seconds.

### 5.3 Repair Order detail
Three-zone layout. **Header:** customer + device identity row (all identifiers mono/copyable), workflow chip, full Journey Rail. **Left (60%):** activity feed — a single chronological stream interleaving status changes (rendered as Rail-node markers), comments (chat-style, with "customer-visible" toggle that previews the Note_03 SMS before sending), notifications sent (with delivery status and resend), documents added, ledger postings. Filterable by type. Composer pinned at bottom. **Right (40%):** stacked panels — **Actions** (rendered from the machine's allowed-events response: the buttons shown are exactly the legal transitions for this user's role; disabled states explain why, e.g. "Closure blocked — loan device EM-LN-0042 not returned"), Quote panel (OOW), Exchange panel, Loan panel, Documents grid, SLA panel (clock, pauses, history).

### 5.4 CX Agent work queue
Saved-filter tabs (My follow-ups / Awaiting customer / SLA risk / All open). Table: compact rail, RO, customer, device, store, days open, SLA chip, last activity. Row expand (Space) shows last 3 feed items without leaving the queue. Bulk: send reminder, assign, export. Default sort: red → gold → oldest.

### 5.5 Warehouse console
Tabbed: **Dispatch** (build manifests by scanning IMEIs — scan, row appears, running count; dispatch prints manifest PDF), **Receive** (scan against expected manifest, exceptions highlighted), **Requisitions** (OBF transfers with status stepper), **Faulty pools** (per-pool tables with supplier-return manifest builder), **Loan approvals** (request cards with one-click approve/assign device).

### 5.6 Stock loan management
Pool overview (available/on-loan/refurb/retired donut + tier breakdown), active loans table with overdue highlighted (gold > 14d, red > 30d, reminder action), issue/return flows with condition checklists side-by-side (out vs in) and damage-flag path.

### 5.7 Search results
Grouped panels (Repair orders / Customers / Devices / Loans), each row with compact rail and key identifiers; `Enter` opens, `Cmd/Ctrl-Enter` opens in background. Recent searches remembered locally.

### 5.8 Admin & Audit
Admin: users/roles, SLA policies, holiday calendar, suppliers/centers/stores, notification template editor (placeholder validation + live preview with sample RO + version history). Audit explorer: filterable `Audit_Event` timeline with before/after diff viewer, export.

## 6. States, motion, and quality floor

- Every screen ships designed **empty** ("No repairs in this queue — nice work" with the next useful action), **loading** (skeletons that mirror final layout), and **error** (problem-code-mapped message + retry) states.
- Motion: 150–200ms ease-out for panel/row transitions; the Rail fill animates 400ms on state change — the one orchestrated moment. Nothing else moves ambiently. All motion gated by `prefers-reduced-motion`.
- Quality floor: WCAG AA contrast on all token pairs, visible focus rings (`--focus-ring`), full keyboard operability, 1280px-optimized but responsive to 1024px (warehouse tablets); print stylesheets for acknowledgment, manifest, quote, credit note.
