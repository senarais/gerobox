// Blockchain hanya berjalan di backend (operator). Klien cuma menampilkan tautan bukti tx di explorer.
export const EXPLORER = process.env.NEXT_PUBLIC_EXPLORER_URL ?? '';
export const DEMO_MODE = (process.env.NEXT_PUBLIC_DEMO_MODE ?? 'false') === 'true';

export const txUrl = (hash?: string | null) => (EXPLORER && hash ? `${EXPLORER}/tx/${hash}` : null);

export function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
