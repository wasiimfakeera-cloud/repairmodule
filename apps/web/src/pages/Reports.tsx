/** Reports — PRD §8: supplier performance, workflow mix, cost impact, loan utilization. CSV export. */
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { ErrorState, SkeletonRows } from '../components/ui';

interface Reports {
  supplierPerformance: { supplier: string | null; total: number; avg_days: number | null; exchanges: number; obf_count: number }[];
  workflowMix: { workflow_type: string; n: number }[];
  costImpact: { credit_note_cents: number; credit_notes: number };
  loanUtilization: { pool_status: string; n: number }[];
}

const mur = (cents: number) => `MUR ${(cents / 100).toLocaleString('en-MU', { minimumFractionDigits: 2 })}`;

export function ReportsPage() {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['reports'], queryFn: () => api<Reports>('/api/v1/reports') });

  if (isLoading) return <SkeletonRows rows={8} />;
  if (isError || !data) return <ErrorState message="Could not load reports" onRetry={() => refetch()} />;

  const exportCsv = () => {
    const csv = ['supplier,total,avg_days,exchanges,obf_count']
      .concat(data.supplierPerformance.map((s) => `${s.supplier ?? 'Unknown'},${s.total},${s.avg_days ?? ''},${s.exchanges},${s.obf_count}`))
      .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'supplier-performance.csv';
    a.click();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center">
        <h1 className="text-xl font-bold">Reports</h1>
        <button type="button" className="btn-secondary ml-auto text-sm" onClick={exportCsv}>Export CSV</button>
      </div>

      <div className="card overflow-hidden">
        <div className="px-4 py-3 font-semibold border-b" style={{ borderColor: 'var(--line)' }}>Supplier performance</div>
        <table className="w-full text-sm">
          <thead><tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
            <th className="px-3 py-2 font-medium">Supplier</th><th className="px-3 py-2 font-medium">Repairs</th>
            <th className="px-3 py-2 font-medium">Avg days</th><th className="px-3 py-2 font-medium">Exchanges</th>
            <th className="px-3 py-2 font-medium">OBF</th></tr></thead>
          <tbody>
            {data.supplierPerformance.map((s, i) => (
              <tr key={i} className="border-t" style={{ borderColor: 'var(--line)' }}>
                <td className="px-3 py-2">{s.supplier ?? 'Unknown'}</td>
                <td className="px-3 py-2">{s.total}</td>
                <td className="px-3 py-2">{s.avg_days ?? '—'}</td>
                <td className="px-3 py-2">{s.exchanges}</td>
                <td className="px-3 py-2">{s.obf_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div className="card p-5">
          <h2 className="font-semibold mb-2">Warranty vs OOW vs OBF</h2>
          {data.workflowMix.map((w) => (
            <div key={w.workflow_type} className="flex justify-between text-sm py-1"><span>{w.workflow_type}</span><span className="font-semibold">{w.n}</span></div>
          ))}
        </div>
        <div className="card p-5">
          <h2 className="font-semibold mb-2">Credit-note impact</h2>
          <div className="text-3xl font-bold">{mur(data.costImpact.credit_note_cents)}</div>
          <div className="text-sm mt-1" style={{ color: 'var(--ink-600)' }}>{data.costImpact.credit_notes} credit notes issued</div>
        </div>
        <div className="card p-5">
          <h2 className="font-semibold mb-2">Loan pool</h2>
          {data.loanUtilization.map((l) => (
            <div key={l.pool_status} className="flex justify-between text-sm py-1"><span>{l.pool_status.replaceAll('_', ' ')}</span><span className="font-semibold">{l.n}</span></div>
          ))}
        </div>
      </div>
    </div>
  );
}
