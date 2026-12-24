/**
 * Ricollegamento reversibile di un progetto spostato (R-MI-100).
 *
 * Tiene i collegamenti scelti dall'utente — tessera, storico, coda locale — e
 * l'elenco dei task recuperati fermi. Non scrive nel repository, non riscrive
 * le sessioni di omp e non chiama mai un'altra macchina: macchina assente
 * resta assente. L'annullamento toglie i soli collegamenti e riporta la
 * tessera al percorso precedente, lasciando intatto il lavoro fatto dopo.
 */

import { load, type Store } from '@tauri-apps/plugin-store';
import { emit, invoke, isTauri } from '#lib/backend/ipc.ts';
import {
	activeHistoryPaths,
	hasRelinkScope,
	isAbsoluteProjectPath,
	movePathSettingEntry,
	relinkPathKey,
	relinkRecoversQueue,
	renameExcludedPath,
	type RelinkPathSettings,
	type RelinkRecord,
	type RelinkScopes
} from './projectRelink.ts';
import { normalizeProjectPath, projectStore, pathKey } from './projects.svelte.ts';
import { settingsStore } from './settings.svelte.ts';
import { FREE_MODELS_CHANGED_EVENT, type FreeModelsView } from '#lib/freeModels/types.ts';
import { taskStore } from './tasks.svelte.ts';
import { laneStore } from './lanes.svelte.ts';
import { MAIN_LANE_ID, workspacePath, projectId as asProjectId } from '#lib/types/lanes.ts';

const FILE = 'project-relink.json';
const MAX_STORED = 50;

function validScopes(value: unknown): RelinkScopes {
	const record = (value ?? {}) as Record<string, unknown>;
	return {
		tile: record.tile === true,
		history: record.history === true,
		queue: record.queue === true
	};
}

function parseMigratedSettings(value: unknown): RelinkPathSettings | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const row = value as Record<string, unknown>;
	const migrated: RelinkPathSettings = {};
	if (row.freeModelsExcluded === true) migrated.freeModelsExcluded = true;
	if (row.actionsProject === true) migrated.actionsProject = true;
	return migrated.freeModelsExcluded || migrated.actionsProject ? migrated : undefined;
}

function parseRecords(value: unknown): RelinkRecord[] {
	if (!Array.isArray(value)) return [];
	const out: RelinkRecord[] = [];
	for (const entry of value) {
		if (!entry || typeof entry !== 'object') continue;
		const row = entry as Record<string, unknown>;
		if (typeof row.id !== 'string' || !row.id.trim()) continue;
		if (typeof row.projectId !== 'string' || typeof row.oldPath !== 'string' || typeof row.newPath !== 'string') continue;
		const scopes = validScopes(row.scopes);
		if (!hasRelinkScope(scopes)) continue;
		out.push({
			id: row.id,
			at: typeof row.at === 'number' && Number.isFinite(row.at) ? row.at : 0,
			projectId: row.projectId,
			oldPath: row.oldPath,
			newPath: row.newPath,
			scopes,
			active: row.active !== false,
			frozenTaskIds: Array.isArray(row.frozenTaskIds)
				? row.frozenTaskIds.filter((id): id is string => typeof id === 'string')
				: undefined,
			freezePath: typeof row.freezePath === 'string' ? row.freezePath : null,
			migratedSettings: parseMigratedSettings(row.migratedSettings)
		});
	}
	return out;
}

export interface RelinkApplyInput {
	projectId: string;
	candidatePath: string;
	scopes: RelinkScopes;
	/** Sempre esplicito: la conferma dell'utente e' obbligatoria, anche per un solo candidato. */
	confirmed: true;
}

export interface RelinkUndoResult {
	record: RelinkRecord;
	tileRestored: boolean;
}

class ProjectRelinkStore {
	records = $state<RelinkRecord[]>([]);
	private store: Store | null = null;
	private ready: Promise<void> | null = null;

	init(): Promise<void> {
		if (!isTauri()) return Promise.resolve();
		return this.ready ??= (async () => {
			try {
				this.store = await load(FILE, { autoSave: false });
				const saved = await this.store.get<unknown>('records');
				this.records = parseRecords(saved);
			} catch (error) {
				console.warn('Ricollegamenti non letti:', error);
			}
		})();
	}

	private async save(): Promise<void> {
		if (!this.store) return;
		await this.store.set('records', $state.snapshot(this.records).slice(-MAX_STORED));
		await this.store.save();
	}

	get activeRecords(): RelinkRecord[] {
		return this.records.filter((record) => record.active);
	}

	/** Percorsi dello storico collegati a questo progetto, dal piu' recente. */
	historyPathsFor(projectPath: string): string[] {
		return activeHistoryPaths(projectPath, this.records);
	}

	/**
	 * Applica il ricollegamento confermato. La tessera cambia percorso se
	 * scelta; storico e coda locale sono legami separati e reversibili. I task
	 * in coda del nuovo percorso vengono fermati (in memoria, senza scrivere
	 * nel repository) fino alla loro riattivazione esplicita.
	 */
	async applyRelink(input: RelinkApplyInput): Promise<RelinkRecord> {
		if (input.confirmed !== true) throw new Error('relink-confirm-required');
		const scopes = validScopes(input.scopes);
		if (!hasRelinkScope(scopes)) throw new Error('relink-no-scopes');
		const project = projectStore.projects.find((candidate) => candidate.id === input.projectId);
		if (!project) throw new Error('relink-project-missing');
		if (projectStore.isRemote(project)) throw new Error('relink-remote-project');
		if (project.external || project.labDraft || !project.canonicalProjectPath) throw new Error('relink-not-git-project');
		const oldPath = project.canonicalProjectPath;
		const nextRaw = input.candidatePath.trim();
		if (!nextRaw || !isAbsoluteProjectPath(nextRaw)) throw new Error('relink-invalid-path');
		const newPath = normalizeProjectPath(nextRaw);
		if (!newPath || relinkPathKey(newPath) === relinkPathKey(oldPath)) throw new Error('relink-same-path');
		if (isTauri()) {
			const checks = await invoke<{ path: string; exists: boolean; isDir: boolean }[]>('project_paths_check', {
				paths: [newPath]
			});
			if (!checks[0]?.exists || !checks[0].isDir) throw new Error('relink-path-missing');
		}
		// Nessun duplicato di tessera e nessun collegamento che finirebbe su un
		// altro progetto gia' aperto alla stessa cartella.
		const clash = projectStore.projects.find((candidate) =>
			candidate.id !== project.id
			&& !projectStore.isRemote(candidate)
			&& candidate.canonicalProjectPath
			&& relinkPathKey(candidate.canonicalProjectPath) === relinkPathKey(newPath)
		);
		if (clash) throw new Error('relink-path-in-use');

		const record: RelinkRecord = {
			id: crypto.randomUUID(),
			at: Date.now(),
			projectId: project.id,
			oldPath,
			newPath,
			scopes,
			active: true,
			freezePath: null
		};

		// Non rendere la copia visibile all'autoavvio prima del fermo.
		if (relinkRecoversQueue(scopes)) {
			if (isTauri() && !await taskStore.loadProject(newPath)) throw new Error('relink-queue-unavailable');
			record.frozenTaskIds = taskStore.freezeRecoveredTasks(newPath);
			record.freezePath = newPath;
		}
		if (scopes.tile) {
			projectStore.relinkProjectPath(project.id, newPath);
			await this.migratePathSettings(record);
			if (isTauri()) {
				void this.syncMainLanePath(project.id, newPath).catch((error) => {
					console.warn('Percorso della corsia principale non aggiornato:', error);
				});
			}
		}
		if (scopes.queue) taskStore.relinkQueueAlias(newPath, oldPath);

		this.records = [...this.records, record].slice(-MAX_STORED);
		await this.save();
		return record;
	}

	/**
	 * Annulla un ricollegamento: riporta la tessera al percorso precedente se
	 * e' ancora sul percorso ricollegato, toglie i legami di storico e coda e
	 * sblocca i soli fermi aggiunti. Non cancella task, file o sessioni; il
	 * lavoro fatto dopo resta dov'era.
	 */
	async undoRelink(id: string): Promise<RelinkUndoResult> {
		const record = this.records.find((candidate) => candidate.id === id && candidate.active);
		if (!record) throw new Error('relink-not-found');
		let tileRestored = false;
		if (record.scopes.tile) {
			const project = projectStore.projects.find((candidate) => candidate.id === record.projectId);
			if (
				project
				&& !projectStore.isRemote(project)
				&& project.canonicalProjectPath
				&& pathKey(project.canonicalProjectPath) === pathKey(record.newPath)
			) {
				projectStore.relinkProjectPath(project.id, record.oldPath);
				tileRestored = true;
				await this.restorePathSettings(record);
				if (isTauri()) {
					void this.syncMainLanePath(project.id, record.oldPath).catch((error) => {
						console.warn('Percorso della corsia principale non ripristinato:', error);
					});
				}
			}
		}
		if (record.scopes.queue) taskStore.removeQueueAlias(record.newPath, record.oldPath);
		if (record.freezePath) await taskStore.clearRelinkFreeze(record.freezePath);
		this.records = this.records.map((candidate) =>
			candidate.id === id ? { ...candidate, active: false } : candidate
		);
		await this.save();
		await projectStore.checkMissingProjects();
		return { record, tileRestored };
	}

	/**
	 * Migra le impostazioni indicizzate per percorso (esclusione dai modelli
	 * gratuiti, preferenze Actions) dal vecchio al nuovo percorso del progetto
	 * e annota cosa spostare indietro con l'annullamento (GitHubCopies-07).
	 */
	private async migratePathSettings(record: RelinkRecord): Promise<void> {
		const migrated: RelinkPathSettings = {};
		const actions = movePathSettingEntry(
			settingsStore.github.actionsProjects,
			record.oldPath,
			record.newPath
		);
		if (actions.changed) {
			settingsStore.patchGithub({ actionsProjects: actions.entries });
			migrated.actionsProject = true;
		}
		if (await this.moveFreeModelsExclusion(record.oldPath, record.newPath)) {
			migrated.freeModelsExcluded = true;
		}
		if (migrated.actionsProject || migrated.freeModelsExcluded) {
			record.migratedSettings = migrated;
		}
	}

	/** Riporta indietro le impostazioni per percorso migrate dal ricollegamento. */
	private async restorePathSettings(record: RelinkRecord): Promise<void> {
		const migrated = record.migratedSettings;
		if (!migrated) return;
		if (migrated.actionsProject) {
			const actions = movePathSettingEntry(
				settingsStore.github.actionsProjects,
				record.newPath,
				record.oldPath
			);
			if (actions.changed) {
				settingsStore.patchGithub({ actionsProjects: actions.entries });
			}
		}
		if (migrated.freeModelsExcluded) {
			await this.moveFreeModelsExclusion(record.newPath, record.oldPath);
		}
	}

	/** Sposta l'eventuale esclusione dai modelli gratuiti fra due percorsi (FREE-023). */
	private async moveFreeModelsExclusion(fromPath: string, toPath: string): Promise<boolean> {
		if (!isTauri()) return false;
		let view: FreeModelsView;
		try {
			view = await invoke<FreeModelsView>('free_models_state');
		} catch (error) {
			console.warn('Esclusione modelli gratuiti non letta per il ricollegamento:', error);
			return false;
		}
		const renamed = renameExcludedPath(view.settings.excludedProjects, fromPath, toPath);
		if (!renamed.changed) return false;
		const settings = { ...view.settings, excludedProjects: renamed.excluded };
		try {
			const updated = await invoke<FreeModelsView>('free_models_set_settings', { settings });
			// La scheda Gratuiti gia' aperta nello stesso momento riceve la vista nuova.
			void emit(FREE_MODELS_CHANGED_EVENT, { view: updated, added: [], removed: [] }).catch((error) => {
				console.warn('Vista modelli gratuiti non aggiornata dopo il ricollegamento:', error);
			});
			return true;
		} catch (error) {
			console.warn('Esclusione modelli gratuiti non migrata:', error);
			return false;
		}
	}

	private async syncMainLanePath(projectId: string, nextPath: string): Promise<void> {
		await laneStore.init();
		const lanes = laneStore.lanesFor(asProjectId(projectId));
		const main = lanes.find((lane) => lane.laneId === MAIN_LANE_ID);
		if (!main) return;
		await laneStore.updateLane(asProjectId(projectId), MAIN_LANE_ID, {
			workspacePath: workspacePath(nextPath)
		});
	}
}

export const projectRelink = new ProjectRelinkStore();
