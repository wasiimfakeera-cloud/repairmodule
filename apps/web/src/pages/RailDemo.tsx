/** Storybook-style demo route showing JourneyRail in every state — Build plan Phase 3. */
import { JourneyRail } from '../components/JourneyRail';
import { RO_STATUSES } from '@rms/shared';
import type { SlaState, WorkflowType } from '@rms/shared';

export function RailDemo() {
  const combos: { wf: WorkflowType; sla: SlaState }[] = [
    { wf: 'WARRANTY', sla: 'GREEN' },
    { wf: 'OOW', sla: 'AMBER' },
    { wf: 'OBF', sla: 'RED' },
  ];
  return (
    <div className="flex flex-col gap-4 max-w-4xl">
      <h1 className="text-xl font-bold">Journey Rail — all states</h1>
      {combos.map(({ wf, sla }) => (
        <div key={wf} className="card p-5">
          <h2 className="font-semibold mb-3">{wf} · SLA {sla}</h2>
          <div className="flex flex-col gap-4">
            {RO_STATUSES.map((s) => (
              <div key={s}>
                <div className="text-xs mono mb-1" style={{ color: 'var(--ink-400)' }}>{s}</div>
                <JourneyRail status={s} workflowType={wf} slaState={sla} loanActive={s === 'UNDER_REPAIR'} size="full" />
              </div>
            ))}
          </div>
          <h3 className="font-semibold mt-4 mb-2 text-sm">Compact</h3>
          <div className="flex gap-3 flex-wrap">
            {RO_STATUSES.map((s) => (
              <JourneyRail key={s} status={s} workflowType={wf} slaState={sla} size="compact" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
