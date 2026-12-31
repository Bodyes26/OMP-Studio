// Da sorgente usa esbuild di sviluppo. Nel file distribuito lo script di build
// sostituisce questo modulo con gli stessi runtime e il compilatore WASM incorporati.
import * as esbuild from 'esbuild-wasm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { relative, join, sep } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const outdir = join(root, 'design-runtime');

export async function runtimeSources() {
	// Un'unica istanza degli internals fra mount, componenti, store e transizioni.
	const names = ['svelte', ...['animate', 'attachments', 'easing', 'events', 'legacy', 'motion', 'reactivity', 'reactivity/window', 'store', 'transition', 'internal/client', 'internal/disclose-version', 'internal/flags/async', 'internal/flags/legacy', 'internal/flags/tracing'].map(name => `svelte/${name}`)];
	const entries = Object.fromEntries(names.map(name => [name.replaceAll('/', '-'), name]));
	const result = await esbuild.build({
		absWorkingDir: root, entryPoints: entries, outdir, bundle: true, write: false,
		format: 'esm', splitting: true, platform: 'browser', minify: true, target: 'es2022',
		define: { 'process.env.NODE_ENV': '"production"' }
	});
	const sources = {};
	for (const file of result.outputFiles) {
		const key = relative(outdir, file.path).split(sep).join('/');
		sources[entries[key.slice(0, -3)] ?? key] = file.text;
	}
	for (const name of ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime']) {
		sources[name] = readFileSync(join(root, 'static/lab/vendor-esm', name.replace('/', '-') + '.js'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/gm, '');
	}
	return sources;
}

export async function componentTools() {
	return { esbuild, runtime: await runtimeSources() };
}
