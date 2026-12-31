/**
 * Traccia dei tempi lato interfaccia.
 *
 * Le righe finiscono nello stesso `perf-trace.log` del backend (vedi
 * `src-tauri/src/perf_trace.rs`) con istante assoluto in millisecondi: cosi'
 * una misura dell'interfaccia si legge accanto agli spawn git e omp che l'hanno
 * causata. Si accumulano in memoria e partono a lotti, per non aggiungere un
 * invoke a ogni misura.
 *
 * Formato riga: `<epoch_ms> <+secondi dall'avvio> web <ambito> <durata_ms> <etichetta>`.
 */

import { invoke } from '#lib/backend/ipc.ts';
import { observeResponsiveness, PerfWindow, type Responsiveness } from './perfMetrics.ts';

let samples: PerfWindow | undefined;
let observer: Responsiveness | undefined;

/** Solo chiavi fisse e numeri. Un solo lotto per finestra, non un IPC per delta. */
export function perfSample(metric: string, value = 1): void {
	samples?.add(metric, value);
}

export function perfLoad(lanes: number, children: number): void {
	observer?.load(lanes, children);
}

function publishMetrics(): void {
	const payload = samples?.drain();
	if (payload) write('metrics', 0, payload);
}

/** Solo il guscio principale: le finestre ausiliarie non duplicano il carico. */
export function startPerfMetrics(): () => void {
	samples = new PerfWindow();
	observer = observeResponsiveness(samples, publishMetrics);
	return () => {
		observer?.stop();
		observer = undefined;
		publishMetrics();
		samples = undefined;
		flush();
	};
}

const FLUSH_DELAY_MS = 2000;
const FLUSH_THRESHOLD = 128;

let pending: string[] = [];
let flushTimer: number | null = null;

function flush(): void {
	if (flushTimer !== null) {
		clearTimeout(flushTimer);
		flushTimer = null;
	}
	if (pending.length === 0) return;
	const lines = pending;
	pending = [];
	// Una misura persa non deve mai rompere il percorso misurato.
	invoke('perf_trace_append', { lines }).catch(() => {});
}

function schedule(): void {
	if (pending.length >= FLUSH_THRESHOLD) {
		flush();
		return;
	}
	if (flushTimer !== null) return;
	flushTimer = window.setTimeout(flush, FLUSH_DELAY_MS);
}

function write(scope: string, durationMs: number, label: string): void {
	// Fuori dalla finestra (test, avvio) non si misura: niente timer che tengono
	// vivo il processo ne' `perf_trace_append` che i test non si aspettano.
	if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') return;
	const sinceStart = (performance.now() / 1000).toFixed(3).padStart(8);
	const clean = label.replace(/[\r\n]+/g, ' ');
	pending.push(`${Date.now()} ${sinceStart} web ${scope} ${durationMs.toFixed(1)} ${clean}`);
	schedule();
}

/** Istante notevole senza durata (es. "composer pronto"). */
export function perfMark(scope: string, label: string): void {
	write(scope, 0, label);
}

/**
 * Apre un intervallo: la funzione restituita lo chiude e lo registra.
 * Chiamarla piu' volte registra solo la prima chiusura.
 */
export function perfSpan(scope: string, label: string): (outcome?: string) => void {
	const started = performance.now();
	let closed = false;
	return (outcome?: string) => {
		if (closed) return;
		closed = true;
		write(scope, performance.now() - started, outcome ? `${label} ${outcome}` : label);
	};
}

if (typeof window !== 'undefined') {
	window.addEventListener('beforeunload', () => {
		publishMetrics();
		flush();
	});
}
