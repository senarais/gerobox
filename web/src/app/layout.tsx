import 'allo-font';
import type { Metadata } from 'next';
import { IBM_Plex_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import Shell from '@/client/Shell';
import './globals.css';

const ibmMono = IBM_Plex_Mono({ weight: ['400', '500', '600'], subsets: ['latin'], variable: '--font-ibm-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'gerobox',
  description: 'Jaringan iklan mini-videotron dari STB bekas dengan Proof-of-Play terverifikasi on-chain.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={ibmMono.variable}>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
