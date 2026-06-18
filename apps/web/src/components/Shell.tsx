/** App shell — UIUX §4: red brand bar with curve device, icon nav, global search (`/`), shortcuts. */
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3, ClipboardList, LayoutDashboard, LogOut, PlusCircle, Search as SearchIcon,
  Settings, ShieldCheck, Smartphone, Wrench,
} from 'lucide-react';
import { useAuthStore } from '../lib/auth';
import { api } from '../lib/api';
import { MonoId } from './ui';
import { ROLE_LABELS } from '@rms/shared';

interface SearchResults {
  repairOrders: { repair_order_id: number; ro_number: string; status: string; customer_name: string; brand: string; model: string }[];
  customers: { customer_id: number; full_name: string; msisdn: string | null }[];
  devices: { device_id: number; imei: string; brand: string; model: string }[];
}

function GlobalSearch() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const { data } = useQuery({
    queryKey: ['search', q],
    queryFn: () => api<SearchResults>(`/api/v1/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
    staleTime: 10_000,
  });

  return (
    <div className="relative w-96">
      <SearchIcon size={15} className="absolute left-3 top-2.5" style={{ color: 'var(--ink-400)' }} />
      <input
        ref={inputRef}
        value={q}
        placeholder="Search IMEI / RO / MSISDN / name   ( / )"
        className="pl-9"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && data && (
        <div className="absolute z-30 mt-1 w-full card max-h-96 overflow-auto py-1">
          {data.repairOrders.length === 0 && data.customers.length === 0 && data.devices.length === 0 && (
            <div className="px-3 py-2 text-sm" style={{ color: 'var(--ink-400)' }}>No matches</div>
          )}
          {data.repairOrders.map((ro) => (
            <button
              key={ro.repair_order_id}
              type="button"
              className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] text-sm flex justify-between"
              onMouseDown={() => navigate(`/repairs/${ro.repair_order_id}`)}
            >
              <span><span className="mono font-semibold">{ro.ro_number}</span> · {ro.customer_name}</span>
              <span style={{ color: 'var(--ink-400)' }}>{ro.brand} {ro.model}</span>
            </button>
          ))}
          {data.devices.map((d) => (
            <div key={d.device_id} className="px-3 py-2 text-sm flex justify-between">
              <span className="mono">{d.imei}</span>
              <span style={{ color: 'var(--ink-400)' }}>{d.brand} {d.model}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Shell() {
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'c') navigate('/repairs/new');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  const canCreate = user?.roles.some((r) => r === 'STORE_AGENT' || r === 'CX_AGENT' || r === 'ADMIN');
  const navItem = ({ isActive }: { isActive: boolean }) => `nav-link ${isActive ? 'active' : ''}`;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Brand bar — Emtel Red with white curve device (sanctioned placement 1 of 3) */}
      <header
        className="sticky top-0 z-30 relative flex items-center gap-6 px-6 h-14 text-white overflow-hidden"
        style={{ background: 'linear-gradient(100deg, var(--emtel-red-deep), var(--emtel-red) 55%, var(--emtel-red-deep))', boxShadow: '0 1px 0 rgb(0 0 0 / .08), 0 8px 24px rgb(255 0 0 / .15)' }}
      >
        <svg className="absolute right-0 top-0 h-full pointer-events-none" viewBox="0 0 120 56" aria-hidden="true" preserveAspectRatio="none">
          <path d="M120 0 C 70 0, 44 18, 0 56 L 120 56 Z" fill="rgba(255,255,255,0.10)" />
          <path d="M120 0 C 84 0, 58 22, 18 56 L 120 56 Z" fill="rgba(255,255,255,0.06)" />
        </svg>
        <div className="font-bold tracking-tight text-xl z-10">emtel <span className="font-normal opacity-80 text-base">RMS</span></div>
        <GlobalSearch />
        <div className="ml-auto flex items-center gap-4 text-sm z-10">
          <span className="px-2.5 py-0.5 rounded-full bg-white/20 text-xs font-semibold tracking-wide">MOCK</span>
          <span className="opacity-95">{user?.fullName} · {user?.roles.map((r) => ROLE_LABELS[r]).join(', ')}</span>
          <button type="button" title="Sign out" className="p-1.5 rounded-lg hover:bg-white/15 transition-colors" onClick={logout}><LogOut size={16} /></button>
        </div>
      </header>

      <div className="flex flex-1">
        <nav className="w-56 p-3 flex flex-col gap-1 border-r glass" style={{ borderColor: 'var(--line)' }}>
          <NavLink to="/" end className={navItem}><LayoutDashboard size={17} /> Dashboard</NavLink>
          <NavLink to="/queue" className={navItem}><ClipboardList size={17} /> Work queue</NavLink>
          {canCreate && <NavLink to="/repairs/new" className={navItem}><PlusCircle size={17} /> Create repair</NavLink>}
          <NavLink to="/loans" className={navItem}><Smartphone size={17} /> Loans</NavLink>
          <NavLink to="/reports" className={navItem}><BarChart3 size={17} /> Reports</NavLink>
          {user?.roles.some((r) => r === 'ADMIN') && (
            <NavLink to="/admin" className={navItem}><Settings size={17} /> Admin</NavLink>
          )}
          {user?.roles.some((r) => ['ADMIN', 'AUDITOR', 'CX_AGENT'].includes(r)) && (
            <NavLink to="/audit" className={navItem}><ShieldCheck size={17} /> Audit</NavLink>
          )}
          <NavLink to="/rail-demo" className={navItem}><Wrench size={17} /> Rail demo</NavLink>
          <div className="mt-auto px-3 py-2 text-xs" style={{ color: 'var(--ink-400)' }}>
            Shortcuts: <span className="mono">/</span> search · <span className="mono">c</span> new repair
          </div>
        </nav>
        <main className="flex-1 p-6 overflow-auto" style={{ background: 'var(--surface-0)' }}>
          <div key={location.pathname} className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

export function IdentifierRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-sm">
      <span style={{ color: 'var(--ink-400)' }}>{label} </span>
      <MonoId value={value} />
    </div>
  );
}
