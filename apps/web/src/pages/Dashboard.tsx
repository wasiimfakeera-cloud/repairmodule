import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { ErrorState, SkeletonRows } from '../components/ui';
import { RO_STATUS_LABELS } from '@rms/shared';
import type { RoStatus } from '@rms/shared';

interface Summary {
  kpis: { open_count: number; amber_count: number; red_count: number; avg_repair_days: number | null };
  funnel: { status: string; n: number }[];
  aging: { bucket: string; n: number }[];
}

/** Count-up animation for KPI numbers (Apple-style). Falls back to instant if reduced motion. */
function CountUp({ value }: { value: number | string }) {
  const target = typeof value === 'number' ? value : NaN;
  const [n, setN] = useState(Number.isNaN(target) ? 0 : 0);
  const raf = useRef(0);
  useEffect(() => {
    if (Number.isNaN(target)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setN(target); return; }
    const start = performance.now();
    const dur = 700;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setN(Math.round(target * eased));
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [target]);
  return <>{Number.isNaN(target) ? value : n}</>;
}

export function Dashboard() {
  const navigate = useNavigate();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<Summary>('/api/v1/dashboard/summary'),
    refetchInterval: 60_000,
  });

  if (isLoading) return <SkeletonRows rows={8} />;
  if (isError || !data) return <ErrorState message="Could not load dashboard" onRetry={() => refetch()} />;

  const tiles = [
    { label: 'Open repairs', value: data.kpis.open_count ?? 0, to: '/queue?open=true', color: 'var(--ink-900)' },
    { label: 'SLA at risk', value: data.kpis.amber_count ?? 0, to: '/queue?sla=AMBER', color: 'var(--sla-amber)' },
    { label: 'SLA breached', value: data.kpis.red_count ?? 0, to: '/queue?sla=RED', color: 'var(--emtel-red-text)' },
    { label: 'Avg repair days', value: data.kpis.avg_repair_days ?? '—', to: '/queue', color: 'var(--sla-good)' },
  ];

  const maxFunnel = Math.max(1, ...data.funnel.map((f) => f.n));

  return (
    <div className="flex flex-col gap-6">
      <div className="anim-fade-up">
        <h1 className="text-3xl font-bold tracking-tight">Repair dashboard</h1>
        <p className="text-sm" style={{ color: 'var(--ink-600)' }}>Live across the service pipeline — updated every 60 seconds.</p>
      </div>
      <div className="grid grid-cols-4 gap-4">
        {tiles.map((t, i) => (
          <button
            key={t.label}
            type="button"
            className={`card card-hover p-6 text-left anim-fade-up d${i + 1}`}
            onClick={() => navigate(t.to)}
          >
            <div className="text-5xl font-bold tracking-tight" style={{ color: t.color }}>
              <CountUp value={t.value} />
            </div>
            <div className="text-sm mt-2" style={{ color: 'var(--ink-600)' }}>{t.label}</div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-4 anim-fade-up d4">
        <div className="card p-5">
          <h2 className="font-semibold mb-3">Live status funnel</h2>
          <div className="flex flex-col gap-2">
            {data.funnel.map((f) => (
              <button
                key={f.status}
                type="button"
                className="flex items-center gap-3 text-sm group"
                onClick={() => navigate(`/queue?status=${f.status}`)}
              >
                <span className="w-36 text-right" style={{ color: 'var(--ink-600)' }}>
                  {RO_STATUS_LABELS[f.status as RoStatus] ?? f.status}
                </span>
                <div className="flex-1 h-5 rounded" style={{ background: 'var(--surface-2)' }}>
                  <div
                    className="h-5 rounded group-hover:opacity-80"
                    style={{ width: `${(f.n / maxFunnel) * 100}%`, background: 'var(--wf-warranty)' }}
                  />
                </div>
                <span className="w-8 font-semibold">{f.n}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="card p-5">
          <h2 className="font-semibold mb-3">Aging (open repairs, days)</h2>
          <div className="flex gap-3">
            {['0-3', '4-7', '8-14', '15+'].map((bucket) => {
              const n = data.aging.find((a) => a.bucket === bucket)?.n ?? 0;
              const heat =
                bucket === '15+' ? 'var(--sla-red)' : bucket === '8-14' ? 'var(--sla-amber)' : 'var(--sla-good)';
              return (
                <div key={bucket} className="flex-1 rounded-lg p-4 text-center" style={{ background: 'var(--surface-2)' }}>
                  <div className="text-2xl font-bold" style={{ color: heat }}>{n}</div>
                  <div className="text-xs mt-1" style={{ color: 'var(--ink-600)' }}>{bucket} days</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
