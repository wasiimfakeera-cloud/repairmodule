/** Stock loan management — UIUX §5.6: pool overview, active loans with overdue heat, issue/return. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, ApiProblem } from '../lib/api';
import { EmptyState, ErrorState, MonoId, SkeletonRows } from '../components/ui';
import { useAuthStore } from '../lib/auth';

interface PoolDevice { loan_device_id: number; imei: string; brand: string; model: string; tier: string; pool_status: string }
interface Loan {
  loan_id: number; repair_order_id: number; ro_number: string; customer_name: string;
  loan_imei: string; brand: string; model: string; tier: string; days_out: number; returned_at: string | null;
}

export function Loans() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const isWarehouse = user?.roles.some((r) => r === 'WAREHOUSE_MANAGER' || r === 'ADMIN');
  const [issueRoId, setIssueRoId] = useState('');
  const [issueTier, setIssueTier] = useState('ENTRY');
  const [error, setError] = useState('');
  const [returnLoanId, setReturnLoanId] = useState<number | null>(null);
  const [returnDamage, setReturnDamage] = useState(false);

  const returnLoan = useMutation({
    mutationFn: (loanId: number) =>
      api(`/api/v1/loans/${loanId}/return`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: { damageNoted: returnDamage },
      }),
    onSuccess: () => {
      setReturnLoanId(null);
      setReturnDamage(false);
      void qc.invalidateQueries({ queryKey: ['loans'] });
      void qc.invalidateQueries({ queryKey: ['loan-pool'] });
    },
  });

  const pool = useQuery({ queryKey: ['loan-pool'], queryFn: () => api<{ items: PoolDevice[] }>('/api/v1/loan-pool') });
  const loans = useQuery({ queryKey: ['loans'], queryFn: () => api<{ items: Loan[] }>('/api/v1/loans') });

  const issue = useMutation({
    mutationFn: () =>
      api('/api/v1/loans', {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: { repairOrderId: Number(issueRoId), tier: issueTier },
      }),
    onSuccess: () => {
      setError('');
      setIssueRoId('');
      void qc.invalidateQueries({ queryKey: ['loans'] });
      void qc.invalidateQueries({ queryKey: ['loan-pool'] });
    },
    onError: (e) => setError(e instanceof ApiProblem ? e.message : 'Issue failed'),
  });

  const statusCounts = (pool.data?.items ?? []).reduce<Record<string, number>>((acc, d) => {
    acc[d.pool_status] = (acc[d.pool_status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-bold">Stock on loan</h1>

      <div className="grid grid-cols-4 gap-4">
        {(['AVAILABLE', 'ON_LOAN', 'REFURB_CHECK', 'RETIRED'] as const).map((s) => (
          <div key={s} className="card p-4 text-center">
            <div className="text-3xl font-bold">{statusCounts[s] ?? 0}</div>
            <div className="text-xs mt-1" style={{ color: 'var(--ink-600)' }}>{s.replaceAll('_', ' ')}</div>
          </div>
        ))}
      </div>

      {isWarehouse && (
        <div className="card p-5 flex items-end gap-3">
          <label className="text-sm font-medium">
            Repair order ID
            <input className="mono w-40" value={issueRoId} onChange={(e) => setIssueRoId(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="text-sm font-medium">
            Tier
            <select value={issueTier} onChange={(e) => setIssueTier(e.target.value)} className="w-36">
              <option value="ENTRY">ENTRY</option><option value="MID">MID</option><option value="FLAGSHIP">FLAGSHIP</option>
            </select>
          </label>
          <button type="button" className="btn-primary" disabled={!issueRoId || issue.isPending} onClick={() => issue.mutate()}>
            Approve & issue loan
          </button>
          {error && <span className="text-sm" style={{ color: 'var(--emtel-red-text)' }}>{error}</span>}
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="px-4 py-3 font-semibold border-b" style={{ borderColor: 'var(--line)' }}>Active loans</div>
        {loans.isLoading && <SkeletonRows rows={4} />}
        {loans.isError && <ErrorState message="Could not load loans" onRetry={() => loans.refetch()} />}
        {loans.data?.items.length === 0 && <EmptyState title="No active loans" hint="Issue a loan from any open repair order." />}
        {(loans.data?.items.length ?? 0) > 0 && (
          <table className="w-full text-sm">
            <thead>
              <tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
                <th className="px-3 py-2 font-medium">RO</th>
                <th className="px-3 py-2 font-medium">Customer</th>
                <th className="px-3 py-2 font-medium">Loan device</th>
                <th className="px-3 py-2 font-medium">IMEI</th>
                <th className="px-3 py-2 font-medium">Days out</th>
                <th className="px-3 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {loans.data!.items.map((l) => (
                <tr key={l.loan_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
                  <td className="px-3 py-2">
                    <button type="button" className="mono hover:underline" onClick={() => navigate(`/repairs/${l.repair_order_id}`)}>
                      {l.ro_number}
                    </button>
                  </td>
                  <td className="px-3 py-2">{l.customer_name}</td>
                  <td className="px-3 py-2">{l.brand} {l.model} ({l.tier})</td>
                  <td className="px-3 py-2"><MonoId value={l.loan_imei} /></td>
                  <td className="px-3 py-2">
                    <span
                      className="px-2 py-0.5 rounded-full text-xs font-bold"
                      style={{
                        background: l.days_out > 30 ? 'var(--sla-red-bg)' : 'var(--surface-2)',
                        color: l.days_out > 30 ? 'var(--emtel-red-text)' : l.days_out > 14 ? 'var(--sla-amber)' : 'var(--ink-600)',
                      }}
                    >
                      {l.days_out}d{l.days_out > 14 ? ' · overdue' : ''}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <button type="button" className="btn-secondary text-xs" onClick={() => { setReturnLoanId(l.loan_id); setReturnDamage(false); }}>
                      Return
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {returnLoanId !== null && (
        <div className="fixed inset-0 z-40 flex items-center justify-center" style={{ background: 'rgb(17 17 17 / 0.4)' }} onClick={() => setReturnLoanId(null)}>
          <div className="card p-6 w-[30rem] flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-semibold text-lg">Record loan return</h2>
            <p className="text-sm" style={{ color: 'var(--ink-600)' }}>Confirm the loan device has been returned and flag any damage found on inspection.</p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="w-auto" checked={returnDamage} onChange={(e) => setReturnDamage(e.target.checked)} />
              Damage noted on the returned loan device
            </label>
            <div className="flex gap-2 justify-end pt-1">
              <button type="button" className="btn-secondary" onClick={() => setReturnLoanId(null)}>Cancel</button>
              <button type="button" className="btn-primary" disabled={returnLoan.isPending} onClick={() => returnLoan.mutate(returnLoanId)}>
                {returnLoan.isPending ? 'Recording…' : 'Confirm return'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
