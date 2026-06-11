/** Audit explorer — filterable Audit_Event timeline with before/after diff, plus notification log + resend. */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { EmptyState, SkeletonRows } from '../components/ui';
import { useAuthStore } from '../lib/auth';

interface AuditEvent { audit_id: number; action: string; entity_type: string; entity_id: number; before_json: string | null; after_json: string | null; occurred_at: string; actor: string }
interface Notification { notification_id: number; ro_number: string | null; note_code: string; channel: string; recipient: string; status: string; rendered_body: string | null; attempted_at: string }

const fmtMU = (iso: string) => new Date(iso).toLocaleString('en-MU', { timeZone: 'Indian/Mauritius', dateStyle: 'medium', timeStyle: 'short' });

export function Audit() {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canResend = user?.roles.some((r) => r === 'CX_AGENT' || r === 'ADMIN');
  const [tab, setTab] = useState<'audit' | 'notifications'>('audit');
  const [expanded, setExpanded] = useState<number | null>(null);

  const audit = useQuery({ queryKey: ['audit'], queryFn: () => api<{ items: AuditEvent[] }>('/api/v1/audit-events') });
  const notifications = useQuery({ queryKey: ['notif-log'], queryFn: () => api<{ items: Notification[] }>('/api/v1/notifications') });

  const exportCsv = () => {
    const rows = audit.data?.items ?? [];
    const csv = ['audit_id,actor,action,entity_type,entity_id,occurred_at']
      .concat(rows.map((r) => `${r.audit_id},${r.actor},${r.action},${r.entity_type},${r.entity_id},${r.occurred_at}`))
      .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'audit-events.csv';
    a.click();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-bold">Audit & notifications</h1>
        <div className="flex gap-1 ml-4">
          {(['audit', 'notifications'] as const).map((t) => (
            <button key={t} type="button" className="px-4 py-1.5 rounded-full text-sm font-medium"
              style={{ background: tab === t ? 'var(--emtel-black)' : 'var(--surface-1)', color: tab === t ? '#fff' : 'var(--ink-600)', border: '1px solid var(--line)' }}
              onClick={() => setTab(t)}>{t === 'audit' ? 'Audit events' : 'Notification log'}</button>
          ))}
        </div>
        {tab === 'audit' && <button type="button" className="btn-secondary ml-auto text-sm" onClick={exportCsv}>Export CSV</button>}
      </div>

      {tab === 'audit' && (
        <div className="card overflow-hidden">
          {audit.isLoading && <SkeletonRows rows={6} />}
          {audit.data?.items.length === 0 && <EmptyState title="No audit events yet" hint="Privileged actions (overrides, template edits, role grants) appear here." />}
          {(audit.data?.items ?? []).map((e) => (
            <div key={e.audit_id} className="border-t px-4 py-2 text-sm" style={{ borderColor: 'var(--line)' }}>
              <button type="button" className="w-full text-left flex gap-4 items-center" onClick={() => setExpanded(expanded === e.audit_id ? null : e.audit_id)}>
                <span className="mono text-xs" style={{ color: 'var(--ink-400)' }}>{fmtMU(e.occurred_at)}</span>
                <span className="font-semibold">{e.action}</span>
                <span style={{ color: 'var(--ink-600)' }}>{e.entity_type} #{e.entity_id}</span>
                <span className="ml-auto" style={{ color: 'var(--ink-600)' }}>{e.actor}</span>
              </button>
              {expanded === e.audit_id && (
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <pre className="rounded-lg p-3 text-xs overflow-auto" style={{ background: 'var(--surface-2)' }}>
                    BEFORE{'\n'}{e.before_json ? JSON.stringify(JSON.parse(e.before_json), null, 2) : '—'}
                  </pre>
                  <pre className="rounded-lg p-3 text-xs overflow-auto" style={{ background: 'var(--surface-2)' }}>
                    AFTER{'\n'}{e.after_json ? JSON.stringify(JSON.parse(e.after_json), null, 2) : '—'}
                  </pre>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'notifications' && (
        <div className="card overflow-hidden">
          {notifications.isLoading && <SkeletonRows rows={6} />}
          {(notifications.data?.items ?? []).map((n) => (
            <div key={n.notification_id} className="border-t px-4 py-2 text-sm flex gap-4 items-center" style={{ borderColor: 'var(--line)' }}>
              <span className="mono text-xs" style={{ color: 'var(--ink-400)' }}>{fmtMU(n.attempted_at)}</span>
              <span className="mono">{n.ro_number ?? '—'}</span>
              <span className="font-semibold">{n.note_code}</span>
              <span>{n.channel} → <span className="mono">{n.recipient}</span></span>
              <span style={{ color: n.status === 'SENT' ? 'var(--sla-good)' : 'var(--emtel-red-text)', fontWeight: 600 }}>{n.status}</span>
              <span className="flex-1 truncate" style={{ color: 'var(--ink-400)' }} title={n.rendered_body ?? ''}>{n.rendered_body}</span>
              {canResend && (
                <button type="button" className="btn-secondary text-xs"
                  onClick={() =>
                    api(`/api/v1/notifications/${n.notification_id}/resend`, { method: 'POST', idempotencyKey: crypto.randomUUID() })
                      .then(() => qc.invalidateQueries({ queryKey: ['notif-log'] }))
                  }>
                  Resend
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
