'use client';

import { faCheck, faCopy } from '@fortawesome/free-solid-svg-icons';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { FaIcon } from './FaIcon';
import { WarungTvScene } from './Illustrations';
import { signInWithGoogle } from './lib/auth';
import { errMsg, txUrl } from './lib/chain';
import { short } from './lib/format';

// ---- Sesi login Google ----
export interface User {
  email: string;
  /** Id akun berformat address (tanpa wallet); dipakai backend sebagai host/advertiser. */
  account: string;
  isAdmin: boolean;
}
export const UserCtx = createContext<{ user: User | null; ready: boolean }>({ user: null, ready: false });
export const useUser = () => useContext(UserCtx);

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
  if (loading && data === undefined) return <div className="skeleton" role="status" aria-busy="true" aria-label="Memuat data..." />;
  if (error && data === undefined)
    return (
      <div className="state err" role="alert">
        <p>Gagal memuat data: {errMsg(error)}</p>
        <button type="button" className="btn" onClick={reload}>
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

// ---- Tombol aksi (API) dengan status jelas ----
export function ActionButton(p: {
  label: string;
  run: () => Promise<unknown>;
  className?: string;
  disabled?: boolean;
  onDone?: (r: unknown) => void;
  confirm?: string;
}) {
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done' | 'err'>('idle');
  const [msg, setMsg] = useState('');
  const go = async () => {
    if (p.confirm && !window.confirm(p.confirm)) return;
    setPhase('busy');
    setMsg('');
    try {
      const r = await p.run();
      setPhase('done');
      p.onDone?.(r);
    } catch (e) {
      setPhase('err');
      setMsg(errMsg(e));
    }
  };
  const busy = phase === 'busy';
  return (
    <span className="action-btn">
      <button type="button" className={`btn ${p.className ?? ''}`} disabled={p.disabled || busy} onClick={go}>
        {busy ? 'Memproses...' : p.label}
      </button>
      {phase === 'err' && <span className="alert" role="alert">{msg}</span>}
    </span>
  );
}

export function Hash({ v, n = 6 }: { v?: string | null; n?: number }) {
  const [copied, setCopied] = useState(false);
  if (!v) return <span className="mono">-</span>;
  const copy = () => {
    void navigator.clipboard.writeText(v).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <span className="mono" title={v}>
      {short(v, n)}
      <button type="button" className="copy-btn" data-copied={copied ? '1' : undefined} aria-label="Salin" onClick={copy}>
        <FaIcon icon={copied ? faCheck : faCopy} className="copy-ic" />
        <span>{copied ? 'Tersalin' : 'Salin'}</span>
      </button>
    </span>
  );
}

export function Tx({ hash }: { hash?: string | null }) {
  const url = txUrl(hash);
  if (!hash) return <span>-</span>;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" title={hash}>
      lihat ↗
    </a>
  ) : (
    <Hash v={hash} />
  );
}

export function Badge({ kind, plain, children }: { kind: 'ok' | 'warn' | 'err' | 'info' | ''; plain?: boolean; children: ReactNode }) {
  return <span className={`badge ${kind}${plain ? ' plain' : ''}`}>{children}</span>;
}

export function NeedUser({ children }: { children: (u: User) => ReactNode }) {
  const { user, ready } = useUser();
  if (!ready) return <div className="skeleton" role="status" aria-busy="true" aria-label="Memuat akun..." />;
  if (!user)
    return (
      <div className="state">
        <WarungTvScene />
        <p>Masuk dulu untuk melanjutkan.</p>
        <button type="button" className="btn black" onClick={() => signInWithGoogle()}>
          Masuk dengan Google
        </button>
      </div>
    );
  return <>{children(user)}</>;
}

/** Dialog input pengganti window.prompt() agar validasi rapi dan tombol Batal tidak memunculkan galat. */
export function PromptDialog(p: {
  open: boolean;
  title: string;
  description?: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  minLength?: number;
  confirmLabel?: string;
  confirmClass?: string;
  onConfirm: (value: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (p.open) {
      setVal('');
      setErr('');
      setBusy(false);
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [p.open]);

  const trimmed = val.trim();
  const minLen = p.minLength ?? (p.required ? 1 : 0);

  async function submit() {
    if (minLen > 0 && trimmed.length < minLen) {
      setErr(`Isi minimal ${minLen} karakter.`);
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await p.onConfirm(trimmed);
      p.onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className="venue-dialog"
      aria-labelledby="prompt-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) p.onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) p.onClose();
      }}
    >
      {p.open && (
        <form
          className="venue-dialog-inner stack"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div>
            <h2 id="prompt-dialog-title" className="modal-title">{p.title}</h2>
            {p.description && <p className="muted">{p.description}</p>}
          </div>
          <div className="field">
            <label htmlFor="prompt-dialog-input">{p.label}</label>
            <input
              id="prompt-dialog-input"
              value={val}
              placeholder={p.placeholder}
              disabled={busy}
              autoFocus
              onChange={(e) => {
                setVal(e.target.value);
                if (err) setErr('');
              }}
            />
            {minLen > 0 && <span className="help">Wajib diisi (minimal {minLen} karakter).</span>}
          </div>
          {err && <div className="alert" role="alert">{err}</div>}
          <div className="row between">
            <button type="button" className="btn white" disabled={busy} onClick={p.onClose}>Batal</button>
            <button type="submit" className={`btn ${p.confirmClass ?? ''}`} disabled={busy}>
              {busy ? 'Memproses...' : (p.confirmLabel ?? 'Lanjutkan')}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** Track wizard: langkah selesai bercentang, langkah aktif berwarna, sisanya pucat. */
export function Steps({ step, labels }: { step: number; labels: string[] }) {
  return (
    <ol className="track">
      {labels.map((label, i) => (
        <li key={label} className={i + 1 < step ? 'done' : i + 1 === step ? 'on' : ''} aria-current={i + 1 === step ? 'step' : undefined}>
          <span aria-hidden="true">{i + 1 < step ? '✓' : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}
