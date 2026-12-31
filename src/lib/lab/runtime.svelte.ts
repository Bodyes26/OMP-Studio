// Runtime reattivo per corsia Laboratorio (Svelte 5 runes).
//
// Governa il ciclo di vita dell'anteprima:
//  - Watcher del filesystem con debounce a 150 ms;
//  - Compilazione esbuild su Web Worker e pubblicazione sul server loopback Rust;
//  - Aggiornamento continuo di .lab/preview-status.json con errori di compilazione e runtime;
//  - Chiusura revisione git (commit automatico) a fine turno agente e sync titolo/indice;
//  - Consultazione storica e ripristino di revisioni precedenti.

import type { UnlistenFn } from '#lib/backend/ipc.ts';
import type { AgentSession } from '#lib/agent/session.svelte.ts';
import { labApi as localLabApi, type LabApi } from './api';
import { compileLabPrototypeInWorker } from './compiler';
import { CoalescedRounds } from './rounds';
import { buildLabPreviewHtml } from './preview-builder';
import { perfSpan } from '#lib/perf.ts';
import { hashedBundleName, mergeLabFiles, sortedLabFiles } from './labFiles';
import { shouldReuseLabRuntime } from './runtimeRegistry';
import { ensureSharedVendorPublished } from './sharedVendor';
import { m } from '#lib/paraglide/messages.js';
import {
	LAB_CHANGED_EVENT,
	type LabChangedEvent,
	type LabIndexPatch,
	type LabPreviewError,
	type LabFile,
	type LabRevision,
	type LabServedFile
} from './types';

export interface LabLaneRuntimeConfig {
	projectId: string;
	laneId: string;
	prototypeId: string;
	workspacePath: string;
	projectPath: string | null;
	session: AgentSession;
	/**
	 * Comandi del Laboratorio della superficie (S3-link-front-05): su un
	 * progetto di un'altra macchina leggono e scrivono li'. Assente = questa.
	 */
	api?: LabApi;
}

export class LabLaneRuntime {
	readonly projectId: string;
	readonly laneId: string;
	readonly prototypeId: string;
	readonly workspacePath: string;
	readonly projectPath: string | null;
	/**
	 * Sessione della corsia: il runtime sopravvive al montaggio (PF-Q4), la
	 * sessione no (riavvio di omp, ripresa). Si aggiorna a ogni montaggio.
	 */
	session: AgentSession;
	readonly api: LabApi;

	readonly watchKey: string;

	// Stato reattivo
	url = $state<string | null>(null);
	// Cresce a ogni pubblicazione riuscita. Il server riusa lo stesso URL per
	// la stessa chiave, quindi e' questo contatore a dire all'iframe di ricaricarsi.
	publishSeq = $state(0);
	isCompiling = $state(false);
	isInitialLoading = $state(true);
	compileErrors = $state<LabPreviewError[]>([]);
	runtimeErrors = $state<LabPreviewError[]>([]);
	activeRevisionSha = $state<string | null>(null);
	isViewingHistorical = $state(false);
	/** Revisioni git del prototipo: caricate all'avvio della corsia e a fine turno. */
	revisions = $state<LabRevision[]>([]);

	/**
	 * Copia dei file del workspace (PF-L5). L'evento `lab://changed` porta i
	 * percorsi toccati: si rileggono solo quelli, invece dell'intero spazio di
	 * lavoro a ogni salvataggio.
	 */
	private files = new Map<string, LabFile>();
	private lastCompiledAt = 0;
	private lastSourceStamp = 0;
	private debounceTimer: number | null = null;
	/** Percorsi arrivati da `lab://changed` e non ancora compilati. */
	private pendingPaths = new Set<string>();
	/** Almeno uno dei percorsi in attesa e' arrivato con l'agente al lavoro. */
	private pendingForAgent = false;
	private rounds = new CoalescedRounds((paths, forAgent) => this.runRound(paths, forAgent));
	/** Anteprima a video: le sue compilazioni passano avanti sul worker (PERF-022). */
	visible = false;
	/**
	 * La pubblicazione corrente nasce da lavoro dell'agente: l'iframe la carica
	 * anche nascosto, perche' gli errori di esecuzione arrivano solo da li'.
	 */
	publishedForAgent = $state(false);
	private unlistenFn: UnlistenFn | null = null;
	private isStarted = false;
	private startGeneration = 0;
	/** Chiave pubblicata per la revisione storica mostrata: si toglie quando si esce. */
	private historicalKey: string | null = null;

	constructor(config: LabLaneRuntimeConfig) {
		this.projectId = config.projectId;
		this.laneId = config.laneId;
		this.prototypeId = config.prototypeId;
		this.workspacePath = config.workspacePath;
		this.projectPath = config.projectPath;
		this.session = config.session;
		this.api = config.api ?? localLabApi;
		// Chiave del watcher indipendente dalla macchina: l'id di progetto e'
		// gia' unico, e `disposeLabRuntime` la ricostruisce senza sapere dove
		// gira il Laboratorio.
		this.watchKey = `${this.projectId}:${this.laneId}`;
	}

	get allErrors(): LabPreviewError[] {
		return [...this.compileErrors, ...this.runtimeErrors];
	}

	get hasErrors(): boolean {
		return this.allErrors.length > 0;
	}

	/** Vero quando watcher e ascolto sono attivi (montare di nuovo non li riavvia). */
	get started(): boolean {
		return this.isStarted;
	}

	async start(): Promise<void> {
		if (this.isStarted) return;
		this.isStarted = true;
		const generation = ++this.startGeneration;
		// `stop()` puo' arrivare durante uno qualsiasi degli await (corsia
		// smontata mentre il runtime nasceva): da li' in poi cio' che questo
		// avvio registra va smontato subito, o watcher e listener restano vivi.
		const stopped = () => !this.isStarted || generation !== this.startGeneration;

		try {
			await ensureSharedVendorPublished();
			if (stopped()) return;
			await this.api.watchStart(this.workspacePath, this.watchKey);
			if (stopped()) {
				// Un avvio piu' recente usa la stessa chiave: il suo watcher non va toccato.
				if (!this.isStarted) await this.api.watchStop(this.watchKey).catch(() => {});
				return;
			}

			// L'ascolto passa dal backend della superficie: su un progetto di
			// un'altra macchina l'evento arriva instradato (S3-link-front-05).
			const unlisten = await this.api.backend.listen<LabChangedEvent>(LAB_CHANGED_EVENT, (event) => {
				if (event.payload.key === this.watchKey) {
					this.scheduleRecompile(event.payload.paths ?? []);
				}
			});
			if (stopped()) {
				unlisten();
				return;
			}
			this.unlistenFn = unlisten;

			await this.recompileAndPublish();
			if (stopped()) return;
			// Le revisioni si leggono qui, una volta per corsia: montare di nuovo
			// l'anteprima non rilancia `lab_git_log` (PF-Q4, PF-L5).
			await this.loadRevisions();
			if (stopped()) return;
			// Recupera titolo e riepilogo di una fine richiesta persa (Studio
			// chiuso o corsia smontata mentre l'agente lavorava).
			await this.syncMeta(null);
		} catch (err) {
			console.error('Errore durante l\'avvio del runtime Lab:', err);
			// Senza l'ascolto l'anteprima resterebbe in caricamento: si dice
			// l'errore e si smonta, cosi' riaprirla riprova.
			if (stopped() || this.unlistenFn) return;
			this.compileErrors = [{ kind: 'compile', message: err instanceof Error ? err.message : String(err) }];
			this.isInitialLoading = false;
			await this.stop();
		}
	}

	/** Smonta timer, listener e watcher; la promessa si risolve a watcher fermo. */
	async stop(): Promise<void> {
		if (!this.isStarted) return;
		this.isStarted = false;
		this.startGeneration += 1;
		this.rounds.clear();

		if (this.debounceTimer !== null) {
			window.clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}

		if (this.unlistenFn) {
			this.unlistenFn();
			this.unlistenFn = null;
		}

		await this.api.watchStop(this.watchKey).catch(() => {});
		// Anche la revisione storica pubblicata esce dal server (S8-17).
		await this.dropHistoricalPublish();
	}

	scheduleRecompile(paths: string[] = []): void {
		for (const path of paths) this.pendingPaths.add(path);
		this.pendingForAgent ||= this.agentActive();
		if (this.debounceTimer !== null) {
			window.clearTimeout(this.debounceTimer);
		}
		this.debounceTimer = window.setTimeout(() => {
			this.debounceTimer = null;
			const changed = [...this.pendingPaths];
			const forAgent = this.pendingForAgent;
			this.pendingPaths.clear();
			this.pendingForAgent = false;
			void this.rounds.request(changed, forAgent);
		}, 150);
	}

	private agentActive(): boolean {
		return this.session.isStreaming || this.session.agentState === 'working';
	}

	/** Ricompila e pubblica da uno snapshot completo (avvio, ricarica, ripristino). */
	recompileAndPublish(): Promise<void> {
		return this.rounds.request(undefined, this.agentActive());
	}

	/** Con i percorsi si rileggono solo quelli (PF-L5). */
	private async runRound(changedPaths: string[] | undefined, forAgent: boolean): Promise<void> {
		this.isCompiling = true;
		const closeSpan = perfSpan('lab', 'compile round trip');
		try {
			await ensureSharedVendorPublished();
			const incremental = changedPaths && changedPaths.length > 0 && this.files.size > 0;
			const snapshot = await this.api.snapshot(
				this.workspacePath,
				incremental ? changedPaths : undefined
			);
			this.files = incremental
				? mergeLabFiles(this.files, changedPaths!, snapshot)
				: new Map(snapshot.map((file) => [file.path, file]));
			const files = sortedLabFiles(this.files.values());
			const sourceStamp = Date.now();
			const result = await compileLabPrototypeInWorker(files, { urgent: () => this.visible });
			this.compileErrors = result.errors;
			this.runtimeErrors = [];

			if (!result.ok) {
				await this.api.writePreviewStatus(this.workspacePath, {
					url: this.url,
					compiledAt: Date.now(),
					sourceStamp,
					ok: false,
					errors: result.errors
				});
				return;
			}

			// Nome con hash del contenuto (PF-Q6): il bundle si tiene in cache
			// immutabile, il documento resta `no-store` e nomina quello nuovo.
			const bundleFile = hashedBundleName(result.compiledJs);
			const html = buildLabPreviewHtml({
				importMap: result.importMap,
				compiledCss: result.compiledCss,
				bundleFile
			});

			const servedFiles: LabServedFile[] = [
				{
					path: 'index.html',
					content: html,
					contentType: 'text/html'
				},
				{
					path: bundleFile,
					content: result.compiledJs,
					contentType: 'application/javascript'
				}
			];

			const published = await this.api.publish(this.prototypeId, servedFiles);
			this.publishedForAgent = forAgent || this.agentActive();
			this.url = published.url;
			this.publishSeq += 1;
			this.lastCompiledAt = Date.now();
			this.lastSourceStamp = sourceStamp;
			if (this.isViewingHistorical) {
				this.isViewingHistorical = false;
				this.activeRevisionSha = null;
				await this.dropHistoricalPublish();
			}

			await this.api.writePreviewStatus(this.workspacePath, {
				url: published.url,
				compiledAt: this.lastCompiledAt,
				sourceStamp,
				ok: true,
				errors: []
			});
		} catch (err) {
			// I percorsi di questo giro sono persi: il prossimo rilegge tutto.
			this.files.clear();
			const errMsg = err instanceof Error ? err.message : String(err);
			this.compileErrors = [{ kind: 'compile', message: errMsg }];
			await this.api.writePreviewStatus(this.workspacePath, {
				url: this.url,
				compiledAt: Date.now(),
				sourceStamp: Date.now(),
				ok: false,
				errors: this.compileErrors
			});
		} finally {
			closeSpan();
			this.isCompiling = false;
			this.isInitialLoading = false;
		}
	}

	reportRuntimeError(error: LabPreviewError): void {
		// Evita duplicati identici
		if (this.runtimeErrors.some((e) => e.message === error.message)) return;
		this.runtimeErrors = [...this.runtimeErrors, error];

		void this.api
			.writePreviewStatus(this.workspacePath, {
				url: this.url,
				compiledAt: this.lastCompiledAt,
				sourceStamp: this.lastSourceStamp,
				ok: false,
				errors: this.allErrors
			})
			.catch(() => {});
	}

	clearRuntimeErrors(): void {
		this.runtimeErrors = [];
	}

	async handleAgentTurnEnd(): Promise<void> {
		try {
			// Ricava la prima riga del messaggio utente per la descrizione del commit
			const lastUserEntry = [...this.session.entries].reverse().find((e) => e.kind === 'user');
			let commitMsg: string = m.l10n_lab_remote_commit_default_message();
			if (lastUserEntry) {
				const text = lastUserEntry.content ?? '';
				const firstLine = text.trim().split('\n')[0]?.trim();
				if (firstLine) {
					commitMsg = firstLine.slice(0, 72);
				}
			}

			const rev = await this.api.commit(this.workspacePath, commitMsg);
			await this.syncMeta(rev);
			await this.loadRevisions();
		} catch (err) {
			console.error('Errore durante il salvataggio a fine turno del prototipo:', err);
		}
	}

	/** Storico delle revisioni: all'avvio della corsia e a fine turno. */
	async loadRevisions(): Promise<void> {
		try {
			this.revisions = await this.api.log(this.workspacePath, 100);
		} catch {
			this.revisions = [];
		}
	}

	/**
	 * Riporta il riepilogo di `.lab/meta.json` sull'indice del prototipo.
	 * Non sincronizza piu' il titolo: la titolazione e' gestita da smol / rinomina manuale.
	 */
	private async syncMeta(rev: LabRevision | null): Promise<void> {
		const [meta, index] = await Promise.all([
			this.api.readMeta(this.workspacePath),
			this.api.listIndex(this.projectPath)
		]);
		const entry = index.find((e) => e.id === this.prototypeId);
		const patch: LabIndexPatch = {};
		if (rev) patch.lastRevision = rev;
		if (meta?.summary && meta.summary !== entry?.summary) patch.summary = meta.summary;
		if (Object.keys(patch).length === 0) return;

		await this.api.updateIndex(this.projectPath, this.prototypeId, patch);
	}

	async viewRevision(sha: string): Promise<void> {
		this.isCompiling = true;
		try {
			await ensureSharedVendorPublished();
			const files = await this.api.filesAt(this.workspacePath, sha);
			const result = await compileLabPrototypeInWorker(files, { urgent: () => this.visible });
			if (!result.ok) {
				this.compileErrors = result.errors;
				return;
			}
			this.compileErrors = [];
			this.runtimeErrors = [];
			const bundleFile = hashedBundleName(result.compiledJs);
			const html = buildLabPreviewHtml({
				importMap: result.importMap,
				compiledCss: result.compiledCss,
				bundleFile
			});
			const key = `${this.prototypeId}@${sha}`;
			// La revisione aperta prima esce dal server: senza, ogni revisione
			// guardata restava in memoria fino all'uscita (S8-17).
			await this.dropHistoricalPublish();
			const published = await this.api.publish(key, [
				{ path: 'index.html', content: html, contentType: 'text/html' },
				{ path: bundleFile, content: result.compiledJs, contentType: 'application/javascript' }
			]);
			this.historicalKey = key;
			this.url = published.url;
			this.publishSeq += 1;
			this.activeRevisionSha = sha;
			this.isViewingHistorical = true;
		} finally {
			this.isCompiling = false;
		}
	}

	/**
	 * Il server di anteprima tiene in memoria ogni chiave pubblicata: le
	 * revisioni storiche restavano li' fino all'uscita (S8-17). Si toglie la
	 * precedente quando se ne apre un'altra, e tutte all'uscita dalla storia.
	 */
	private async dropHistoricalPublish(): Promise<void> {
		const key = this.historicalKey;
		if (!key) return;
		this.historicalKey = null;
		await this.api.unpublish(key).catch(() => undefined);
	}

	async restoreRevision(sha: string): Promise<void> {
		this.isCompiling = true;
		try {
			await this.api.restore(this.workspacePath, sha);
			this.isViewingHistorical = false;
			this.activeRevisionSha = null;
			await this.dropHistoricalPublish();
			await this.recompileAndPublish();
		} finally {
			this.isCompiling = false;
		}
	}

	async returnToCurrent(): Promise<void> {
		this.isViewingHistorical = false;
		this.activeRevisionSha = null;
		await this.dropHistoricalPublish();
		await this.recompileAndPublish();
	}
}

const runtimes = new Map<string, LabLaneRuntime>();

export function getOrCreateLabRuntime(config: LabLaneRuntimeConfig): LabLaneRuntime {
	const key = `${config.projectId}:${config.laneId}`;
	let runtime = runtimes.get(key);
	// Il runtime vive con la corsia (PF-Q4), non con il montaggio di LabPreview:
	// smontare e rimontare l'anteprima non riavvia watcher, snapshot e
	// compilazione. Se pero' la corsia mostra un altro prototipo o un altro
	// workspace, il runtime vecchio va chiuso: resta valido solo per il suo.
	const api = config.api ?? localLabApi;
	if (runtime && !shouldReuseLabRuntime(
		{ prototypeId: runtime.prototypeId, workspacePath: runtime.workspacePath, machine: runtime.api.machine },
		{ prototypeId: config.prototypeId, workspacePath: config.workspacePath, machine: api.machine }
	)) {
		runtimes.delete(key);
		void runtime.stop();
		runtime = undefined;
	}
	if (!runtime) {
		runtime = new LabLaneRuntime(config);
		runtimes.set(key, runtime);
	} else if (runtime.session !== config.session) {
		// Il commit di fine turno legge i messaggi della sessione di adesso.
		runtime.session = config.session;
	}
	return runtime;
}

/**
 * Chiude il runtime di una corsia. Lo chiama `laneLifecycle` quando la corsia
 * si chiude davvero: smontare la sola anteprima non lo chiude piu' (PF-Q4).
 * La promessa si risolve a watcher fermo: chi cancella il workspace la attende.
 */
export async function disposeLabRuntime(projectId: string, laneId: string): Promise<void> {
	const key = `${projectId}:${laneId}`;
	const runtime = runtimes.get(key);
	if (runtime) {
		runtimes.delete(key);
		await runtime.stop();
	}
}

/** Chiude tutti i runtime di un progetto: il progetto (o la bozza) e' stato chiuso. */
export async function disposeLabRuntimesForProject(projectId: string): Promise<void> {
	const prefix = `${projectId}:`;
	const closing = [...runtimes.entries()].filter(([key]) => key.startsWith(prefix));
	for (const [key] of closing) runtimes.delete(key);
	await Promise.all(closing.map(([, runtime]) => runtime.stop()));
}

/**
 * Anteprima di una corsia Lab senza crearne il runtime: `null` se in questa
 * sessione di Studio l'anteprima non e' mai stata montata. Serve ai tool
 * `corsia_risultato`/`corsia_consegna`, che leggono e non devono avviare nulla.
 */
export function peekLabRuntime(projectId: string, laneId: string): { url: string | null; errors: number } | null {
	const runtime = runtimes.get(`${projectId}:${laneId}`);
	if (!runtime) return null;
	return { url: runtime.url, errors: runtime.allErrors.length };
}
