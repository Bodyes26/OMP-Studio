/**
 * Ripresa dei task in coda sotto il composer: ordinamento, gruppi per
 * argomento e suggerimenti di preparazione. Tutto puro e locale: legge il
 * contenuto reale dei task, non chiama provider e non altera gli originali.
 */
import { freshGeneratedTitle, taskLabel } from '../stores/taskTitle.ts';
import { stripEditorContext } from '../editor/editorContextParsing.ts';
import { findReferences } from './referenceSyntax.ts';
import type { StudioTask } from '../stores/taskSerialization.ts';

export type TaskHomeKind = 'discuss' | 'merge' | 'compare';

export interface TaskHomeGroup {
	id: string;
	label: string;
	/** Vero quando il gruppo nasce da termini condivisi tra più task. */
	affinity: boolean;
	tasks: StudioTask[];
	taskIds: string[];
	count: number;
	scheduledCount: number;
	imageCount: number;
	/** Termini condivisi, dal più rappresentativo. */
	sharedTerms: string[];
}

export interface TaskHomeSuggestion {
	kind: 'merge' | 'compare';
	ids: string[];
	count: number;
	term: string;
	allWithImages: boolean;
}

export interface TaskHomeView {
	mode: 'empty' | 'single' | 'topics';
	reason: 'empty' | 'few' | 'scheduled' | 'numerous';
	/** Task in coda del progetto, in ordine di coda. */
	tasks: StudioTask[];
	/** Task in coda ordinati per ripresa: programmati prima, poi i più recenti. */
	ranked: StudioTask[];
	groups: TaskHomeGroup[];
	counts: {
		total: number;
		groups: number;
		scheduled: number;
		withImages: number;
	};
}

export interface SuggestTaskHomeOptions {
	hasDraft?: boolean;
	hasSelection?: boolean;
}

/** Sotto questa soglia la ripresa mostra le richieste una per una. */
export const TASK_HOME_SINGLE_LIMIT = 4;
/** Quante richieste recenti stanno in testa alla vista per argomenti. */
export const TASK_HOME_VISIBLE_LIMIT = 3;
const LABEL_MAX = 48;

// Parole funzione e verbi/termini generici di richiesta: non dicono di cosa
// parla un task. I nomi di dominio restano invece nel contenuto reale.
const STOP_WORDS = [
	// Italiano: articoli, preposizioni, pronomi, congiunzioni, ausiliari.
	'a', 'ad', 'al', 'allo', 'ai', 'agli', 'alla', 'alle', 'con', 'col', 'coi', 'da', 'dal', 'dallo',
	'dai', 'dagli', 'dalla', 'dalle', 'di', 'del', 'dello', 'dei', 'degli', 'della', 'delle', 'in',
	'nel', 'nello', 'nei', 'negli', 'nella', 'nelle', 'su', 'sul', 'sullo', 'sui', 'sugli', 'sulla',
	'sulle', 'per', 'tra', 'fra', 'e', 'ed', 'o', 'od', 'ma', 'se', 'che', 'chi', 'cui', 'non', 'no',
	'si', 'ci', 'vi', 'ne', 'mi', 'ti', 'gli', 'le', 'lo', 'la', 'un', 'uno', 'una', 'il', 'i', 'sono',
	'sei', 'siamo', 'siete', 'essere', 'stato', 'stata', 'stati', 'state', 'ho', 'hai', 'ha',
	'abbiamo', 'avete', 'hanno', 'sia', 'questo', 'questa', 'questi', 'queste', 'quello', 'quella',
	'quelli', 'quelle', 'suo', 'sua', 'suoi', 'sue', 'mio', 'mia', 'miei', 'mie', 'tuo', 'tua', 'tuoi',
	'tue', 'loro', 'ogni', 'anche', 'ancora', 'gia', 'piu', 'molto', 'molta', 'molti', 'molte',
	'poco', 'quale', 'quali', 'quando', 'quanto', 'dove', 'come', 'perche', 'pero', 'quindi',
	'allora', 'dopo', 'prima', 'durante', 'mentre', 'senza', 'sopra', 'sotto', 'dentro', 'fuori',
	'oltre', 'verso', 'entro', 'fino', 'finche', 'affinche', 'appena', 'ora', 'adesso', 'poi',
	'sempre', 'mai', 'qui', 'qua', 'li', 'la', 'bene', 'male', 'cosi', 'tutto', 'tutti', 'tutte',
	'tutta', 'altro', 'altra', 'altri', 'altre', 'stesso', 'stessa', 'stessi', 'stesse', 'fare',
	'fai', 'fa', 'fatto', 'devo', 'deve', 'devono', 'dobbiamo', 'bisogna', 'vorrei', 'voglio',
	'vogliamo', 'puo', 'possono', 'posso', 'possibile', 'serve', 'servono', 'servire', 'usare',
	'usato', 'usa', 'andare', 'vada', 'vanno', 'ecc',
	// Verbi d'azione e parole di contesto troppo generiche per fare affinità.
	'aggiorna', 'aggiornare', 'aggiornato', 'aggiornati', 'aggiornata', 'aggiornate', 'sistema',
	'sistemare', 'sistemato', 'sistemata', 'controlla', 'controllare', 'controllato', 'rivedi',
	'rivedere', 'rivediamo', 'prepara', 'preparare', 'preparato', 'crea', 'creare', 'creato',
	'creata', 'aggiungi', 'aggiungere', 'aggiunto', 'modificare', 'modifica', 'modificato',
	'correggi', 'correggere', 'corretto', 'togli', 'togliere', 'rimuovi', 'rimuovere', 'mostra',
	'mostrare', 'prova', 'provare', 'provato', 'verifica', 'verificare', 'implementa',
	'implementare', 'migliora', 'migliorare', 'migliorato', 'ripara', 'riparare', 'configura',
	'configurare', 'integra', 'integrare', 'gestisci', 'gestire', 'sostituisci', 'sostituire',
	'confronta', 'confrontare', 'confrontiamo', 'analizza', 'analizzare', 'riscrivi', 'riscrivere',
	'ricostruisci', 'ricostruire', 'ripulisci', 'pulire', 'impagina', 'impaginare', 'funziona',
	'funzionare', 'rotto', 'rotta', 'rotti', 'rotte', 'errore', 'errori', 'problema', 'problemi',
	'bug', 'task', 'tasks', 'incarico', 'incarichi', 'richiesta', 'richieste', 'segnalazione',
	'segnalazioni', 'report', 'reports', 'lavoro', 'lavori', 'screenshot', 'immagine', 'immagini',
	'allinea', 'allineare', 'allegato', 'allegati', 'image', 'images', 'align', 'attachment', 'ref',
	'progetto', 'progetti', 'pagina', 'pagine', 'file', 'files', 'codice', 'componente',
	'componenti', 'funzione', 'funzioni', 'schermata', 'schermate', 'schermo', 'schermi', 'nuova',
	'nuovo', 'nuovi', 'nuove', 'vecchio', 'vecchia', 'vecchi', 'vecchie',
	// Inglese.
	'the', 'and', 'for', 'with', 'this', 'that', 'these', 'those', 'from', 'into', 'onto', 'over',
	'under', 'about', 'after', 'before', 'during', 'while', 'without', 'within', 'should', 'would',
	'could', 'can', 'will', 'shall', 'must', 'have', 'has', 'had', 'are', 'was', 'were', 'been',
	'being', 'is', 'be', 'am', 'do', 'does', 'did', 'done', 'make', 'makes', 'made', 'use', 'used',
	'using', 'add', 'adds', 'added', 'fix', 'fixes', 'fixed', 'update', 'updates', 'updated',
	'remove', 'removes', 'removed', 'check', 'checks', 'checked', 'review', 'reviews', 'reviewed',
	'change', 'changes', 'changed', 'create', 'creates', 'created', 'improve', 'improves',
	'improved', 'test', 'tests', 'tested', 'all', 'any', 'some', 'more', 'most', 'less', 'few',
	'many', 'much', 'very', 'just', 'also', 'only', 'not', 'no', 'yes', 'but', 'or', 'if', 'then',
	'than', 'when', 'where', 'which', 'who', 'whom', 'what', 'why', 'how', 'page', 'pages', 'file',
	'files', 'code', 'project', 'projects', 'screen', 'screens', 'error', 'errors', 'issue',
	'issues', 'problem', 'problems', 'feature', 'features', 'component', 'components'
];

function foldWord(raw: string): string {
	return raw.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

function stemFolded(folded: string): string {
	if (folded.length > 4 && /[aeiou]$/.test(folded)) return folded.slice(0, -1);
	return folded;
}

const STOP_STEMS = new Set(STOP_WORDS.map((word) => stemFolded(foldWord(word))));

interface TaskTerms {
	stems: string[];
	display: Map<string, string>;
}

interface IndexedTerms {
	task: StudioTask;
	terms: TaskTerms;
}

function extractTerms(task: StudioTask): TaskTerms {
	const stems: string[] = [];
	const display = new Map<string, string>();
	const generated = freshGeneratedTitle(task);
	const prompt = stripEditorContext(task.prompt).replace(/@ref:task:\S+/g, '');
	const text = generated ? `${generated}\n${prompt}` : prompt;
	const tokens = text.match(/[\p{L}\p{N}]+/gu) ?? [];
	for (const raw of tokens) {
		const folded = foldWord(raw);
		if (folded.length < 3 || !/\p{L}/u.test(folded)) continue;
		const stem = stemFolded(folded);
		if (STOP_STEMS.has(stem)) continue;
		if (display.has(stem)) continue;
		stems.push(stem);
		display.set(
			stem,
			raw.length <= 5 && raw === raw.toUpperCase() && /\p{L}/u.test(raw)
				? raw
				: `${raw.charAt(0).toUpperCase()}${raw.slice(1).toLowerCase()}`
		);
	}
	return { stems, display };
}

function fallbackLabel(task: StudioTask): string {
	const label = taskLabel(task);
	if (!label) return '';
	const clean = label.replace(/\s+/g, ' ').trim();
	return clean.length <= LABEL_MAX ? clean : `${clean.slice(0, LABEL_MAX - 1).trimEnd()}…`;
}

function hasImages(task: StudioTask): boolean {
	return Array.isArray(task.images) && task.images.length > 0;
}

function compareIds(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

/** Task queued del progetto, in ordine di coda, senza duplicati né mutazioni. */
export function queuedTasks(tasks: readonly StudioTask[]): StudioTask[] {
	const ordered = tasks
		.filter((task) => task.status === 'queued' && !task.resume)
		.sort((left, right) => left.position - right.position || left.createdAt - right.createdAt);
	const seen = new Set<string>();
	const unique: StudioTask[] = [];
	for (const task of ordered) {
		if (seen.has(task.id)) continue;
		seen.add(task.id);
		unique.push(task);
	}
	return unique;
}

function rankQueued(tasks: readonly StudioTask[]): StudioTask[] {
	return tasks.slice().sort((left, right) => {
		const leftSchedule = left.schedule;
		const rightSchedule = right.schedule;
		if (leftSchedule || rightSchedule) {
			if (!leftSchedule) return 1;
			if (!rightSchedule) return -1;
			if (Boolean(leftSchedule.missed) !== Boolean(rightSchedule.missed)) {
				return leftSchedule.missed ? -1 : 1;
			}
			const leftAt = leftSchedule.notBefore ?? Number.MAX_SAFE_INTEGER;
			const rightAt = rightSchedule.notBefore ?? Number.MAX_SAFE_INTEGER;
			if (leftAt !== rightAt) return leftAt - rightAt;
			if (leftSchedule.setAt !== rightSchedule.setAt) return rightSchedule.setAt - leftSchedule.setAt;
		}
		if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt;
		if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt;
		if (left.position !== right.position) return left.position - right.position;
		return compareIds(left.id, right.id);
	});
}

/** Task in coda ordinati per la ripresa (programmati e recenti in testa). */
export function rankTaskHome(tasks: readonly StudioTask[]): StudioTask[] {
	return rankQueued(queuedTasks(tasks));
}

function groupQueued(tasks: readonly StudioTask[]): TaskHomeGroup[] {
	const indexed: IndexedTerms[] = tasks.map((task) => ({ task, terms: extractTerms(task) }));
	const frequencies = new Map<string, number>();
	for (const entry of indexed) {
		for (const stem of entry.terms.stems) {
			frequencies.set(stem, (frequencies.get(stem) ?? 0) + 1);
		}
	}

	// Ogni task sceglie il proprio argomento: il termine condiviso con più
	// task della coda (a parità, il primo nel testo). I task senza un termine
	// condiviso restano gruppi singoli con il loro titolo.
	const buckets = new Map<string, IndexedTerms[]>();
	for (const entry of indexed) {
		let topic: string | null = null;
		let bestFrequency = 1;
		for (const stem of entry.terms.stems) {
			const frequency = frequencies.get(stem) ?? 1;
			if (frequency > bestFrequency) {
				topic = stem;
				bestFrequency = frequency;
			}
		}
		const key = topic ? `term:${topic}` : `task:${entry.task.id}`;
		const bucket = buckets.get(key);
		if (bucket) bucket.push(entry);
		else buckets.set(key, [entry]);
	}

	const usedIds = new Set<string>();
	const uniqueId = (base: string): string => {
		let id = base;
		let suffix = 2;
		while (usedIds.has(id)) id = `${base}:${suffix++}`;
		usedIds.add(id);
		return id;
	};

	return Array.from(buckets.entries()).map(([key, members]): TaskHomeGroup => {
		const clusterTasks = members.map((entry) => entry.task);
		const imageCount = clusterTasks.filter(hasImages).length;
		const scheduledCount = clusterTasks.filter((task) => Boolean(task.schedule)).length;

		if (members.length === 1) {
			const task = clusterTasks[0];
			return {
				id: uniqueId(`task:${task.id}`),
				label: fallbackLabel(task),
				affinity: false,
				tasks: clusterTasks,
				taskIds: [task.id],
				count: 1,
				scheduledCount,
				imageCount,
				sharedTerms: []
			};
		}

		const termCounts = new Map<
			string,
			{ count: number; firstMember: number; firstTerm: number; display: string }
		>();
		members.forEach((entry, memberIndex) => {
			entry.terms.stems.forEach((stem, termIndex) => {
				const current = termCounts.get(stem);
				if (current) current.count++;
				else {
					termCounts.set(stem, {
						count: 1,
						firstMember: memberIndex,
						firstTerm: termIndex,
						display: entry.terms.display.get(stem) ?? stem
					});
				}
			});
		});
		const shared = Array.from(termCounts.entries())
			.filter(([, info]) => info.count >= 2)
			.sort(
				(left, right) =>
					right[1].count - left[1].count ||
					left[1].firstMember - right[1].firstMember ||
					left[1].firstTerm - right[1].firstTerm ||
					compareIds(left[0], right[0])
			);
		const sharedDisplay = shared.map(([, info]) => info.display);
		const label = sharedDisplay[0] ?? fallbackLabel(clusterTasks[0]);
		return {
			id: uniqueId(key),
			label,
			affinity: true,
			tasks: clusterTasks,
			taskIds: clusterTasks.map((task) => task.id),
			count: clusterTasks.length,
			scheduledCount,
			imageCount,
			sharedTerms: sharedDisplay
		};
	});
}

/** Raggruppa i task in coda per contenuto reale, in ordine di coda. */
export function groupTaskHome(tasks: readonly StudioTask[]): TaskHomeGroup[] {
	return groupQueued(queuedTasks(tasks));
}

/** Stato completo della ripresa adattiva con motivazione e conteggi. */
export function buildTaskHomeView(tasks: readonly StudioTask[]): TaskHomeView {
	const queued = queuedTasks(tasks);
	if (!queued.length) {
		return {
			mode: 'empty',
			reason: 'empty',
			tasks: [],
			ranked: [],
			groups: [],
			counts: { total: 0, groups: 0, scheduled: 0, withImages: 0 }
		};
	}
	const groups = groupQueued(queued);
	const scheduled = queued.filter((task) => Boolean(task.schedule)).length;
	const withImages = queued.filter(hasImages).length;
	const few = queued.length <= TASK_HOME_SINGLE_LIMIT;
	const allScheduled = !few && scheduled === queued.length;
	const single = few || allScheduled;
	return {
		mode: single ? 'single' : 'topics',
		reason: few ? 'few' : allScheduled ? 'scheduled' : 'numerous',
		tasks: queued,
		ranked: rankQueued(queued),
		groups,
		counts: { total: queued.length, groups: groups.length, scheduled, withImages }
	};
}

export function suggestTaskHome(
	view: TaskHomeView,
	options: SuggestTaskHomeOptions = {}
): TaskHomeSuggestion | null {
	if (options.hasDraft || options.hasSelection) return null;
	if (view.mode === 'empty') return null;

	// Non proporre di unire di nuovo una sintesi e le sue fonti.
	const linked = new Set<string>();
	for (const task of view.tasks) {
		for (const ref of findReferences(task.prompt)) {
			if (ref.kind !== 'task') continue;
			linked.add(task.id);
			linked.add(ref.locator);
		}
	}
	const rankedIndex = new Map(view.ranked.map((task, index) => [task.id, index]));
	const queueIndex = new Map(view.tasks.map((task, index) => [task.id, index]));
	const candidates = view.groups
		.filter(group => group.affinity && !group.taskIds.some(id => linked.has(id)))
		.map((group) => {
			const allWithImages = group.tasks.every(hasImages);
			const bestRank = Math.min(...group.taskIds.map((id) => rankedIndex.get(id) ?? Number.MAX_SAFE_INTEGER));
			return { group, allWithImages, bestRank, firstQueue: queueIndex.get(group.taskIds[0]) ?? Number.MAX_SAFE_INTEGER };
		})
		.sort(
			(left, right) =>
				Number(right.allWithImages) - Number(left.allWithImages) ||
				right.group.count - left.group.count ||
				left.bestRank - right.bestRank ||
				left.firstQueue - right.firstQueue ||
				compareIds(left.group.id, right.group.id)
		);
	const best = candidates[0];
	if (!best) return null;
	return {
		kind: best.allWithImages ? 'merge' : 'compare',
		ids: best.group.taskIds.slice(),
		count: best.group.count,
		term: best.group.sharedTerms[0],
		allWithImages: best.allWithImages
	};
}

/** Id selezionati ancora in coda, nell'ordine di selezione, senza duplicati. */
export function selectedQueuedIds(
	tasks: readonly StudioTask[],
	selected: readonly string[]
): string[] {
	if (!selected.length) return [];
	const valid = new Set(tasks.filter(t => t.status === 'queued' && !t.resume).map(t => t.id));
	const seen = new Set<string>();
	const kept: string[] = [];
	for (const id of selected) {
		if (!valid.has(id) || seen.has(id)) continue;
		seen.add(id);
		kept.push(id);
	}
	return kept;
}
