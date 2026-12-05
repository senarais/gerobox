import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Hex } from 'viem';
import { getToken, siweLogin } from './lib/api';
import { CHAIN_ID, connectDev, connectInjected, errMsg, type Wallet } from './lib/chain';
import { short } from './lib/format';
import Admin from './pages/Admin';
import { AdvertiserDetail, AdvertiserList, AdvertiserNew } from './pages/Advertiser';
import { HostEarnings, HostList, HostPair } from './pages/Host';
import Landing from './pages/Landing';
import './styles.css';
import { WalletCtx } from './ui';

const DEV_KEY = 'dev-wallet-pk';

function useHashRoute() {
  const [hash, setHash] = useState(location.hash.slice(1) || '/');
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1) || '/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function WalletBox({ wallet, setWallet }: { wallet: Wallet | null; setWallet: (w: Wallet | null) => void }) {
  const [err, setErr] = useState('');
  const [, force] = useState(0);
  const dev = () => {
    const pk = window.prompt('Private key dev wallet (0x...). Contoh akun Anvil. JANGAN pakai kunci asli.');
    if (!pk) return;
    try {
      const w = connectDev(pk.trim() as Hex);
      sessionStorage.setItem(DEV_KEY, pk.trim());
      setWallet(w);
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
  const logged = !!getToken(wallet.address);
  return (
    <div className="row">
      <span className="badge info mono">
        {short(wallet.address)} · {wallet.kind} · chain {CHAIN_ID}
      </span>
      {logged ? (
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

function App() {
  const route = useHashRoute();
  const [wallet, setWallet] = useState<Wallet | null>(() => {
    const pk = sessionStorage.getItem(DEV_KEY);
    return pk ? connectDev(pk as Hex) : null;
  });

  let page;
  const m = /^\/advertiser\/campaigns\/(\d+)$/.exec(route);
  if (m) page = <AdvertiserDetail id={m[1]} />;
  else
    page =
      {
        '/': <Landing />,
        '/host': <HostList />,
        '/host/pair': <HostPair />,
        '/host/earnings': <HostEarnings />,
        '/advertiser': <AdvertiserList />,
        '/advertiser/new': <AdvertiserNew />,
        '/admin': <Admin />,
      }[route] ?? <div className="state">Halaman tidak ditemukan.</div>;

  const nav = [
    ['/host', 'Host'],
    ['/host/pair', 'Pasang Box'],
    ['/host/earnings', 'Penghasilan'],
    ['/advertiser', 'Pengiklan'],
    ['/advertiser/new', 'Buat Kampanye'],
    ['/admin', 'Admin'],
  ];
  return (
    <WalletCtx.Provider value={{ wallet, setWallet }}>
      <header className="top">
        <a className="logo" href="#/">
          MINI-VIDEOTRON
        </a>
        <nav className="nav">
          {nav.map(([href, label]) => (
            <a key={href} href={`#${href}`} className={route === href ? 'on' : ''}>
              {label}
            </a>
          ))}
        </nav>
        <WalletBox wallet={wallet} setWallet={setWallet} />
      </header>
      <main className="wrap">{page}</main>
    </WalletCtx.Provider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
