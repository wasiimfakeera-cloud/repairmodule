/** API client with JWT auth + Idempotency-Key on mutations. */
import { useAuthStore } from './auth';

const BASE = import.meta.env.VITE_API_URL ?? '';

export class ApiProblem extends Error {
  constructor(
    public status: number,
    public code: string,
    public title: string,
    public detail?: string,
  ) {
    super(detail ?? title);
  }
}

export async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; idempotencyKey?: string } = {},
): Promise<T> {
  const { accessToken } = useAuthStore.getState();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const method = opts.method ?? 'GET';
  if (method !== 'GET' && opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  if (res.status === 401 && path !== '/api/v1/auth/login') {
    useAuthStore.getState().logout();
    throw new ApiProblem(401, 'AUTH_INVALID', 'Session expired');
  }
  if (!res.ok) {
    const problem = (await res.json().catch(() => ({}))) as {
      code?: string;
      title?: string;
      detail?: string;
    };
    throw new ApiProblem(res.status, problem.code ?? 'INTERNAL', problem.title ?? 'Request failed', problem.detail);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
