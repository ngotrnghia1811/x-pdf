import { defineConfig } from "vite"

// The preload script runs in a sandbox, so it must be one CommonJS file.
export default defineConfig({
  build: {
    ssr: "src/preload/preload.ts",
    outDir: "dist/preload",
    emptyOutDir: true,
    target: "node24",
    minify: false,
    rollupOptions: {
      external: ["electron"],
      output: { entryFileNames: "preload.cjs", format: "cjs" },
    },
  },
  ssr: { noExternal: true },
})
