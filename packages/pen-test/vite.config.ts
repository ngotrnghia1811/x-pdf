import { defineConfig } from "vitest/config"

// The server (server/server.ts) serves the build output from `dist`.
export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // pdf.js is large. One chunk is fine for a test page on a home network.
    chunkSizeWarningLimit: 2000,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
})
