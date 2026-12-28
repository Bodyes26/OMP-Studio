import { invoke } from '#lib/backend/ipc.ts';

export interface PreparationSource {
	kind: 'file' | 'history' | 'decision';
	label: string;
	excerpt: string;
	revision: string;
	path?: string;
}

interface PreparationInput {
	projectPath: string;
	machineId: string;
	prompt: string;
	level: 'A' | 'B' | 'C';
	files: boolean;
	history: boolean;
	maxContextChars: number;
	signal: AbortSignal;
}

const common = new Set(`aggiungi aggiungere aggiorna cambia correggi crea deve devo fare fai fatto file funzione implementa modifica progetto questa questo sistema vorrei voglio dovrebbe nella nelle dello della delle degli alla alle anche come quando prima dopo senza solo sono tutti ogni così puoi poter possibile per con che del una nel dei dai tra più sul all fix add update change implement please want would should make need project function this that with from into for the and not when how`.split(' '));

// I primi termini interrogano anche l'indice delle sessioni: privilegiare un
// simbolo, un ID di requisito o un nome di file rispetto ai verbi del dettato.
function searchTerms(prompt: string): string[] {
	const terms = new Map<string, number>();
	for (const match of prompt.matchAll(/[\p{L}_][\p{L}\p{N}_]*(?:[.-][\p{L}\p{N}_]+)*/gu)) {
		const word = match[0];
		const lower = word.toLowerCase();
		if (word.length < 3 || word.length > 80 || common.has(lower) || terms.has(lower)) continue;
		const specific = /[a-z][A-Z]|[_.\d-]/.test(word);
		terms.set(lower, (specific ? 100 : 0) + word.length);
		if (terms.size >= 96) break;
	}
	return [...terms.keys()].sort((a, b) => terms.get(b)! - terms.get(a)!).slice(0, 8);
}

// Tauri non può interrompere un invoke in volo. Scollegare subito chi ha
// annullato senza consegnargli il risultato tardivo o lasciare un listener.
async function untilAbort<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
	const { promise, reject } = Promise.withResolvers<never>();
	const abort = () => reject(signal.reason);
	signal.addEventListener('abort', abort, { once: true });
	if (signal.aborted) abort();
	try {
		return await Promise.race([request, promise]);
	} finally {
		signal.removeEventListener('abort', abort);
	}
}

function withinBudget(sources: PreparationSource[], budget: number): PreparationSource[] {
	const result: PreparationSource[] = [];
	// Contare anche i riferimenti e l'escaping JSON; ripartire lo spazio fra
	// le prime fonti, così un file lungo non esclude decisioni e conversazioni.
	let remaining = Math.floor(budget) - 2;
	for (let i = 0; i < sources.length && remaining > 0; i++) {
		const source = sources[i];
		const prefix = result.length ? 1 : 0;
		const overhead = JSON.stringify({ ...source, excerpt: '' }).length + prefix;
		const share = Math.floor(remaining / Math.min(3, sources.length - i));
		const available = Math.min(remaining, Math.max(share, overhead + 120)) - overhead;
		if (available <= 0) continue;
		let size = Math.min(source.excerpt.length, available);
		while (size > 0) {
			if (/[\uD800-\uDBFF]/.test(source.excerpt[size - 1])) size--;
			const excerpt = source.excerpt.slice(0, size).trimEnd();
			if (!excerpt) break;
			const cost = JSON.stringify(excerpt).length - 2;
			if (cost <= available) {
				result.push({ ...source, excerpt });
				remaining -= overhead + cost;
				break;
			}
			size = Math.floor(size * available / cost);
		}
	}
	return result;
}

export async function collectPreparationContext(input: PreparationInput): Promise<PreparationSource[]> {
	const { signal, projectPath, machineId, level, files, history, maxContextChars } = input;
	signal.throwIfAborted();
	if (!projectPath.trim() || !machineId || !Number.isFinite(maxContextChars) || maxContextChars <= 0) return [];
	if (!files && (!history || level === 'A')) return [];
	const terms = level === 'A' ? [] : searchTerms(input.prompt);
	const historyEnabled = history && terms.length > 0;
	if (!files && !historyEnabled) return [];
	const sources = await untilAbort(invoke<PreparationSource[]>('task_context_sources', {
		projectPath, terms, filesEnabled: files, historyEnabled, deep: level === 'C'
	}, { machine: machineId, background: true }), signal);
	signal.throwIfAborted();
	return withinBudget(sources, maxContextChars);
}

/** Rilegge soltanto le fonti effettivamente citate. Un riferimento sparito,
 * escluso da Git o non più verificabile non convalida una proposta salvata. */
export async function sourcesChanged(projectPath: string, machineId: string, sources: PreparationSource[]): Promise<boolean> {
	if (!sources.length) return false;
	if (!projectPath.trim() || !machineId) return true;
	const files: string[] = [];
	const sessions: string[] = [];
	for (const source of sources) {
		if (source.kind === 'history') sessions.push(source.label);
		else if (source.path) files.push(source.path);
		else return true;
	}
	try {
		const current = await invoke<PreparationSource[]>('task_context_sources', {
			projectPath, terms: [], filesEnabled: !!files.length, historyEnabled: !!sessions.length,
			deep: true, verify: { files, sessions }
		}, { machine: machineId, background: true });
		return sources.some(source => !current.some(other => other.kind === source.kind &&
			(source.kind === 'history' ? other.label === source.label : other.path === source.path) &&
			other.revision === source.revision));
	} catch {
		return true;
	}
}
