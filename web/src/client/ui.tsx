'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Hex } from 'viem';
import { errMsg, txUrl, type Wallet } from './lib/chain';
import { short } from './lib/format';

// ---- Wallet context ----
export const WalletCtx = createContext<{ wallet: Wallet | null; setWallet: (w: Wallet | null) => void }>({
  wallet: null,
  setWallet: () => {},
});
export const useWallet = () => useContext(WalletCtx);

// ---- Data loading dengan 3 state wajib (loading / empty / error) ----
export interface AsyncState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], pollMs?: number): AsyncState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let alive = true;
    const run = () =>
      fn()
        .then((d) => alive && (setData(d), setError(null)))
        .catch((e) => alive && setError(e))
        .finally(() => alive && setLoading(false));
    void run();
    const id = pollMs ? setInterval(run, pollMs) : undefined;
    return () => {
      alive = false;
      if (id) clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload };
}

export function Async<T>(p: {
  state: AsyncState<T>;
  isEmpty?: (d: T) => boolean;
  empty?: ReactNode;
  children: (d: T) => ReactNode;
}) {
  const { data, error, loading, reload } = p.state;
  if (loading && data === undefined) return <div className="skeleton" aria-busy="true" />;
  if (error && data === undefined)
    return (
      <div className="state err" role="alert">
        <p>Gagal memuat data: {errMsg(error)}</p>
        <button className="btn" onClick={reload}>
          Coba Lagi
        </button>
      </div>
    );
  if (data === undefined) return null;
  if (p.isEmpty?.(data)) return <div className="state">{p.empty}</div>;
  return <>{p.children(data)}</>;
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

// ---- Tombol aksi (tx / API) dengan status jelas ----
export function ActionButton(p: {
  label: string;
  run: (onSent: (h: Hex) => void) => Promise<unknown>;
  className?: string;
  disabled?: boolean;
  onDone?: (r: unknown) => void;
  confirm?: string;
}) {
  const [phase, setPhase] = useState<'idle' | 'wallet' | 'chain' | 'done' | 'err'>('idle');
  const [msg, setMsg] = useState('');
  const go = async () => {
    if (p.confirm && !window.confirm(p.confirm)) return;
    setPhase('wallet');
    setMsg('');
    try {
      const r = await p.run(() => setPhase('chain'));
      setPhase('done');
      p.onDone?.(r);
    } catch (e) {
      setPhase('err');
      setMsg(errMsg(e));
    }
  };
  const busy = phase === 'wallet' || phase === 'chain';
  return (
    <span className="stack" style={{ display: 'inline-block' }}>
      <button className={`btn ${p.className ?? ''}`} disabled={p.disabled || busy} onClick={go}>
        {phase === 'wallet' ? 'Menunggu Konfirmasi...' : phase === 'chain' ? 'Memproses di Chain...' : p.label}
      </button>
      {phase === 'err' && <div className="alert">{msg}</div>}
    </span>
  );
}

export function Hash({ v, n = 6 }: { v?: string | null; n?: number }) {
  if (!v) return <span className="mono">-</span>;
  return (
    <span className="mono" title={v}>
      {short(v, n)}{' '}
      <button className="btn sm white" aria-label="Salin" onClick={() => navigator.clipboard.writeText(v)}>
        salin
      </button>
    </span>
  );
}

export function Tx({ hash }: { hash?: string | null }) {
  const url = txUrl(hash);
  if (!hash) return <span>-</span>;
  return url ? (
    <a className="mono" href={url} target="_blank" rel="noreferrer">
      {short(hash, 6)} ↗
    </a>
  ) : (
    <Hash v={hash} />
  );
}

export function Badge({ kind, children }: { kind: 'ok' | 'warn' | 'err' | 'info' | ''; children: ReactNode }) {
  return <span className={`badge ${kind}`}>{children}</span>;
}

export function NeedWallet({ children }: { children: (w: Wallet) => ReactNode }) {
  const { wallet } = useWallet();
  if (!wallet) return <div className="state">Hubungkan wallet dulu (tombol di kanan atas).</div>;
  return <>{children(wallet)}</>;
}
