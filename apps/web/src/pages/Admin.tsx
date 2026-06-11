/** Admin — UIUX §5.8: template editor (versioned, live preview), SLA policies, holidays, users. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiProblem } from '../lib/api';
import { SkeletonRows } from '../components/ui';

interface Template { template_id: number; note_code: string; audience: string; channel: string; language: string; version: number; subject: string | null; body: string; active: boolean }
interface SlaPolicy { sla_policy_id: number; workflow_type: string; target_business_days: number; amber_pct: number }
interface Holiday { holiday_date: string; name: string }
interface User { app_user_id: number; username: string; full_name: string; email: string; active: boolean; roles: string[] }

const SAMPLE = { customerName: 'Anisha Ramgoolam', roNumber: 'RO-2026-000123', device: 'Samsung Galaxy S25', store: 'Emtel Store Quatre Bornes', status: 'UNDER_REPAIR', comment: 'Parts arrived, repair resumes today' };
const preview = (body: string) => body.replace(/\{\{(\w+)\}\}/g, (_, k: string) => (SAMPLE as Record<string, string>)[k] ?? `{{${k}}}`);

type Tab = 'templates' | 'sla' | 'holidays' | 'users';

export function Admin() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('templates');
  const [editing, setEditing] = useState<Template | null>(null);
  const [body, setBody] = useState('');
  const [msg, setMsg] = useState('');

  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api<{ items: Template[] }>('/api/v1/templates') });
  const sla = useQuery({ queryKey: ['sla'], queryFn: () => api<{ items: SlaPolicy[] }>('/api/v1/admin/sla-policies') });
  const holidays = useQuery({ queryKey: ['holidays'], queryFn: () => api<{ items: Holiday[] }>('/api/v1/admin/holidays') });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<{ items: User[] }>('/api/v1/admin/users') });

  const saveTemplate = useMutation({
    mutationFn: () =>
      api<{ version: number }>('/api/v1/templates', {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: {
          noteCode: editing!.note_code, audience: editing!.audience, channel: editing!.channel,
          language: editing!.language.trim(), subject: editing!.subject ?? undefined, body,
        },
      }),
    onSuccess: (r) => {
      setMsg(`Saved as version ${r.version}`);
      setEditing(null);
      void qc.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (e) => setMsg(e instanceof ApiProblem ? e.message : 'Save failed'),
  });

  const tabBtn = (t: Tab, label: string) => (
    <button key={t} type="button" className="px-4 py-1.5 rounded-full text-sm font-medium"
      style={{ background: tab === t ? 'var(--emtel-black)' : 'var(--surface-1)', color: tab === t ? '#fff' : 'var(--ink-600)', border: '1px solid var(--line)' }}
      onClick={() => setTab(t)}>{label}</button>
  );

  // latest version per template key
  const latest = (templates.data?.items ?? []).filter(
    (t, _, all) => t.version === Math.max(...all.filter((x) => x.note_code === t.note_code && x.audience === t.audience && x.channel === t.channel && x.language === t.language).map((x) => x.version)),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-bold">Admin</h1>
        <div className="flex gap-1 ml-4">{tabBtn('templates', 'Templates')}{tabBtn('sla', 'SLA policies')}{tabBtn('holidays', 'Holidays')}{tabBtn('users', 'Users')}</div>
      </div>
      {msg && <div className="text-sm px-3 py-2 rounded-lg card">{msg}</div>}

      {tab === 'templates' && (
        <div className="grid grid-cols-2 gap-4 items-start">
          <div className="card overflow-hidden">
            {templates.isLoading && <SkeletonRows rows={6} />}
            <table className="w-full text-sm">
              <thead><tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
                <th className="px-3 py-2 font-medium">Code</th><th className="px-3 py-2 font-medium">Audience</th>
                <th className="px-3 py-2 font-medium">Channel</th><th className="px-3 py-2 font-medium">v</th><th className="px-3 py-2" /></tr></thead>
              <tbody>
                {latest.map((t) => (
                  <tr key={t.template_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
                    <td className="px-3 py-2 mono">{t.note_code}</td>
                    <td className="px-3 py-2">{t.audience}</td>
                    <td className="px-3 py-2">{t.channel}</td>
                    <td className="px-3 py-2">{t.version}</td>
                    <td className="px-3 py-2">
                      <button type="button" className="btn-secondary text-xs" onClick={() => { setEditing(t); setBody(t.body); setMsg(''); }}>Edit</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editing && (
            <div className="card p-5 flex flex-col gap-3">
              <h2 className="font-semibold mono">{editing.note_code} · {editing.audience} · {editing.channel}</h2>
              <textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
              <div className="text-xs" style={{ color: 'var(--ink-400)' }}>
                Placeholders: customerName, roNumber, device, store, status, comment
              </div>
              <div className="rounded-lg p-3 text-sm" style={{ background: 'var(--surface-2)' }}>
                <div className="text-xs font-semibold mb-1" style={{ color: 'var(--ink-400)' }}>LIVE PREVIEW (sample RO)</div>
                {preview(body)}
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn-primary" disabled={saveTemplate.isPending} onClick={() => saveTemplate.mutate()}>
                  Save as new version
                </button>
                <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'sla' && (
        <div className="card p-5 max-w-xl">
          {sla.data?.items.map((p) => (
            <div key={p.sla_policy_id} className="flex items-center gap-3 py-2 border-b" style={{ borderColor: 'var(--line)' }}>
              <span className="w-28 font-semibold">{p.workflow_type}</span>
              <label className="text-sm flex items-center gap-2">
                Target
                <input
                  type="number" className="w-20" defaultValue={p.target_business_days}
                  onBlur={(e) =>
                    api(`/api/v1/admin/sla-policies/${p.sla_policy_id}`, {
                      method: 'PUT', idempotencyKey: crypto.randomUUID(),
                      body: { targetBusinessDays: Number(e.target.value), amberPct: p.amber_pct },
                    }).then(() => setMsg(`${p.workflow_type} SLA updated`))
                  }
                />
                business days · amber at {p.amber_pct}%
              </label>
            </div>
          ))}
        </div>
      )}

      {tab === 'holidays' && (
        <div className="card p-5 max-w-xl">
          {holidays.data?.items.map((h) => (
            <div key={h.holiday_date} className="flex justify-between text-sm py-1.5 border-b" style={{ borderColor: 'var(--line)' }}>
              <span className="mono">{h.holiday_date.slice(0, 10)}</span><span>{h.name}</span>
            </div>
          ))}
          <HolidayAdd onAdded={() => { void qc.invalidateQueries({ queryKey: ['holidays'] }); }} />
        </div>
      )}

      {tab === 'users' && (
        <div className="card overflow-hidden max-w-3xl">
          <table className="w-full text-sm">
            <thead><tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
              <th className="px-3 py-2 font-medium">Username</th><th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Roles</th><th className="px-3 py-2 font-medium">Active</th></tr></thead>
            <tbody>
              {users.data?.items.map((u) => (
                <tr key={u.app_user_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
                  <td className="px-3 py-2 mono">{u.username}</td>
                  <td className="px-3 py-2">{u.full_name}</td>
                  <td className="px-3 py-2">{u.roles.join(', ')}</td>
                  <td className="px-3 py-2">{u.active ? 'Yes' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function HolidayAdd({ onAdded }: { onAdded: () => void }) {
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  return (
    <div className="flex items-end gap-2 mt-3">
      <label className="text-sm font-medium">Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="text-sm font-medium">Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <button
        type="button" className="btn-secondary" disabled={!date || name.length < 2}
        onClick={() =>
          api('/api/v1/admin/holidays', { method: 'POST', idempotencyKey: crypto.randomUUID(), body: { date, name } }).then(() => {
            setDate(''); setName(''); onAdded();
          })
        }
      >
        Add
      </button>
    </div>
  );
}
