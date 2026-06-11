/** Warehouse console — UIUX §5.5: dispatch manifests (scan-driven), requisitions, pools. Dark night-shift toggle. */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Moon, Sun } from 'lucide-react';
import { api, ApiProblem } from '../lib/api';
import { EmptyState, ErrorState, MonoId, SkeletonRows } from '../components/ui';

interface Manifest { manifest_id: number; manifest_number: string; direction: string; from_location: string; to_location: string; status: string; line_count: number }
interface Requisition { requisition_id: number; req_number: string; ro_number: string; from_location: string; to_location: string; model: string; status: string }
interface Pools { counts: { current_location: string; n: number }[]; poolDevices: { imei: string; current_location: string; movement_type: string; as_of: string }[] }

type Tab = 'manifests' | 'requisitions' | 'pools';

export function Warehouse() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('manifests');
  const [scanImei, setScanImei] = useState('');
  const [activeManifest, setActiveManifest] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [dark, setDark] = useState(() => localStorage.getItem('rms-theme') === 'dark');

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : '';
    localStorage.setItem('rms-theme', dark ? 'dark' : 'light');
    return () => { document.documentElement.dataset.theme = ''; };
  }, [dark]);

  const manifests = useQuery({ queryKey: ['manifests'], queryFn: () => api<{ items: Manifest[] }>('/api/v1/manifests') });
  const requisitions = useQuery({ queryKey: ['requisitions'], queryFn: () => api<{ items: Requisition[] }>('/api/v1/requisitions') });
  const pools = useQuery({ queryKey: ['pools'], queryFn: () => api<Pools>('/api/v1/pools') });

  const createManifest = useMutation({
    mutationFn: () =>
      api<{ manifestId: number; manifestNumber: string }>('/api/v1/manifests', {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: { direction: 'TO_CENTER', fromLocation: 'WAREHOUSE:MAIN', toLocation: 'CENTER:1' },
      }),
    onSuccess: (r) => {
      setActiveManifest(r.manifestId);
      setMsg(`Manifest ${r.manifestNumber} opened — scan IMEIs below`);
      void qc.invalidateQueries({ queryKey: ['manifests'] });
    },
  });

  const scan = useMutation({
    mutationFn: () =>
      api<{ roNumber: string }>(`/api/v1/manifests/${activeManifest}/lines`, {
        method: 'POST', idempotencyKey: crypto.randomUUID(), body: { imei: scanImei },
      }),
    onSuccess: (r) => {
      setMsg(`Added ${scanImei} (${r.roNumber})`);
      setScanImei('');
      void qc.invalidateQueries({ queryKey: ['manifests'] });
    },
    onError: (e) => setMsg(e instanceof ApiProblem ? e.message : 'Scan failed'),
  });

  const advance = (kind: 'manifests' | 'requisitions', id: number) =>
    api(`/api/v1/${kind}/${id}/advance`, { method: 'POST', idempotencyKey: crypto.randomUUID() })
      .then(() => qc.invalidateQueries({ queryKey: [kind] }))
      .catch((e) => setMsg(e instanceof ApiProblem ? e.message : 'Failed'));

  const tabBtn = (t: Tab, label: string) => (
    <button
      key={t}
      type="button"
      className="px-4 py-1.5 rounded-full text-sm font-medium"
      style={{
        background: tab === t ? 'var(--emtel-black)' : 'var(--surface-1)',
        color: tab === t ? '#fff' : 'var(--ink-600)',
        border: '1px solid var(--line)',
      }}
      onClick={() => setTab(t)}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-bold">Warehouse console</h1>
        <div className="flex gap-1 ml-4">{tabBtn('manifests', 'Dispatch')}{tabBtn('requisitions', 'Requisitions')}{tabBtn('pools', 'Pools')}</div>
        <button type="button" className="btn-secondary ml-auto inline-flex items-center gap-2 text-sm" onClick={() => setDark(!dark)}>
          {dark ? <Sun size={14} /> : <Moon size={14} />} {dark ? 'Day' : 'Night shift'}
        </button>
      </div>
      {msg && <div className="text-sm px-3 py-2 rounded-lg card">{msg}</div>}

      {tab === 'manifests' && (
        <div className="flex flex-col gap-3">
          <div className="card p-4 flex items-end gap-3">
            <button type="button" className="btn-primary" onClick={() => createManifest.mutate()}>New manifest (→ RC1)</button>
            {activeManifest && (
              <>
                <label className="text-sm font-medium">
                  Scan IMEI onto MF #{activeManifest}
                  <input
                    className="mono w-56"
                    value={scanImei}
                    maxLength={15}
                    onChange={(e) => setScanImei(e.target.value.replace(/\D/g, ''))}
                    onKeyDown={(e) => { if (e.key === 'Enter' && scanImei.length === 15) scan.mutate(); }}
                    placeholder="scan or type, Enter adds"
                  />
                </label>
                <button type="button" className="btn-secondary" disabled={scanImei.length !== 15} onClick={() => scan.mutate()}>Add</button>
              </>
            )}
          </div>
          <div className="card overflow-hidden">
            {manifests.isLoading && <SkeletonRows rows={4} />}
            {manifests.isError && <ErrorState message="Could not load manifests" onRetry={() => manifests.refetch()} />}
            {manifests.data?.items.length === 0 && <EmptyState title="No manifests yet" />}
            {(manifests.data?.items.length ?? 0) > 0 && (
              <table className="w-full text-sm">
                <thead><tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
                  <th className="px-3 py-2 font-medium">Manifest</th><th className="px-3 py-2 font-medium">Direction</th>
                  <th className="px-3 py-2 font-medium">Route</th><th className="px-3 py-2 font-medium">Lines</th>
                  <th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2" /></tr></thead>
                <tbody>
                  {manifests.data!.items.map((m) => (
                    <tr key={m.manifest_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
                      <td className="px-3 py-2"><MonoId value={m.manifest_number} /></td>
                      <td className="px-3 py-2">{m.direction.replaceAll('_', ' ')}</td>
                      <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{m.from_location} → {m.to_location}</td>
                      <td className="px-3 py-2">{m.line_count}</td>
                      <td className="px-3 py-2 font-semibold">{m.status}</td>
                      <td className="px-3 py-2 flex gap-2">
                        {m.status === 'OPEN' && (
                          <button type="button" className="btn-secondary text-xs" onClick={() => setActiveManifest(m.manifest_id)}>Scan</button>
                        )}
                        {m.status !== 'RECEIVED' && (
                          <button type="button" className="btn-secondary text-xs" onClick={() => advance('manifests', m.manifest_id)}>
                            {m.status === 'OPEN' ? 'Dispatch' : 'Receive'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'requisitions' && (
        <div className="card overflow-hidden">
          {requisitions.isLoading && <SkeletonRows rows={4} />}
          {requisitions.data?.items.length === 0 && <EmptyState title="No requisitions" hint="OBF replacements raise requisitions automatically when store stock is short." />}
          {(requisitions.data?.items.length ?? 0) > 0 && (
            <table className="w-full text-sm">
              <thead><tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
                <th className="px-3 py-2 font-medium">Req</th><th className="px-3 py-2 font-medium">RO</th>
                <th className="px-3 py-2 font-medium">Model</th><th className="px-3 py-2 font-medium">Route</th>
                <th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2" /></tr></thead>
              <tbody>
                {requisitions.data!.items.map((r) => (
                  <tr key={r.requisition_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
                    <td className="px-3 py-2"><MonoId value={r.req_number} /></td>
                    <td className="px-3 py-2"><MonoId value={r.ro_number} /></td>
                    <td className="px-3 py-2">{r.model}</td>
                    <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{r.from_location} → {r.to_location}</td>
                    <td className="px-3 py-2 font-semibold">{r.status}</td>
                    <td className="px-3 py-2">
                      {!['RECEIVED', 'CANCELLED'].includes(r.status) && (
                        <button type="button" className="btn-secondary text-xs" onClick={() => advance('requisitions', r.requisition_id)}>
                          Advance →
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'pools' && (
        <div className="grid grid-cols-2 gap-4">
          <div className="card p-5">
            <h2 className="font-semibold mb-2">IMEI locations (live from ledger)</h2>
            {pools.data?.counts.map((c) => (
              <div key={c.current_location} className="flex justify-between text-sm py-1 border-b" style={{ borderColor: 'var(--line)' }}>
                <span className="mono">{c.current_location}</span><span className="font-semibold">{c.n}</span>
              </div>
            ))}
          </div>
          <div className="card p-5">
            <h2 className="font-semibold mb-2">Pool devices</h2>
            {pools.data?.poolDevices.length === 0 && <EmptyState title="Pools are empty" />}
            {pools.data?.poolDevices.map((d) => (
              <div key={d.imei} className="flex justify-between text-sm py-1 border-b" style={{ borderColor: 'var(--line)' }}>
                <MonoId value={d.imei} /><span style={{ color: 'var(--ink-600)' }}>{d.current_location}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
