'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import type { Hex } from 'viem';
import { getToken, siweLogin } from './lib/api';
import { CHAIN_ID, connectDev, connectInjected, errMsg, type Wallet } from './lib/chain';
import { short } from './lib/format';
import { WalletCtx } from './ui';

const DEV_KEY = 'dev-wallet-pk';

const NAV = [
  ['/host', 'Host'],
  ['/host/pair', 'Pasang Box'],
  ['/host/earnings', 'Penghasilan'],
  ['/advertiser', 'Pengiklan'],
  ['/advertiser/new', 'Buat Kampanye'],
  ['/admin', 'Admin'],
] as const;

function WalletBox({ wallet, setWallet }: { wallet: Wallet | null; setWallet: (w: Wallet | null) => void }) {
  const [err, setErr] = useState('');
  const [, force] = useState(0);
  const dev = () => {
    const pk = window.prompt('Private key dev wallet (0x...). Mis. akun Anvil/testnet. JANGAN pakai kunci asli.');
    if (!pk) return;
    try {
      setWallet(connectDev(pk.trim() as Hex));
      sessionStorage.setItem(DEV_KEY, pk.trim());
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  if (!wallet)
    return (
      <div className="row">
        <button className="btn black" onClick={() => connectInjected().then(setWallet).catch((e) => setErr(errMsg(e)))}>
          Connect Wallet
        </button>
        <button className="btn white" onClick={dev}>
          Dev Wallet
        </button>
        {err && <span className="badge err">{err}</span>}
      </div>
    );
  return (
    <div className="row">
      <span className="badge info mono">
        {short(wallet.address)} · {wallet.kind} · chain {CHAIN_ID}
      </span>
      {getToken(wallet.address) ? (
        <span className="badge ok">SIWE</span>
      ) : (
        <button className="btn sm white" onClick={() => siweLogin(wallet).then(() => force((x) => x + 1)).catch((e) => setErr(errMsg(e)))}>
          Login SIWE
        </button>
      )}
      <button
        className="btn sm red"
        onClick={() => {
          sessionStorage.removeItem(DEV_KEY);
          setWallet(null);
        }}
      >
        Putus
      </button>
      {err && <span className="badge err">{err}</span>}
    </div>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  useEffect(() => {
    const pk = sessionStorage.getItem(DEV_KEY);
    if (pk) setWallet(connectDev(pk as Hex));
  }, []);

  // Link internal di halaman berupa <a href="/..."> biasa: arahkan lewat router agar wallet injected tidak hilang.
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    const href = a?.getAttribute('href');
    if (!a || !href?.startsWith('/') || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    router.push(href);
  };

  return (
    <WalletCtx.Provider value={{ wallet, setWallet }}>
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
        <WalletBox wallet={wallet} setWallet={setWallet} />
      </header>
      <main className="wrap" onClick={onClick}>
        {children}
      </main>
    </WalletCtx.Provider>
  );
}
