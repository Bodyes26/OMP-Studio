import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export default defineConfig({
	plugins: [svelte()],
	root: __dirname,
	resolve: {
		alias: {
			'#lib': resolve(__dirname, '../../src/lib'),
			'$remote-protocol': resolve(__dirname, '../src/protocol.ts')
		},
		dedupe: ['svelte']
	},
	server: {
		port: 5173,
		fs: {
			allow: [resolve(__dirname, '../..')]
		},
		proxy: {
			'/v1': {
				target: 'http://localhost:8787',
				ws: true,
				changeOrigin: true
			},
			'/healthz': {
				target: 'http://localhost:8787',
				changeOrigin: true
			}
		}
	},
	// Il compilatore del Laboratorio importa `esbuild-wasm` in modo dinamico dentro
	// un worker: il formato predefinito `iife` di Vite 6 non ammette il code splitting.
	worker: { format: 'es' },
	build: {
		// I font restano file: la CSP della PWA (`relay/src/static.ts`) non ammette
		// `data:` in font-src, e un sottoinsieme di Inter inlinato veniva rifiutato.
		assetsInlineLimit: (file) => (file.endsWith('.woff2') || file.endsWith('.woff') ? false : undefined)
	}
});
