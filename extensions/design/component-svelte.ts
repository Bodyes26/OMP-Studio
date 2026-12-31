// Componenti Svelte 5 dentro le tavole di Studio Design (SD-049…SD-051).
//
// Il componente diventa un modulo ESM per il browser; il CSS resta a parte
// per essere impacchettato insieme alle sue risorse. I moduli `.svelte.ts` e
// `.svelte.js` passano da compileModule (runes comprese): i tipi del `.ts` si
// tolgono con il trasformatore iniettato, senza eseguire codice del progetto.
import { compile, compileModule } from "svelte/compiler";

export type TransformTs = (ts: string) => Promise<string>;

interface TransformFailure {
	text?: unknown;
	location?: { line?: unknown; column?: unknown } | null;
}

interface SvelteError {
	message?: unknown;
	code?: unknown;
	start?: { line?: unknown; column?: unknown };
	frame?: unknown;
	errors?: TransformFailure[];
}

function at(path: string, line: unknown, column: unknown, message: string): string {
	const lineNo = typeof line === "number" && line > 0 ? line : 1;
	const columnNo = typeof column === "number" && column >= 0 ? column + 1 : 1;
	return `${path}:${lineNo}:${columnNo}: ${message}`;
}

/** Messaggio con percorso e posizione, per Svelte e per il trasformatore TS (esbuild). */
function formatError(path: string, error: unknown): string {
	const err = (error ?? {}) as SvelteError;
	const first = Array.isArray(err.errors) ? err.errors[0] : undefined;
	if (first) return at(path, first.location?.line, first.location?.column, String(first.text ?? "transform failed"));
	const code = typeof err.code === "string" && err.code ? `${err.code}: ` : "";
	const message = code + String(err.message ?? error);
	const frame = typeof err.frame === "string" && err.frame ? `\n${err.frame}` : "";
	const start = err.start;
	if (start && (typeof start.line === "number" || typeof start.column === "number")) return at(path, start.line, start.column, message) + frame;
	return `${path}: ${message}${frame}`;
}

export async function compileSvelte(path: string, source: string, transform: TransformTs): Promise<{ js: string; css: string }> {
	try {
		if (!path.endsWith(".svelte")) {
			const code = path.endsWith(".ts") ? await transform(source) : source;
			const result = compileModule(code, { filename: path, generate: "client", dev: false });
			return { js: result.js.code, css: "" };
		}
		const result = compile(source, { filename: path, generate: "client", css: "external", dev: false });
		return { js: result.js.code, css: result.css?.code ?? "" };
	} catch (error) {
		throw new Error(formatError(path, error), { cause: error });
	}
}

/** Modulo d'ingresso della tavola: monta il componente su #root con le props di Studio. */
export function svelteEntry(entry: string): string {
	return `import { mount } from 'svelte';
import Component from ${JSON.stringify(entry)};
mount(Component, { target: document.getElementById('root'), props: globalThis.__studioProps });`;
}
