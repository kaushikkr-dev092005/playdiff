import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// changeOrigin must stay off: the API compares the Origin header with Host, and
// Vite's string shorthand would rewrite Host to the target and break that check.
const proxy = { "/api": { target: "http://127.0.0.1:8787", changeOrigin: false } };

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    watch: { ignored: ["**/.work/**", "**/artifacts/**", "**/test-results/**"] },
    proxy,
  },
  preview: { port: 4173, proxy },
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 900 },
});
