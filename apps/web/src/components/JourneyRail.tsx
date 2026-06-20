/**
 * Repair Journey Rail — signature element (UIUX §3). Full size on RO detail,
 * compact 96px micro-rail on queue rows. Derives entirely from status + history.
 */
import { RO_STATUS_LABELS } from '@rms/shared';
import type { RoStatus, SlaState, WorkflowType } from '@rms/shared';

/** Revised journey: shop → HO → diagnosis → repair (in-house or via service centre) → QC → pickup. */
const CORE_PATH: RoStatus[] = [
  'REPAIR_CAPTURED',
  'DISPATCHED_TO_HO',
  'HO_RECEIVED',
  'UNDER_DIAGNOSIS',
  'UNDER_REPAIR',
  'UNDER_TESTING',
  'REPAIRED',
  'AWAITING_CUSTOMER_PICKUP',
  'REPAIR_CLOSED',
];

/** Branch (spur) statuses drop below the main track between anchor nodes. */
const SPUR_ANCHOR: Partial<Record<RoStatus, number>> = {
  REFERRED_TO_SC: 4, // service-centre detour parallels in-house repair
  AT_SERVICE_CENTER: 4,
  AWAITING_QUOTE: 3,
  QUOTE_SENT: 3,
  QUOTE_APPROVED: 3,
  QUOTE_REJECTED: 3,
  EXCHANGE_PROPOSED: 5,
  EXCHANGE_APPROVED: 5,
  EXCHANGE_COMPLETED: 5,
  REFUND_INITIATED: 5,
  CREDIT_NOTE_ISSUED: 5,
  NOT_REPAIRED: 5,
  DISPATCHED_TO_SHOWROOM: 7, // return-to-showroom detour rejoins at pickup
  AT_SHOWROOM: 7,
  REPAIR_ACCEPTED: 2, // legacy rows
};

const WF_VAR: Record<WorkflowType, string> = {
  WARRANTY: 'var(--wf-warranty)',
  OOW: 'var(--wf-oow)',
  OBF: 'var(--wf-obf)',
};
const SLA_VAR: Record<SlaState, string> = {
  GREEN: 'var(--sla-good)',
  AMBER: 'var(--sla-amber)',
  RED: 'var(--sla-red)',
};

export interface HistoryEntry {
  to_status: string;
  actor_name?: string;
  actor_role?: string;
  occurred_at: string;
  reason?: string | null;
}

interface RailProps {
  status: RoStatus;
  workflowType: WorkflowType;
  slaState: SlaState;
  loanActive?: boolean;
  history?: HistoryEntry[];
  size?: 'full' | 'compact';
}

function progressIndex(status: RoStatus): { idx: number; isSpur: boolean } {
  const core = CORE_PATH.indexOf(status);
  if (core >= 0) return { idx: core, isSpur: false };
  return { idx: SPUR_ANCHOR[status] ?? 1, isSpur: true };
}

export function JourneyRail({ status, workflowType, slaState, loanActive, history, size = 'full' }: RailProps) {
  const { idx, isSpur } = progressIndex(status);
  const accent = WF_VAR[workflowType];
  const heat = SLA_VAR[slaState];
  const closed = status === 'REPAIR_CLOSED';
  const activeClass =
    slaState === 'GREEN' ? 'rail-active-good' : slaState === 'AMBER' ? 'rail-active-amber' : '';

  if (size === 'compact') {
    const pct = closed ? 100 : ((idx + (isSpur ? 0.5 : 0)) / (CORE_PATH.length - 1)) * 100;
    return (
      <div className="w-24" title={`${RO_STATUS_LABELS[status]} · SLA ${slaState}`}>
        <div className="h-1.5 rounded-full" style={{ background: 'var(--surface-2)' }}>
          <div
            className={`h-1.5 rounded-full ${activeClass}`}
            style={{ width: `${pct}%`, background: slaState === 'RED' ? heat : accent }}
          />
        </div>
        {loanActive && <div className="h-0.5 mt-0.5 rounded-full" style={{ background: 'var(--wf-loan)' }} />}
      </div>
    );
  }

  const historyFor = (s: RoStatus): HistoryEntry | undefined =>
    history?.filter((h) => h.to_status === s).at(-1);

  return (
    <div className="py-2">
      <div className="flex items-center">
        {CORE_PATH.map((s, i) => {
          const reached = i <= idx || closed;
          const isCurrent = !isSpur && i === idx && !closed;
          const h = historyFor(s);
          return (
            <div key={s} className="flex items-center" style={{ flex: i === 0 ? '0 0 auto' : '1 1 0' }}>
              {i > 0 && (
                <div
                  className={`h-1 flex-1 ${i === idx && !closed ? activeClass : ''}`}
                  style={{
                    background:
                      i <= idx || closed
                        ? i === idx && !closed && slaState === 'RED'
                          ? heat
                          : accent
                        : 'var(--surface-2)',
                  }}
                />
              )}
              <div
                className="relative group"
                tabIndex={0}
                aria-label={`${RO_STATUS_LABELS[s]}${h ? ` — ${h.actor_name ?? ''} ${new Date(h.occurred_at).toLocaleString('en-MU', { timeZone: 'Indian/Mauritius' })}` : ''}`}
              >
                <div
                  className="w-4 h-4 rounded-full border-2"
                  style={{
                    background: reached ? (isCurrent && slaState === 'RED' ? heat : accent) : 'var(--surface-1)',
                    borderColor: reached ? (isCurrent && slaState === 'RED' ? heat : accent) : 'var(--line)',
                    boxShadow: isCurrent ? `0 0 0 4px ${slaState === 'RED' ? 'var(--sla-red-bg)' : 'var(--surface-2)'}` : undefined,
                  }}
                />
                {h && (
                  <div className="absolute z-10 hidden group-hover:block group-focus:block top-6 left-1/2 -translate-x-1/2 card px-3 py-2 text-xs whitespace-nowrap">
                    <div className="font-semibold">{RO_STATUS_LABELS[s]}</div>
                    <div style={{ color: 'var(--ink-600)' }}>
                      {h.actor_name} · {h.actor_role}
                    </div>
                    <div className="mono" style={{ color: 'var(--ink-400)' }}>
                      {new Date(h.occurred_at).toLocaleString('en-MU', { timeZone: 'Indian/Mauritius' })}
                    </div>
                    {h.reason && <div style={{ color: 'var(--ink-600)' }}>{h.reason}</div>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex mt-1 text-[11px]" style={{ color: 'var(--ink-400)' }}>
        {CORE_PATH.map((s, i) => (
          <div key={s} className={i === 0 ? 'flex-none' : 'flex-1 text-right'}>
            <span style={{ color: !isSpur && i === idx && !closed ? 'var(--ink-900)' : undefined, fontWeight: !isSpur && i === idx && !closed ? 600 : 400 }}>
              {RO_STATUS_LABELS[s]}
            </span>
          </div>
        ))}
      </div>
      {isSpur && (
        <div className="flex items-center gap-2 mt-2 ml-[14%]">
          <div className="w-6 h-3 border-l-2 border-b-2 rounded-bl" style={{ borderColor: accent }} />
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-semibold ${activeClass}`}
            style={{
              background: slaState === 'RED' ? 'var(--sla-red-bg)' : 'var(--surface-2)',
              color: slaState === 'RED' ? 'var(--emtel-red-text)' : 'var(--ink-900)',
              border: `1.5px solid ${slaState === 'RED' ? heat : accent}`,
            }}
          >
            {RO_STATUS_LABELS[status]}
          </span>
          <span className="text-xs" style={{ color: 'var(--ink-400)' }}>
            branch — rejoins main journey
          </span>
        </div>
      )}
      {loanActive && (
        <div className="flex items-center gap-2 mt-2">
          <div className="h-1 flex-1 rounded-full" style={{ background: 'var(--wf-loan)' }} />
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'var(--wf-loan)', color: 'var(--ink-900)' }}>
            LOAN ACTIVE
          </span>
        </div>
      )}
    </div>
  );
}
