import { invoke, type MachineId } from '#lib/backend/ipc.ts';
import { localIntelligence } from '#lib/stores/localIntelligence.svelte.ts';
import { randomUUID } from '#lib/utils/randomId.ts';
import { tableView, type TableView } from './tableView.ts';

// Solo impronte e lettere, mai testo della conversazione nello storage.
const storageKey = 'studio.tableViews.v1';
const answers = new Map<string, string>();
let loaded = false;
let tail = Promise.resolve();

function cached(key: string) {
	if (!loaded) {
		loaded = true;
		try {
			const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
			for (const [k, v] of Object.entries(saved)) {
				if (typeof v === 'string' && /^[DLCEVKG]$/.test(v)) answers.set(k, v);
			}
		} catch { /* Archiviazione non disponibile: resta la cache in memoria. */ }
	}
	return answers.get(key);
}

export function inferTable(header: string[], rows: string[][], machine: MachineId, signal: AbortSignal): Promise<TableView> {
	// Le chat riaperte possono mostrare molte tabelle insieme. Controllare cache
	// e visibilita' al proprio turno evita sia processi concorrenti sia duplicati.
	async function infer(): Promise<TableView> {
		if (signal.aborted || localIntelligence.mode === 'local') return 'grid';
		const raw = new TextEncoder().encode(JSON.stringify([machine, header, rows]));
		const digest = await crypto.subtle.digest('SHA-256', raw);
		const key = btoa(String.fromCharCode(...new Uint8Array(digest)));
		let answer = cached(key);
		if (!answer) {
			if (signal.aborted) return 'grid';
			const sample = [header, ...rows.slice(0, 3)].map(row => row.map(cell => cell.slice(0, 100)));
			if (header.length > 8 || /\b(password|secret|token|credenziali|api[ _-]?key|authorization|chiave privata)\b/i.test(sample.flat().join(' '))) return 'grid';
			const jobId = `table-${randomUUID() ?? Date.now()}`;
			// Il job avviato e non piu' utile si annulla; la coda aspetta comunque
			// la sua uscita, cosi' resta un solo processo alla volta.
			const cancel = () => void invoke('cancel_prompt_helper', { jobId }, { machine }).catch(() => {});
			signal.addEventListener('abort', cancel, { once: true });
			try {
				const { output } = await invoke<{ output: string }>('run_prompt_helper', {
					kind: 'table', model: '@smol', fallback: '', level: 'A', jobId,
					text: JSON.stringify({ header: sample[0], rows: sample.slice(1) })
				}, { machine });
				answer = output.trim();
			} finally {
				signal.removeEventListener('abort', cancel);
			}
			if (!/^[DLCEVKG]$/.test(answer)) return 'grid';
			answers.set(key, answer);
			if (answers.size > 256) answers.delete(answers.keys().next().value!);
			try { localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(answers))); }
			catch { /* Quota esaurita: riusa comunque il risultato nella sessione. */ }
		}
		return tableView(header, rows, answer) ?? 'grid';
	}
	const result = tail.then(infer).catch((): TableView => 'grid');
	tail = result.then(() => {});
	return result;
}
