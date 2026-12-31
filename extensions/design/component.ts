// SD-049…051. L'estensione compila ma non importa mai i sorgenti del progetto.
// Il solo codice eseguito dalla tavola e' nella pagina congelata, dentro l'iframe.
import { posix } from "node:path";
import type { Loader } from "esbuild-wasm";
import type * as Esbuild from "esbuild-wasm";
import { ComponentFiles } from "./component-files.ts";
import { componentTools } from "../../scripts/design-assets.mjs";
import { compileSvelte, svelteEntry } from "./component-svelte.ts";

export interface ComponentInput {
	path?: string;
	code?: string;
	framework?: "svelte" | "react";
	exportName?: string;
	props?: Record<string, unknown>;
	styles?: string[];
	files?: Array<{ path: string; code: string }>;
	edits?: Array<{ path?: string; find: string; replace: string }>;
}

const decoder = new TextDecoder();
const loaders: Record<string, Loader> = { ".tsx": "tsx", ".ts": "ts", ".mts": "ts", ".cts": "ts", ".jsx": "jsx", ".js": "jsx", ".mjs": "js", ".cjs": "js", ".json": "json", ".css": "css" };
let tools: Promise<{ esbuild: typeof Esbuild; runtime: Record<string, string> }> | undefined;

function reactEntry(entry: string, name = "default"): string {
	if (!/^[a-zA-Z_$][\w$]*$/.test(name)) throw new Error("Invalid React exportName");
	return `import {createElement} from 'react'; import {createRoot} from 'react-dom/client';
		import { ${name} as Component } from ${JSON.stringify(entry)};
		createRoot(document.getElementById('root')).render(createElement(Component,globalThis.__studioProps));`;
}

interface Bundle { js: string; css: string }

async function bundle(root: string, input: ComponentInput): Promise<Bundle> {
	const framework = input.framework ?? (input.path?.endsWith(".svelte") ? "svelte" : "react");
	if (!input.path && !input.code?.trim()) throw new Error("component requires path or code");
	const path = input.path || (framework === "svelte" ? "Board.svelte" : "Board.tsx");
	if (path.endsWith(".svelte") !== (framework === "svelte")) throw new Error("component.framework does not match path");
	if (framework === "svelte" && input.exportName) throw new Error("Svelte components use their default export");
	const files = [...(input.files ?? [])];
	if (input.code !== undefined) files.push({ path, code: input.code });
	const vfs = new ComponentFiles(root, files);
	const main = vfs.resolve(path, "");
	const changes = new Map<string, string>();
	for (const edit of input.edits ?? []) {
		const target = edit.path ? vfs.resolve(edit.path, "") : main;
		const source = changes.get(target) ?? decoder.decode(vfs.read(target));
		const index = source.indexOf(edit.find);
		if (!edit.find || index < 0 || index !== source.lastIndexOf(edit.find)) throw new Error(`${target}: component.edits.find must match exactly once: ${edit.find.slice(0, 80)}`);
		changes.set(target, source.slice(0, index) + edit.replace + source.slice(index + edit.find.length));
	}
	const { esbuild, runtime } = await (tools ??= componentTools());
	const css = new Map<string, string>();
	const styles = (input.styles ?? []).map(style => `import ${JSON.stringify(style)};`).join("\n");
	const entry = framework === "svelte" ? svelteEntry(path) : reactEntry(path, input.exportName);
	const result = await esbuild.build({
		stdin: { contents: styles + "\n" + entry, sourcefile: "board.js" },
		bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", target: "es2022",
		jsx: "automatic", minify: true, logLevel: "silent", charset: "utf8", legalComments: "inline",
		define: { "process.env.NODE_ENV": '"production"' },
		plugins: [{ name: "studio", setup(build) {
			build.onResolve({ filter: /.*/ }, args => {
				const spec = args.path;
				if (args.namespace === "runtime" || Object.hasOwn(runtime, spec)) {
					const key = spec.startsWith("./") ? spec.slice(2) : spec;
					if (!Object.hasOwn(runtime, key)) throw new Error(`Unknown runtime module ${spec}`);
					return { namespace: "runtime", path: key };
				}
				if (spec === "studio:scoped-css" && css.has(args.importer)) return { namespace: "scoped", path: args.importer };
				if (args.kind === "url-token" && /^(data:|#)/.test(spec)) return { path: spec, external: true };
				const importer = args.namespace === "project" || args.namespace === "scoped" ? args.importer : "";
				return { namespace: "project", path: vfs.resolve(spec, importer) };
			});
			build.onLoad({ filter: /.*/, namespace: "runtime" }, ({ path }) => ({ contents: runtime[path], loader: "js" }));
			build.onLoad({ filter: /.*/, namespace: "scoped" }, ({ path }) => ({ contents: css.get(path), loader: "css" }));
			build.onLoad({ filter: /.*/, namespace: "project" }, async ({ path }) => {
				const contents = changes.get(path) ?? vfs.read(path);
				if (/\.svelte(?:\.[jt]s)?$/.test(path)) {
					const source = typeof contents === "string" ? contents : decoder.decode(contents);
					const output = await compileSvelte(path, source, async ts => (await esbuild.transform(ts, { loader: "ts", sourcefile: path, target: "esnext" })).code);
					if (output.css) css.set(path, output.css);
					return { contents: (output.css ? 'import "studio:scoped-css";\n' : '') + output.js, loader: "js" };
				}
				return { contents, loader: path.endsWith(".module.css") ? "local-css" : loaders[posix.extname(path)] ?? "dataurl" };
			});
		} }]
	});
	const js = result.outputFiles.find(file => file.path.endsWith(".js"))!.text;
	return { js, css: result.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "" };
}

// Cache limitata alla chiamata: stesse dipendenze, props diverse. Mai sorgenti
// vecchi alla richiesta seguente, neppure cambiando ramo o modificando un figlio.
export function componentPages(root: string) {
	const cache = new Map<string, Bundle>();
	return async (input: ComponentInput) => {
		const { props = {}, ...recipe } = input;
		const key = JSON.stringify(recipe);
		let output = cache.get(key);
		if (!output) {
			output = await bundle(root, recipe);
			cache.set(key, output);
		}
		const data = JSON.stringify(input).replaceAll("<", "\\u003c");
		const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}${output.css.replace(/<\/style/gi, "<\\/style")}</style></head><body><div id="root"></div><script type="application/json" id="studio-component">${data}</script><script>globalThis.__studioProps=JSON.parse(document.getElementById('studio-component').textContent).props??{};${output.js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
		if (Buffer.byteLength(html) > 8 << 20) throw new Error("Compiled component exceeds 8 MB. Reduce embedded assets or dependencies.");
		return html;
	};
}

export function componentRecipe(html: string): ComponentInput | undefined {
	const data = /<script type="application\/json" id="studio-component">([^<]*)<\/script>/.exec(html);
	if (!data) return;
	try { return JSON.parse(data[1]!); } catch { return; }
}
