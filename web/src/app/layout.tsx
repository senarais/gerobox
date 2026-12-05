import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Shell from '@/client/Shell';
import './globals.css';

export const metadata: Metadata = {
  title: 'Mini-Videotron DePIN',
  description: 'Jaringan iklan mini-videotron dari STB bekas dengan Proof-of-Play terverifikasi on-chain.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
