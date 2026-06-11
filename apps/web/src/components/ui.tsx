/** Small shared UI atoms: mono identifier with copy, chips, states. */
import { useState } from 'react';
import { Check, Copy, Inbox, RefreshCw, TriangleAlert } from 'lucide-react';
import type { SlaState, WorkflowType } from '@rms/shared';

export function MonoId({ value, className = '' }: { value: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={`mono inline-flex items-center gap-1 hover:underline ${className}`}
      title="Copy"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
    >
      {value}
      {copied ? <Check size={12} style={{ color: 'var(--sla-good)' }} /> : <Copy size={12} style={{ color: 'var(--ink-400)' }} />}
    </button>
  );
}

export function WorkflowChip({ type }: { type: WorkflowType }) {
  const colors: Record<WorkflowType, string> = {
    WARRANTY: 'var(--wf-warranty)',
    OOW: 'var(--wf-oow)',
    OBF: 'var(--wf-obf)',
  };
  const labels: Record<WorkflowType, string> = { WARRANTY: 'Warranty', OOW: 'Out of warranty', OBF: 'OBF' };
  return (
    <span
      className="px-2 py-0.5 rounded-full text-xs font-semibold text-white"
      style={{ background: colors[type] }}
    >
      {labels[type]}
    </span>
  );
}

export function SlaChip({ state }: { state: SlaState }) {
  const map: Record<SlaState, { bg: string; fg: string; label: string }> = {
    GREEN: { bg: 'var(--surface-2)', fg: 'var(--sla-good)', label: 'On track' },
    AMBER: { bg: 'var(--surface-2)', fg: 'var(--sla-amber)', label: 'At risk' },
    RED: { bg: 'var(--sla-red-bg)', fg: 'var(--emtel-red-text)', label: 'Breached' },
  };
  const m = map[state];
  return (
    <span className="px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: m.bg, color: m.fg }}>
      {m.label}
    </span>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 gap-2" style={{ color: 'var(--ink-400)' }}>
      <Inbox size={36} strokeWidth={1.2} />
      <div className="font-semibold" style={{ color: 'var(--ink-600)' }}>{title}</div>
      {hint && <div className="text-sm">{hint}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 gap-3">
      <TriangleAlert size={36} strokeWidth={1.2} style={{ color: 'var(--emtel-red-text)' }} />
      <div className="font-semibold">{message}</div>
      {onRetry && (
        <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={onRetry}>
          <RefreshCw size={14} /> Retry
        </button>
      )}
    </div>
  );
}

export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2 p-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton h-8 w-full" />
      ))}
    </div>
  );
}
