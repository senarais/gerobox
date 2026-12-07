import type { Metadata } from 'next';
import { DM_Sans, JetBrains_Mono, Lilita_One } from 'next/font/google';
import type { ReactNode } from 'react';
import Shell from '@/client/Shell';
import './globals.css';

const lilita = Lilita_One({ weight: '400', subsets: ['latin'], variable: '--font-lilita', display: 'swap' });
const dmSans = DM_Sans({ weight: ['400', '500', '600', '700'], subsets: ['latin'], variable: '--font-dm-sans', display: 'swap' });
const jetbrains = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

export const metadata: Metadata = {
  title: 'gerobox',
  description: 'Jaringan iklan mini-videotron dari STB bekas dengan Proof-of-Play terverifikasi on-chain.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={`${lilita.variable} ${dmSans.variable} ${jetbrains.variable}`}>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
