# Test data — device lookup (mock POS)

Until the Main POS query/API is supplied, the device lookup resolves against a
curated mock dataset (`apps/api/src/adapters/mockPosData.ts`). Every device below
can be found **by Sales Transaction Number** *or* **by its IMEI**, and the warranty
verdict is computed live. IMEIs are Luhn-valid.

## Handsets (Mobile Phones, Tablets, Wearables…)

| Sales Txn No. | IMEI | Device | Warranty |
|---|---|---|---|
| `SO-2026-1001` | `357990010000116` | Samsung Galaxy S25 | In warranty |
| `SO-2026-1002` | `357990010000298` | Apple iPhone 16 Pro | In warranty |
| `SO-2026-1003` | `357990010000371` | Samsung Galaxy Tab S10 | Out of warranty |
| `SO-2026-1004` | `357990010000454` | Apple Watch Series 10 | In warranty |

## Fixed Wireless (Router, Camera, Wifi Extenders…)

| Sales Txn No. | IMEI | Device | Warranty |
|---|---|---|---|
| `SO-2026-2001` | `860123450000178` | Huawei B535 4G Router | In warranty |
| `SO-2026-2002` | `860123450000251` | TP-Link Tapo C200 Camera | In warranty |
| `SO-2026-2003` | `860123450000335` | TP-Link RE650 Wifi Extender | Out of warranty |

## How to verify each path on the Create Repair screen

1. **By Sales transaction** — tab *Sales transaction* → enter e.g. `SO-2026-2001` → **Query**. The device card + warranty banner appear and the IMEI is filled in automatically.
2. **By IMEI** — tab *IMEI* → enter e.g. `357990010000116`. The POS card resolves (these mock IMEIs and all seeded `Device_Master` IMEIs both work).
3. **Manual entry** — tab *Manual entry* (or click *Enter manually* after a no-match). Type brand, model and a Luhn-valid IMEI. Any unused number from the table works, or use a fresh one.

> Note: each IMEI can have only one *open* repair order at a time (domain rule 1).
> Close or use a different IMEI for repeated test captures.

## Customer CRM lookup (live Huawei CBS)

`57271967` returns a real corporate customer (Ernst & Young) from the live CRM —
use it to exercise the customer card + repair-contact pre-fill. Any unknown
number (e.g. `99999999`) drives the manual customer fallback.
