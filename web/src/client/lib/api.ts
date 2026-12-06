import { accessToken } from './auth';

/** Same-origin Next.js route handlers. */
export const API = '/api';

export class ApiErr extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

const ADMIN_KEY = 'admin-api-key';

// sessionStorage hanya ada di browser; saat render server (SSR) helper ini mengembalikan nilai kosong.
const store = () => (typeof window === 'undefined' ? null : window.sessionStorage);

export const getAdminKey = () => store()?.getItem(ADMIN_KEY) ?? '';
export const setAdminKey = (k: string) => store()?.setItem(ADMIN_KEY, k);

interface Opts {
  method?: string;
  body?: unknown;
  form?: FormData;
  admin?: boolean;
}

/** Fetch ke backend dengan access token Supabase (login Google) bila ada; admin opsional via `x-admin-api-key`. */
export async function api<T = any>(path: string, o: Opts = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const token = typeof window === 'undefined' ? null : await accessToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (o.admin && getAdminKey()) headers['x-admin-api-key'] = getAdminKey();
  const res = await fetch(`${API}${path}`, {
    method: o.method ?? (o.body !== undefined || o.form ? 'POST' : 'GET'),
    headers,
    body: o.form ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiErr(res.status, json?.error?.code ?? 'HTTP_ERROR', json?.error?.message ?? `HTTP ${res.status}`, json?.error?.details);
  }
  return json as T;
}
