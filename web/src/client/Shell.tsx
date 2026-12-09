'use client';

import { faBars, faXmark } from '@fortawesome/free-solid-svg-icons';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { FaIcon } from './FaIcon';
import { api } from './lib/api';
import { signInWithGoogle, signOut, supabase } from './lib/auth';
import { errMsg } from './lib/chain';
import { Logo } from './Logo';
import { UserCtx, type User } from './ui';

// Menu digabung per kebutuhan; subTautan muncul saat kursor atau fokus ada di tombol induk.
const MENUS = [
  { label: 'Mulai', items: [['/host/pair', 'Pasang STB'], ['/advertiser/new', 'Buat Iklan']] },
  { label: 'Kelola', items: [['/host', 'Pemilik TV'], ['/admin', 'Admin']] },
  { label: 'Pantau', items: [['/host/earnings', 'Penghasilan'], ['/advertiser', 'Pengiklan']] },
];

function AccountBox({ user, ready }: { user: User | null; ready: boolean }) {
  const [err, setErr] = useState('');
  if (!ready) return null;
  if (!user)
    return (
      <div className="row">
        <button className="btn black" onClick={() => signInWithGoogle().catch((e) => setErr(errMsg(e)))}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/google.svg" alt="" width={24} height={24} />
          <span>Masuk<span className="wide"> dengan Google</span></span>
        </button>
        {err && <span className="badge err">{err}</span>}
      </div>
    );
  return (
    <div className="row">
      <span className="avatar" role="img" aria-label={user.email} title={user.isAdmin ? `${user.email} · admin` : user.email}>
        {user.email?.[0]?.toUpperCase()}
      </span>
      <span className="email">{user.email}</span>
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

  // Tabel jadi kartu di HP (globals.css): tiap sel butuh data-label dari header kolomnya.
  useEffect(() => {
    const label = () =>
      document.querySelectorAll('main table').forEach((t) => {
        const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent ?? '');
        t.querySelectorAll('tbody tr').forEach((tr) =>
          [...tr.children].forEach((td, i) => td.getAttribute('data-label') !== heads[i] && td.setAttribute('data-label', heads[i] ?? '')),
        );
      });
    label();
    const mo = new MutationObserver(label);
    mo.observe(document.querySelector('main')!, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);

  // Link internal di halaman berupa <a href="/..."> biasa: arahkan lewat router (navigasi client-side).
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    const href = a?.getAttribute('href');
    if (!a || !href?.startsWith('/') || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    router.push(href);
  };

  const closeDrawer = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('a') && e.currentTarget.matches(':popover-open')) e.currentTarget.hidePopover();
  };

  return (
    <UserCtx.Provider value={{ user, ready }}>
      <header className="top">
        <Link className="logo" href="/" aria-label="gerobox, beranda">
          <Logo variant="gelap" />
        </Link>
        <button type="button" className="burger" popoverTarget="menu" aria-label="Buka menu">
          <FaIcon icon={faBars} />
          <span>Menu</span>
        </button>
        {/* Layar kecil: sidebar (popover bawaan, tutup lewat Esc atau ketuk luar). Layar lebar: bagian dari navbar. */}
        <div className="drawer" id="menu" popover="auto" onClick={closeDrawer}>
          <button type="button" className="drawer-close" popoverTarget="menu" popoverTargetAction="hide" aria-label="Tutup menu">
            <FaIcon icon={faXmark} />
          </button>
          {/* blur: menu yang dibuka lewat fokus harus tertutup setelah tautannya dipilih. */}
          <nav
            className="nav"
            onClick={() => (document.activeElement as HTMLElement | null)?.blur()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') (document.activeElement as HTMLElement | null)?.blur();
            }}
          >
            <Link href="/" className={pathname === '/' ? 'on' : ''}>Beranda</Link>
            {MENUS.map((menu) => (
              <div className="menu" key={menu.label}>
                <button type="button" aria-haspopup="true" className={menu.items.some(([href]) => href === pathname) ? 'on' : ''}>
                  {menu.label}
                </button>
                <div className="submenu">
                  <div>
                    {menu.items.map(([href, label]) => (
                      <Link key={href} href={href} className={pathname === href ? 'on' : ''}>
                        {label}
                      </Link>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </nav>
          <div className="account">
            <AccountBox user={user} ready={ready} />
          </div>
        </div>
      </header>
      <main className="wrap" onClick={onClick}>
        {children}
      </main>
    </UserCtx.Provider>
  );
}
