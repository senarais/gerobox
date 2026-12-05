import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // ABI & alamat kontrak diimpor langsung dari ../backend dan ../contracts (satu sumber kebenaran).
  server: { port: 5173, fs: { allow: ['..'] } },
});
