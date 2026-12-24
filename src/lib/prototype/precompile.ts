// Precompilazione del TSX delle anteprime con esbuild-wasm (PF-P3).
//
// Il codice del componente veniva compilato da Babel dentro l'iframe: 3 MB di
// libreria da caricare e compilare a ogni apertura, con la CSP che doveva
// ammettere unpkg. Qui la compilazione avviene prima della pubblicazione, in un
// worker persistente (un `new Worker` per compilazione costava l'avvio del
// worker a ogni anteprima), e nel documento entra solo il JS.
//
// Se la compilazione fallisce si usa il percorso precedente, con Babel
// nell'iframe: l'errore di sintassi riporta cosi' riga e colonna del file
// esattamente come prima, senza una seconda mappatura delle posizioni da
// tenere allineata a Babel (i due parser segnalano lo stesso errore in punti
// diversi). Lo stesso vale per l'interruttore `previewPrecompile`.

import { ensureEsbuildInitialized } from '#lib/lab/compiler.ts';
import { perfLegacy } from '#lib/perfLegacy.ts';
import { perfSpan } from '#lib/perf.ts';

export type PrecompileOutcome =
	| { ok: true; code: string }
	/** `reason` e' diagnostico: il chiamante usa Babel. */
	| { ok: false; reason: string };

const WORKER_TIMEOUT_MS = 5000;

let worker: Worker | null = null;
let requestSeq = 0;
const pending = new Map<number, (outcome: PrecompileOutcome) => void>();

/** Trasformazione diretta (worker, test Node, ambiente senza `Worker`). */
export async function transformPrototypeDirect(code: string): Promise<PrecompileOutcome> {
	const close = perfSpan('preview', 'esbuild transform');
	try {
		await ensureEsbuildInitialized();
		// PERF-020: esbuild-wasm si carica alla prima compilazione, non all'avvio.
		const esbuild = await import('esbuild-wasm');
		const result = await esbuild.transform(code, {
			loader: 'tsx',
			// React UMD del documento: niente import di jsx-runtime.
			jsx: 'transform',
			jsxFactory: 'React.createElement',
			jsxFragment: 'React.Fragment',
			target: 'es2020',
			format: 'esm',
			legalComments: 'none'
		});
		close('ok');
		return { ok: true, code: result.code };
	} catch (err) {
		close('failed');
		const message = err instanceof Error ? err.message : String(err);
		return { ok: false, reason: message };
	}
}

function ensureWorker(): Worker | null {
	if (typeof Worker === 'undefined') return null;
	if (worker) return worker;
	try {
		const created = new Worker(new URL('./precompile-worker.ts', import.meta.url), {
			type: 'module',
			name: 'omp-preview-precompile'
		});
		created.onmessage = (event: MessageEvent<{ id: number; outcome: PrecompileOutcome }>) => {
			const data = event.data;
			const resolve = pending.get(data?.id);
			if (!resolve) return;
			pending.delete(data.id);
			resolve(data.outcome);
		};
		created.onerror = () => failWorker('worker error');
		worker = created;
	} catch {
		worker = null;
	}
	return worker;
}

function failWorker(reason: string): void {
	worker?.terminate();
	worker = null;
	const waiting = [...pending.values()];
	pending.clear();
	for (const resolve of waiting) resolve({ ok: false, reason });
}

/**
 * Compila il codice del componente. `ok: false` non e' un errore da mostrare:
 * significa «usa il percorso con Babel», che riporta le posizioni di sempre.
 */
export async function precompilePrototype(
	code: string,
	options?: { timeoutMs?: number }
): Promise<PrecompileOutcome> {
	if (perfLegacy('previewPrecompile')) return { ok: false, reason: 'legacy' };
	const instance = ensureWorker();
	if (!instance) return transformPrototypeDirect(code);

	const id = ++requestSeq;
	const timeoutMs = options?.timeoutMs ?? WORKER_TIMEOUT_MS;
	const { promise, resolve } = Promise.withResolvers<PrecompileOutcome>();
	const timer = setTimeout(() => {
		pending.delete(id);
		failWorker('timeout');
		resolve({ ok: false, reason: 'timeout' });
	}, timeoutMs);
	pending.set(id, (outcome) => {
		clearTimeout(timer);
		resolve(outcome);
	});
	try {
		instance.postMessage({ id, code });
	} catch (err) {
		pending.delete(id);
		clearTimeout(timer);
		worker = null;
		resolve({ ok: false, reason: err instanceof Error ? err.message : String(err) });
	}
	return promise;
}

/** Chiude il worker (smontaggio dell'host, test): la prossima chiamata lo ricrea. */
export function disposePrecompileWorker(): void {
	worker?.terminate();
	worker = null;
	pending.clear();
}
