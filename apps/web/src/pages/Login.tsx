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
    <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--surface-0)' }}>
      <form onSubmit={submit} className="card w-96 p-8 flex flex-col gap-4">
        <div>
          <div className="text-2xl font-bold" style={{ color: 'var(--emtel-red)' }}>emtel</div>
          <div className="font-semibold text-lg mt-1">Repair & Device Loan Portal</div>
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
          <div className="text-sm px-3 py-2 rounded-lg" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>
            {error}
          </div>
        )}
        <button type="submit" className="btn-primary" disabled={busy || !username || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="text-xs" style={{ color: 'var(--ink-400)' }}>
          UAT demo: store.agent / cx.agent / repair.staff / warehouse.mgr / admin / auditor — password Emtel@2026
        </div>
      </form>
    </div>
  );
}
