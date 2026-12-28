import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // `npm run dev:api` serves the API on :3000, Eltam's sign-in pages included. The browser's
    // address is kept (no changeOrigin), as the API only accepts changes from its own page.
    // Open http://localhost:5173, not 127.0.0.1: the sign-in cookie is Secure, which browsers
    // allow without HTTPS only on localhost.
    proxy: { '/api': 'http://localhost:3000', '/eltam': 'http://localhost:3000' },
  },
});
