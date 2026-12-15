import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // `npm run dev:api` serves the API on :3000
    proxy: { '/api': 'http://localhost:3000' },
  },
});
