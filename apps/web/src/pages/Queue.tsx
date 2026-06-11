import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNowStrict } from 'date-fns';
import { api } from '../lib/api';
import { JourneyRail } from '../components/JourneyRail';
import { EmptyState, ErrorState, MonoId, SkeletonRows, SlaChip, WorkflowChip } from '../components/ui';
import type { RoStatus, SlaState, WorkflowType } from '@rms/shared';

interface QueueRow {
  repair_order_id: number;
  ro_number: string;
  status: RoStatus;
  workflow_type: WorkflowType;
  sla_state: SlaState;
  loan_active: boolean;
  current_imei: string;
  customer_name: string;
  brand: string;
  model: string;
  store_name: string;
  created_at: string;
}

export function Queue() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [cursor, setCursor] = useState(0);

  const qs = new URLSearchParams();
  if (params.get('status')) qs.set('status', params.get('status')!);
  if (params.get('sla')) qs.set('sla', params.get('sla')!);
  qs.set('open', params.get('open') ?? 'true');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['queue', qs.toString()],
    queryFn: () => api<{ items: QueueRow[] }>(`/api/v1/repair-orders?${qs}`),
  });

  const items = data?.items ?? [];

  // j/k row navigation, Enter to open — UIUX §4
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'j') setCursor((c) => Math.min(c + 1, items.length - 1));
      if (e.key === 'k') setCursor((c) => Math.max(c - 1, 0));
      if (e.key === 'Enter' && items[cursor]) navigate(`/repairs/${items[cursor].repair_order_id}`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, cursor, navigate]);

  const filters: { label: string; set: () => void; active: boolean }[] = [
    { label: 'All open', set: () => setParams({}), active: !params.get('sla') && !params.get('status') },
    { label: 'SLA risk', set: () => setParams({ sla: 'AMBER' }), active: params.get('sla') === 'AMBER' },
    { label: 'Breached', set: () => setParams({ sla: 'RED' }), active: params.get('sla') === 'RED' },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-bold">Work queue</h1>
        <div className="flex gap-1 ml-4">
          {filters.map((f) => (
            <button
              key={f.label}
              type="button"
              onClick={f.set}
              className="px-3 py-1 rounded-full text-sm font-medium"
              style={{
                background: f.active ? 'var(--emtel-black)' : 'var(--surface-1)',
                color: f.active ? '#fff' : 'var(--ink-600)',
                border: '1px solid var(--line)',
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="ml-auto text-xs" style={{ color: 'var(--ink-400)' }}>
          <span className="mono">j/k</span> navigate · <span className="mono">Enter</span> open
        </div>
      </div>

      <div className="card overflow-hidden">
        {isLoading && <SkeletonRows />}
        {isError && <ErrorState message="Could not load queue" onRetry={() => refetch()} />}
        {!isLoading && !isError && items.length === 0 && (
          <EmptyState title="No repairs in this queue — nice work" hint="New captures will appear here." />
        )}
        {items.length > 0 && (
          <table className="w-full text-sm">
            <thead>
              <tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
                <th className="px-3 py-2 font-medium">Journey</th>
                <th className="px-3 py-2 font-medium">RO</th>
                <th className="px-3 py-2 font-medium">Customer</th>
                <th className="px-3 py-2 font-medium">Device</th>
                <th className="px-3 py-2 font-medium">Store</th>
                <th className="px-3 py-2 font-medium">Age</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">SLA</th>
              </tr>
            </thead>
            <tbody>
              {items.map((ro, i) => (
                <tr
                  key={ro.repair_order_id}
                  className="border-t cursor-pointer hover:bg-[var(--surface-2)]"
                  style={{
                    borderColor: 'var(--line)',
                    background: i === cursor ? 'var(--emtel-red-tint)' : undefined,
                    height: 32,
                  }}
                  onClick={() => navigate(`/repairs/${ro.repair_order_id}`)}
                >
                  <td className="px-3 py-1.5">
                    <JourneyRail
                      size="compact"
                      status={ro.status}
                      workflowType={ro.workflow_type}
                      slaState={ro.sla_state}
                      loanActive={Boolean(ro.loan_active)}
                    />
                  </td>
                  <td className="px-3 py-1.5"><MonoId value={ro.ro_number} /></td>
                  <td className="px-3 py-1.5">{ro.customer_name}</td>
                  <td className="px-3 py-1.5">{ro.brand} {ro.model}</td>
                  <td className="px-3 py-1.5" style={{ color: 'var(--ink-600)' }}>{ro.store_name}</td>
                  <td className="px-3 py-1.5" style={{ color: 'var(--ink-600)' }}>
                    {formatDistanceToNowStrict(new Date(ro.created_at))}
                  </td>
                  <td className="px-3 py-1.5"><WorkflowChip type={ro.workflow_type} /></td>
                  <td className="px-3 py-1.5"><SlaChip state={ro.sla_state} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
