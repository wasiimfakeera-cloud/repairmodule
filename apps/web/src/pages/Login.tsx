import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiProblem } from '../lib/api';
import { useAuthStore } from '../lib/auth';
import type { SessionUser } from '../lib/auth';

export function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const setSession = useAuthStore((s) => s.setSession);
  const navigate = useNavigate();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<{ accessToken: string; refreshToken: string; user: SessionUser }>(
        '/api/v1/auth/login',
        { method: 'POST', body: { username, password } },
      );
      setSession(res);
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiProblem ? err.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center overflow-hidden" style={{ background: 'var(--emtel-black)' }}>
      {/* Animated aurora — brand red on black, "Feel Free" fluid movement */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        <div className="absolute rounded-full" style={{ width: 620, height: 620, left: '-8%', top: '-18%', background: 'radial-gradient(circle, rgb(255 0 0 / .55), transparent 62%)', filter: 'blur(60px)', animation: 'aurora 18s ease-in-out infinite' }} />
        <div className="absolute rounded-full" style={{ width: 520, height: 520, right: '-6%', bottom: '-14%', background: 'radial-gradient(circle, rgb(196 0 0 / .5), transparent 62%)', filter: 'blur(70px)', animation: 'aurora 22s ease-in-out infinite reverse' }} />
        <div className="absolute rounded-full" style={{ width: 360, height: 360, left: '52%', top: '40%', background: 'radial-gradient(circle, rgb(111 44 145 / .28), transparent 64%)', filter: 'blur(70px)', animation: 'float-slow 16s ease-in-out infinite' }} />
        {/* Curve device */}
        <svg className="absolute right-0 bottom-0 w-1/2 h-1/2 opacity-[0.06]" viewBox="0 0 200 200" preserveAspectRatio="none">
          <path d="M200 0 C 110 0, 60 60, 0 200 L 200 200 Z" fill="#fff" />
        </svg>
      </div>

      <div className="relative z-10 w-full max-w-5xl px-8 grid md:grid-cols-2 gap-10 items-center">
        {/* Hero copy */}
        <div className="text-white anim-fade-up hidden md:block">
          <div className="text-sm font-semibold tracking-[0.2em] uppercase opacity-70 anim-fade-up d1">Emtel · Feel Free</div>
          <h1 className="text-6xl font-bold leading-[1.05] mt-3 anim-fade-up d2">Repair,<br />reimagined.</h1>
          <p className="text-lg opacity-75 mt-5 max-w-md anim-fade-up d3">
            The operator console for the full device service lifecycle — capture, diagnose, refer, and return, with everything traceable by IMEI.
          </p>
        </div>

        {/* Sign-in card */}
        <form onSubmit={submit} className="card glass anim-scale-in p-8 flex flex-col gap-4" style={{ background: 'color-mix(in srgb, var(--surface-1) 86%, transparent)' }}>
          <div>
            <div className="text-3xl font-bold tracking-tight" style={{ color: 'var(--emtel-red)' }}>emtel</div>
            <div className="font-semibold text-lg mt-1">Repair &amp; Device Loan Portal</div>
            <div className="text-sm" style={{ color: 'var(--ink-600)' }}>Sign in with your operator account</div>
          </div>
          <label className="text-sm font-medium">
            Username
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" />
          </label>
          <label className="text-sm font-medium">
            Password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
          {error && (
            <div className="text-sm px-3 py-2 rounded-lg anim-fade-in" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>
              {error}
            </div>
          )}
          <button type="submit" className="btn-primary text-base py-3" disabled={busy || !username || !password}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <div className="text-xs" style={{ color: 'var(--ink-400)' }}>
            UAT demo: store.agent / cx.agent / ho.team / warehouse.mgr / admin / auditor — password Emtel@2026
          </div>
        </form>
      </div>
    </div>
  );
}
