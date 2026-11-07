import { builtinModules } from "node:module"
import { defineConfig } from "vite"

// The main process of the Mac app in one file. WHY one bundle: the app needs
// no node_modules folder, so electron-builder packs only dist/ (the hub code
// from packages/hub is inside the bundle).
const NODE = [...builtinModules, ...builtinModules.map((name) => `node:${name}`)]

export default defineConfig({
  build: {
    ssr: "src/main/index.ts",
    outDir: "dist/main",
    emptyOutDir: true,
    target: "node24",
    minify: false,
    rollupOptions: {
      // WHY bufferutil and utf-8-validate: optional speedups of ws, not installed.
      external: ["electron", "bufferutil", "utf-8-validate", ...NODE],
      output: { entryFileNames: "index.mjs", format: "es" },
    },
  },
  ssr: { noExternal: true },
})
