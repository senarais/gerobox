/**
 * Flat geometric illustrations built strictly with Warung Hangat CSS tokens.
 * No gradients, no hardcoded hex values, no external stock shapes.
 */

export function StbPairingScene({ className = 'illus' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 280 170" fill="none" aria-hidden="true">
      {/* Ground shadow */}
      <rect x="24" y="150" width="232" height="8" rx="4" fill="var(--bg-sunken)" />

      {/* TV showing QR code */}
      <rect x="30" y="18" width="144" height="88" rx="10" fill="var(--tv-1)" />
      <rect x="40" y="28" width="124" height="68" rx="5" fill="var(--tv-2)" />
      <rect x="80" y="38" width="44" height="44" rx="6" fill="var(--bg-card)" />
      {/* Simplified QR blocks */}
      <rect x="86" y="44" width="12" height="12" rx="2" fill="var(--tv-0)" />
      <rect x="106" y="44" width="12" height="12" rx="2" fill="var(--tv-0)" />
      <rect x="86" y="64" width="12" height="12" rx="2" fill="var(--tv-0)" />
      <rect x="102" y="60" width="8" height="8" rx="1" fill="var(--accent)" />
      <rect x="112" y="68" width="6" height="8" rx="1" fill="var(--tv-0)" />

      {/* HDMI Cable */}
      <path d="M102 106v18" stroke="var(--ink-muted)" strokeWidth="4" strokeLinecap="round" />

      {/* STB Box */}
      <rect x="64" y="124" width="76" height="24" rx="6" fill="var(--tv-0)" />
      <rect x="74" y="132" width="26" height="8" rx="2" fill="var(--highlight)" />
      <circle cx="128" cy="136" r="4" fill="var(--ok)" />

      {/* Smartphone scanning */}
      <rect x="192" y="46" width="58" height="102" rx="10" fill="var(--ink)" />
      <rect x="198" y="56" width="46" height="78" rx="5" fill="var(--bg-card)" />
      <rect x="208" y="72" width="26" height="26" rx="4" fill="var(--bg-sunken)" stroke="var(--accent)" strokeWidth="2" />
      <rect x="206" y="110" width="30" height="12" rx="6" fill="var(--accent)" />
      {/* Scan beam */}
      <path d="M132 60l56 22" stroke="var(--highlight)" strokeWidth="2.5" strokeDasharray="4 4" strokeLinecap="round" />
    </svg>
  );
}

export function WarungTvScene({ className = 'illus' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 280 170" fill="none" aria-hidden="true">
      {/* Ground */}
      <rect x="20" y="150" width="240" height="8" rx="4" fill="var(--bg-sunken)" />

      {/* Warung wall */}
      <rect x="38" y="46" width="204" height="104" rx="8" fill="var(--bg-card)" stroke="var(--line)" strokeWidth="2" />

      {/* Striped awning */}
      <path d="M30 46l12-26h196l12 26H30z" fill="var(--accent)" />
      {[56, 92, 128, 164, 200].map((x) => (
        <rect key={x} x={x} y="20" width="18" height="26" fill="var(--bg-card)" opacity="0.88" />
      ))}

      {/* Mounted TV inside shop */}
      <rect x="64" y="64" width="96" height="58" rx="7" fill="var(--tv-0)" />
      <rect x="70" y="70" width="60" height="32" rx="3" fill="var(--tv-2)" />
      <rect x="133" y="70" width="21" height="32" rx="3" fill="var(--accent-bright)" />
      <rect x="70" y="105" width="84" height="11" rx="2" fill="var(--highlight)" />

      {/* Counter & coffee cup */}
      <rect x="172" y="116" width="56" height="34" rx="4" fill="var(--bg-sunken)" stroke="var(--line)" strokeWidth="2" />
      <rect x="184" y="96" width="22" height="20" rx="4" fill="var(--ink)" />
      <path d="M206 101h5a4 4 0 0 1 0 8h-5" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" />
      {/* Cup steam */}
      <path d="M191 89c0-4 4-4 4-8M199 89c0-4 4-4 4-8" stroke="var(--ink-muted)" strokeWidth="2" strokeLinecap="round" />

      {/* Small shop table */}
      <rect x="68" y="132" width="52" height="6" rx="3" fill="var(--ink-muted)" />
      <rect x="91" y="138" width="6" height="12" fill="var(--ink-muted)" />
    </svg>
  );
}
