#!/usr/bin/env node
// Rapporto dei tempi di Studio da `perf-trace.log` (PF-0.5, PERF-002).
//
// Solo lettura. Riassume per ambito ed etichetta normalizzata, calcola i
// ritmi a riposo che il piano Prestazioni limita (PERF-003, PERF-004,
// PERF-014) e ricostruisce le tappe di ogni avvio. Con `--check` esce con
// codice 1 se un budget e' superato, cosi' due rapporti (prima/dopo, Mac/PC)
// si confrontano con gli stessi numeri.
// Uso:
//   node scripts/perf-report.mjs [file...] [--check] [--json] [--since <epoch_ms>] [--until <epoch_ms>]
// Senza file legge `perf-trace.prev.log` e `perf-trace.log` dalla cartella dei
// log di Studio della macchina corrente.

import { existsSync, readFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const BUDGETS = {
	// PERF-003: processi git a riposo, in totale.
	gitPerMinute: 1,
	// PERF-004: richieste del collegamento partite da qui, battito escluso.
	linkPerMinute: 0.2,
	// PERF-014: coppie `omp usage` all'ora.
	usagePairsPerHour: 12
};

function defaultLogDir() {
	const id = 'sh.omp.studio';
	if (platform() === 'darwin') return join(homedir(), 'Library', 'Logs', id);
	if (platform() === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), id, 'logs');
	return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), id, 'logs');
}

function parseArgs(argv) {
	const files = [];
	let check = false;
	let json = false;
	let since = 0;
	let until = Infinity;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--check') check = true;
		else if (arg === '--json') json = true;
		else if (arg === '--since' || arg === '--until') {
			const value = argv[++i];
			if (!/^\d+$/.test(value ?? '') || !Number.isSafeInteger(Number(value))) {
				throw new Error(`${arg} richiede un timestamp Unix in millisecondi.`);
			}
			if (arg === '--since') since = Number(value);
			else until = Number(value);
		} else if (arg.startsWith('--')) throw new Error(`Opzione sconosciuta: ${arg}`);
		else files.push(arg);
	}
	if (files.length === 0) {
		const dir = defaultLogDir();
		for (const name of ['perf-trace.prev.log', 'perf-trace.log']) {
			const path = join(dir, name);
			if (existsSync(path)) files.push(path);
		}
	}
	if (until <= since) throw new Error('--until deve seguire --since.');
	return { files, check, json, since, until };
}

const LINE = /^(\d+)\s+([\d.]+)\s+(\S+)\s+(\S+)\s+([\d.]+)\s?(.*)$/;

export function parseLines(text) {
	const rows = [];
	for (const line of text.split(/\r?\n/)) {
		const m = LINE.exec(line);
		if (!m) continue;
		rows.push({ at: Number(m[1]), sinceStart: Number(m[2]), origin: m[3], scope: m[4], ms: Number(m[5]), label: m[6] });
	}
	return rows;
}

/** Etichetta senza percorsi, hash e numeri: raggruppa le stesse operazioni. */
export function normalizeLabel(label) {
	return label
		.replace(/(?:[A-Za-z]:)?[\\/][^\s]+/g, '<p>')
		.replace(/\b[0-9a-f]{7,64}\b/g, '<h>')
		.replace(/\d+/g, 'N')
		.split(/\s+/)
		.slice(0, 7)
		.join(' ');
}

function quantile(sorted, q) {
	if (sorted.length === 0) return 0;
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

export function summarize(rows) {
	const groups = new Map();
	for (const row of rows) {
		if (row.scope === 'metrics' || row.scope === 'resources' || (row.scope === 'rpc' && row.label.startsWith('traffic '))) continue;
		const key = `${row.origin}/${row.scope}\t${normalizeLabel(row.label)}`;
		let list = groups.get(key);
		if (!list) groups.set(key, (list = []));
		list.push(row.ms);
	}
	return [...groups.entries()]
		.map(([key, values]) => {
			const sorted = values.sort((a, b) => a - b);
			const [scope, label] = key.split('\t');
			return {
				scope,
				label,
				count: sorted.length,
				totalMs: sorted.reduce((sum, v) => sum + v, 0),
				p50: quantile(sorted, 0.5),
				p95: quantile(sorted, 0.95),
				max: sorted[sorted.length - 1]
			};
		})
		.sort((a, b) => b.totalMs - a.totalMs);
}

export function rates(rows, start = rows[0]?.at, end = rows.at(-1)?.at) {
	if (!(end > start)) return { minutes: 0, gitPerMinute: 0, linkPerMinute: 0, usagePairsPerHour: 0 };
	const minutes = (end - start) / 60_000;
	// Gli span git-state (cache, lettura e durata complessiva) non avviano processi.
	const git = rows.filter((r) => r.origin === 'rust' && r.scope === 'git' && r.label.startsWith('git ')).length;
	// Le richieste partite da qui: una riga `invoke`/`call_peer` per chiamata.
	const link = rows.filter((r) => r.origin === 'rust' && r.scope === 'link' && /^(invoke|call_peer) /.test(r.label)).length;
	const usage = rows.filter((r) => r.scope === 'poll' && / usage --json/.test(r.label)).length;
	return {
		minutes,
		gitPerMinute: git / minutes,
		linkPerMinute: link / minutes,
		usagePairsPerHour: usage / (minutes / 60)
	};
}

/** Tappe di ogni avvio, dal marcatore nativo (o da `app start` nei log vecchi). */
export function boots(rows) {
	const out = [];
	let current = null;
	for (const row of rows) {
		const nativeStart = row.origin === 'rust' && row.scope === 'app' && row.label.startsWith('--- avvio Studio ');
		const webStart = row.origin === 'web' && row.scope === 'boot' && row.label === 'app start';
		if (nativeStart || (webStart && (!current?.native || row.at - current.at > 180_000))) {
			current = { at: row.at - (nativeStart ? Math.round(row.sinceStart * 1000) : 0), native: nativeStart, marks: [] };
			out.push(current);
		}
		if (!current || row.at - current.at > 180_000) continue;
		if (row.scope === 'startup' || row.scope === 'boot' || row.scope === 'session') {
			current.marks.push({ afterMs: row.at - current.at, scope: row.scope, ms: row.ms, label: row.label });
		}
	}
	return out;
}

/** Somma i campioni, non i percentili. I contatori RPC sono cumulativi per processo. */
export function metrics(rows) {
	const groups = new Map();
	const traffic = new Map();
	function add(name, sample) {
		if (!Number.isSafeInteger(sample?.n) || sample.n <= 0 ||
			!Number.isFinite(sample.sum) || !Number.isFinite(sample.max)) return;
		let group = groups.get(name);
		if (!group) {
			group = { name, n: 0, sum: 0, max: sample.max, bins: new Map(), over100: 0 };
			groups.set(name, group);
		}
		group.n += sample.n;
		group.sum += sample.sum;
		group.max = Math.max(group.max, sample.max);
		for (const [ms, count] of Object.entries(sample.bins ?? {})) {
			if (!Number.isSafeInteger(count) || count <= 0 || !Number.isFinite(+ms)) continue;
			group.bins.set(+ms, (group.bins.get(+ms) ?? 0) + count);
		}
		if (Number.isSafeInteger(sample.over100)) group.over100 += sample.over100;
	}
	for (const { scope, label } of rows) {
		if (scope === 'app' && label.startsWith('--- avvio Studio ')) traffic.clear();
		if (scope === 'rpc' && label.startsWith('traffic ')) {
			const fields = Object.fromEntries(label.split(' ').slice(1).map(pair => pair.split('=')));
			const previous = traffic.get(fields.session);
			for (const key of ['in_lines', 'in_bytes', 'frames', 'bytes', 'sent', 'sent_bytes', 'delta_merged', 'progress_merged']) {
				const value = Number(fields[key]) - Number(previous?.[key] ?? 0);
				if (value >= 0) add(`rpc.${key}`, { n: 1, sum: value, max: value });
			}
			if (fields.phase === 'final') traffic.delete(fields.session);
			else traffic.set(fields.session, fields);
		}
		if (scope !== 'resources' && scope !== 'metrics') continue;
		let payload;
		try { payload = JSON.parse(label); } catch { continue; } // rotazione o ultima riga incompleta
		for (const [key, value] of Object.entries(payload ?? {})) {
			add(key, scope === 'resources' ? { n: 1, sum: value, max: value } : value);
		}
	}
	return [...groups.values()].map(({ bins, over100, ...group }) => {
		if (!bins.size) return group;
		const sorted = [...bins].sort(([a], [b]) => a - b);
		function percentile(q) {
			let target = Math.ceil(group.n * q);
			for (const [ms, n] of sorted) if ((target -= n) <= 0) return ms;
			return null;
		}
		return { ...group, p50: percentile(.5), p95: percentile(.95), over100 };
	});
}

function main() {
	const { files, check, json, since, until } = parseArgs(process.argv.slice(2));
	if (files.length === 0) {
		console.error('Nessun perf-trace.log trovato: indica il percorso.');
		process.exit(2);
	}
	const trace = files.flatMap((file) => parseLines(readFileSync(file, 'utf8'))).sort((a, b) => a.at - b.at);
	// Includi il silenzio ai bordi dell'intervallo, ma non il tempo fuori traccia.
	const start = Math.max(since, trace[0]?.at ?? Infinity);
	const end = Math.min(until, trace.at(-1)?.at ?? 0);
	const rows = trace.filter((row) => row.at >= since && row.at < until);
	const report = { files, rows: rows.length, rates: rates(rows, start, end), budgets: BUDGETS, groups: summarize(rows), boots: boots(rows), metrics: metrics(rows) };
	if (check && report.rates.minutes < 59) {
		console.error('Servono almeno 59 minuti di traccia a riposo per valutare i budget.');
		process.exitCode = 2;
	}
	const over = Object.entries(BUDGETS).filter(([key, limit]) => report.rates[key] > limit);

	if (json) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(`${report.rows} righe in ${report.rates.minutes.toFixed(0)} minuti da ${files.join(', ')}`);
		for (const [key, limit] of Object.entries(BUDGETS)) {
			const value = report.rates[key];
			console.log(`${value > limit ? 'OLTRE' : 'ok   '} ${key.padEnd(18)} ${value.toFixed(2).padStart(8)} (budget ${limit})`);
		}
		if (report.metrics.length) console.log('\nmetriche (@corsie:figli osservati, input fino al prossimo rAF; 2001 = oltre 2 s)');
		for (const m of report.metrics) {
			const detail = m.p95 == null ? `tot ${m.sum.toFixed(1)} media ${(m.sum / m.n).toFixed(1)}`
				: `p50 ${m.p50} p95 ${m.p95} >100ms ${m.over100}`;
			console.log(`${m.name.padEnd(36)} n ${m.n} ${detail} max ${m.max.toFixed(1)}`);
		}
		console.log('\nambito/etichetta (prime 40 per tempo totale)');
		for (const g of report.groups.slice(0, 40)) {
			console.log(
				`${String(g.count).padStart(7)} ${(g.totalMs / 1000).toFixed(1).padStart(9)}s p50 ${g.p50.toFixed(1).padStart(8)} p95 ${g.p95.toFixed(1).padStart(8)}  ${g.scope} ${g.label}`
			);
		}
		for (const boot of report.boots.slice(-5)) {
			console.log(`\navvio ${new Date(boot.at).toISOString()}`);
			for (const mark of boot.marks.slice(0, 40)) {
				console.log(`  +${String(mark.afterMs).padStart(6)} ms ${mark.scope} ${mark.ms.toFixed(1)} ${mark.label}`);
			}
		}
	}
	if (check && !process.exitCode && over.length > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
