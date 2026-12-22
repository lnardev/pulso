import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  // Assets load from disk inside the app, so one larger chunk costs nothing.
  build: { chunkSizeWarningLimit: 800 },
  // The highlighter's worker loads each grammar when first needed.
  worker: { format: "es" },
  test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"] },
});
