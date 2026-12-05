import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // In development the API runs in `wrangler dev` on port 8787.
    proxy: { '/api': 'http://localhost:8787' },
  },
})
