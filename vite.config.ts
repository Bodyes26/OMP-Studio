// @ts-nocheck
import { defineConfig } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import adapter from "@sveltejs/adapter-static";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import { svelteLoopProbe } from "./scripts/svelte-loop-probe.js";
import { paraglideFs, paraglideWriteCheck } from "./scripts/paraglide-writes.js";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [
    svelteLoopProbe(),
    sveltekit({
      preprocess: vitePreprocess(),
      // Tauri serve solo file statici: anche le route secondarie usano la SPA.
      adapter: adapter({ fallback: "index.html" }),
      // Desktop e relay condividono il contratto del controllo remoto.
      alias: { "$remote-protocol": "relay/src/protocol.ts" },
    }),
    paraglideVitePlugin({
      project: "./project.inlang",
      outdir: "./src/lib/paraglide",
      strategy: ["baseLocale"],
      emitTsDeclarations: true,
      disableAsyncLocalStorage: true,
      fs: paraglideFs,
    }),
    paraglideWriteCheck(),
  ],

  build: {
    chunkSizeWarningLimit: 1000,
    // La dimensione gzip serve solo al report finale, non all'output.
    // SvelteKit imposta `output.codeSplitting` (manifest): Rolldown ignora
    // `manualChunks` in quel caso, quindi i chunk pesanti restano a lui.
    reportCompressedSize: false
  },

  // La build SSR serve solo a generare index.html (SPA); i sourcemap del
  // server non vengono pubblicati dall'adapter e non servono al fallback.
  environments: {
    ssr: {
      build: {
        sourcemap: false
      }
    }
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
