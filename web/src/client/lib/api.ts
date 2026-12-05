import type { Wallet } from './chain';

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

const TOKEN_KEY = 'siwe-token';
const ADMIN_KEY = 'admin-api-key';

// sessionStorage hanya ada di browser; saat render server (SSR) helper ini mengembalikan nilai kosong.
const store = () => (typeof window === 'undefined' ? null : window.sessionStorage);

export const getToken = (addr: string) => {
  const t = JSON.parse(store()?.getItem(TOKEN_KEY) ?? 'null');
  return t?.address === addr ? (t.token as string) : null;
};
export const getAdminKey = () => store()?.getItem(ADMIN_KEY) ?? '';
export const setAdminKey = (k: string) => store()?.setItem(ADMIN_KEY, k);

interface Opts {
  method?: string;
  body?: unknown;
  form?: FormData;
  wallet?: Wallet | null;
  admin?: boolean;
}

/** Fetch ke backend: JWT SIWE bila ada, fallback `x-wallet-address` (DEMO_MODE); admin via `x-admin-api-key`. */
export async function api<T = any>(path: string, o: Opts = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  if (o.wallet) {
    const token = getToken(o.wallet.address);
    if (token) headers.authorization = `Bearer ${token}`;
    else headers['x-wallet-address'] = o.wallet.address;
  }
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

/** SIWE ringan: nonce -> personal_sign -> JWT (PRD Backend §3.1). */
export async function siweLogin(w: Wallet) {
  const { nonce } = await api<{ nonce: string }>('/auth/nonce', { body: { address: w.address } });
  const message = `Sign in to DePIN Ads\nNonce: ${nonce}`;
  const signature = await w.client.signMessage({ account: w.client.account!, message });
  const r = await api<{ token: string; address: string; role: string }>('/auth/verify', {
    body: { address: w.address, message, signature },
  });
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ address: r.address, token: r.token }));
  return r;
}
