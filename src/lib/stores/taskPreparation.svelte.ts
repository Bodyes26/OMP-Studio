import { SvelteMap } from 'svelte/reactivity';
import { load, type Store } from '@tauri-apps/plugin-store';
import { assistantSettings } from './composerAssistant.svelte.ts';
import { type TaskDirective, createDirectiveSnapshot } from './taskDirectives.ts';
import type { StudioTask } from './taskSerialization.ts';
import { preparationKey, preparationPolicy, preparationRevision, type TaskProposal } from '../agent/taskPreparation.ts';
import { collectPreparationContext, sourcesChanged, type PreparationSource } from '../agent/taskPreparationContext.ts';
import { prepareTaskPrompt } from '../agent/prepareTaskPrompt.ts';

export interface PreparationProject {
	projectId: string;
	projectPath: string;
	machineId: string;
	targetModel: string;
}

interface RecordBase extends PreparationProject {
	revision: string;
	policy: string;
	updated: number;
}

type Result = RecordBase & (
	| { status: 'ready'; proposal: TaskProposal }
	| { status: 'failed'; error: string }
	| { status: 'pending' | 'stale' | 'accepted' }
);

interface Job {
	entry: RecordBase;
	controller: AbortController;
	taskId: string;
}

// Le proposte non fanno parte di tasks.json: una copia senza il consenso al modello
// non deve ricevere la cronologia ne' ripetere una preparazione fatta altrove.
class TaskPreparation {
	private entries = new SvelteMap<string, Result>();
	private jobs = new SvelteMap<string, Job>();
	private cache = new Map<string, { prompt: string; entry: RecordBase; sources: PreparationSource[] }>();
	private disk?: Store;
	private loading?: Promise<void>;

	init(): Promise<void> {
		return this.loading ??= this.restore();
	}

	private async restore() {
		try {
			this.disk = await load('task-preparation.json', { autoSave: 300 });
			const saved = await this.disk.get<[string, Result][]>('v1');
			for (const [key, entry] of saved ?? []) {
				if (!this.entries.has(key) && (entry.status === 'accepted' || entry.status === 'ready') &&
					entry.updated > Date.now() - 90 * 86400000) this.entries.set(key, entry);
			}
		} catch (error) {
			console.warn('Caricamento delle proposte locali non riuscito', error);
		}
	}

	private persist() {
		if (!this.disk) return;
		const saved = [...this.entries].filter(([, r]) => r.status === 'ready' || r.status === 'accepted')
			.sort((a, b) => b[1].updated - a[1].updated).slice(0, 100);
		void this.disk.set('v1', saved).catch(error => console.warn('Salvataggio delle proposte locali non riuscito', error));
	}

	state(task: StudioTask): Result | undefined {
		const entry = this.entries.get(preparationKey(task));
		if (!entry || task.status !== 'queued') return;
		const settings = assistantSettings.forProject(entry.projectId);
		if (settings.preparation.mode === 'off') return;
		if (entry.revision !== preparationRevision(task) || (entry.status !== 'accepted' && entry.policy !== preparationPolicy(settings))) {
			return { ...entry, status: 'stale' };
		}
		return entry;
	}

	async review(task: StudioTask, project: PreparationProject): Promise<TaskProposal | undefined> {
		await this.init();
		const entry = this.state(task);
		if (entry?.status !== 'ready' || entry.projectId !== project.projectId || entry.machineId !== project.machineId) return;
		const key = preparationKey(task);
		const stale = entry.targetModel !== project.targetModel || await sourcesChanged(project.projectPath, project.machineId,
			entry.proposal.sources).catch(() => true);
		if (this.state(task) !== entry) return;
		if (stale) {
			this.cache.delete(key);
			this.entries.set(key, { ...entry, status: 'stale' });
			this.persist();
			return;
		}
		return entry.proposal;
	}

	cancel(task: StudioTask) {
		const key = preparationKey(task);
		this.jobs.get(key)?.controller.abort();
		this.jobs.delete(key);
		if (this.entries.get(key)?.status === 'pending') this.entries.delete(key);
	}

	forget(task: StudioTask) {
		this.cancel(task);
		const key = preparationKey(task);
		this.cache.delete(key);
		if (this.entries.delete(key)) this.persist();
	}

	accept(task: StudioTask, project: PreparationProject) {
		this.cancel(task);
		this.entries.set(preparationKey(task), { ...project, revision: preparationRevision(task), updated: Date.now(),
			policy: preparationPolicy(assistantSettings.forProject(project.projectId)), status: 'accepted' });
		this.persist();
	}

	/** Osserva solo lavori in volo, non il testo di tutta la coda a ogni battuta. */
	reconcile(find: (path: string, id: string) => StudioTask | undefined) {
		for (const [key, job] of this.jobs) {
			const task = find(job.entry.projectPath, job.taskId);
			if (task && this.state(task) === job.entry) continue;
			job.controller.abort();
			this.jobs.delete(key);
			this.entries.delete(key);
		}
	}

	async prepare(task: StudioTask, project: PreparationProject, catalog: TaskDirective[], skills: string[], manual: boolean) {
		await Promise.all([assistantSettings.init(), this.init()]);
		const settings = assistantSettings.forProject(project.projectId);
		const c = settings.preparation;
		if (task.status !== 'queued' || task.resume || !task.prompt.trim() || c.mode === 'off' || (!manual && c.mode !== 'auto')) return;
		const current = this.state(task);
		if (!c.model && !settings.rewriter) return;
		if (!manual && current?.projectId === project.projectId && current.machineId === project.machineId &&
			current.targetModel === project.targetModel && (current.status === 'accepted' || current.status === 'ready' || current.status === 'pending')) return;
		const key = preparationKey(task);
		this.cancel(task);
		const entry = { ...project, revision: preparationRevision(task), policy: preparationPolicy(settings), updated: Date.now(), status: 'pending' as const };
		const controller = new AbortController();
		const signal = controller.signal;
		this.jobs.set(key, { entry, controller, taskId: task.id });
		this.entries.set(key, entry);
		const prompt = task.prompt;
		let timeout: number | undefined;
		try {
			if (!manual) {
				const { promise, resolve } = Promise.withResolvers<void>();
				const timer = setTimeout(resolve, 1200);
				signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
				await promise;
			}
			if (signal.aborted || this.state(task) !== entry) return;
			timeout = window.setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), c.timeoutSeconds * 1000);
			const cached = this.cache.get(key);
			const reuse = cached?.prompt === prompt && cached.entry.policy === entry.policy &&
				cached.entry.projectId === project.projectId && cached.entry.machineId === project.machineId &&
				!await sourcesChanged(project.projectPath, project.machineId, cached.sources);
			const sources = c.level === 'A' ? [] : reuse ? cached.sources : await collectPreparationContext({
				projectPath: project.projectPath, machineId: project.machineId, prompt, level: c.level,
				files: c.files, history: c.history, maxContextChars: c.maxContextChars, signal
			});
			signal.throwIfAborted();
			if (this.state(task) !== entry) return;
			if (sources.length) {
				this.cache.set(key, { prompt, entry, sources });
				if (this.cache.size > 12) this.cache.delete(this.cache.keys().next().value!);
			}
			const choices = catalog.filter(d => !d.hidden && !task.options?.directives?.some(active => active.id === d.id));
			const result = await prepareTaskPrompt({ prompt, merged: !!task.mergedFrom, sources, targetModel: project.targetModel, level: c.level,
				model: c.model || settings.rewriter, fallback: c.model ? '' : settings.rewriterFallback,
				directives: choices.map(({ id, name }) => ({ id, name })), skills, machineId: project.machineId, signal });
			signal.throwIfAborted();
			if (this.state(task) !== entry) return;
			const proposal: TaskProposal = { ...result, level: c.level, targetModel: project.targetModel,
				directives: choices.filter(d => result.directives.includes(d.id)).map(createDirectiveSnapshot),
				// Gli estratti sono effimeri: sul disco bastano le coordinate per rivalidare le fonti.
				sources: sources.map(source => ({ ...source, excerpt: '' })) };
			this.entries.set(key, { ...entry, status: 'ready', proposal });
			this.persist();
		} catch (error) {
			if (this.entries.get(key) === entry) this.entries.set(key, { ...entry, status: 'failed', error: String(signal.reason ?? error) });
		} finally {
			clearTimeout(timeout);
			if (this.jobs.get(key)?.controller === controller) this.jobs.delete(key);
			if (this.entries.get(key) === entry) this.entries.delete(key);
		}
	}
}

export const taskPreparation = new TaskPreparation();
