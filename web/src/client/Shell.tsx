'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { api } from './lib/api';
import { signInWithGoogle, signOut, supabase } from './lib/auth';
import { errMsg } from './lib/chain';
import { UserCtx, type User } from './ui';

const NAV = [
  ['/host', 'Host'],
  ['/host/pair', 'Pasang Box'],
  ['/host/earnings', 'Penghasilan'],
  ['/advertiser', 'Pengiklan'],
  ['/advertiser/new', 'Buat Kampanye'],
  ['/admin', 'Admin'],
] as const;

function AccountBox({ user, ready }: { user: User | null; ready: boolean }) {
  const [err, setErr] = useState('');
  if (!ready) return null;
  if (!user)
    return (
      <div className="row">
        <button className="btn black" onClick={() => signInWithGoogle().catch((e) => setErr(errMsg(e)))}>
          Masuk dengan Google
        </button>
        {err && <span className="badge err">{err}</span>}
      </div>
    );
  return (
    <div className="row">
      <span className="badge info">
        {user.email}
        {user.isAdmin ? ' · admin' : ''}
      </span>
      <button className="btn sm white" onClick={() => signOut()}>
        Keluar
      </button>
    </div>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Sesi Supabase (termasuk token dari redirect OAuth Google) -> profil akun dari backend.
    const load = (hasSession: boolean) =>
      (hasSession ? api<User>('/me').catch(() => null) : Promise.resolve(null)).then((u) => {
        setUser(u);
        setReady(true);
      });
    void supabase().auth.getSession().then(({ data }) => load(!!data.session));
    const { data } = supabase().auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') void load(!!session);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Link internal di halaman berupa <a href="/..."> biasa: arahkan lewat router (navigasi client-side).
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    const href = a?.getAttribute('href');
    if (!a || !href?.startsWith('/') || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    router.push(href);
  };

  return (
    <UserCtx.Provider value={{ user, ready }}>
      <header className="top">
        <Link className="logo" href="/">
          MINI-VIDEOTRON
        </Link>
        <nav className="nav">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className={pathname === href ? 'on' : ''}>
              {label}
            </Link>
          ))}
        </nav>
        <AccountBox user={user} ready={ready} />
      </header>
      <main className="wrap" onClick={onClick}>
        {children}
      </main>
    </UserCtx.Provider>
  );
}
