/**
 * R-MI-92: scritture del TaskEditor legate alla copia giusta (stesso id task
 * su progetti diversi), rilettura da disco che non perde il lavoro appena
 * scritto e coda remota che non fa sparire un task nuovo ne' risorge quelli
 * cancellati dall'host.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { taskStore } from '../src/lib/stores/tasks.svelte.ts';
import {
	STUDIO_TASK_FIELD_SPEC,
	initializeTaskFields,
	parseProjectTasksFile,
	serializeProjectTasksFile,
	stampTaskFields,
	type StudioTask
} from '../src/lib/stores/taskSerialization.ts';
import { mergeReloadedTasks } from '../src/lib/stores/taskHydration.ts';
import { mergeHostQueue } from '../src/lib/stores/remoteQueue.ts';
import { normalizeProjectPath } from '../src/lib/stores/projects.svelte.ts';

function studioTask(
	id: string,
	projectPath: string,
	at = 100,
	over: Partial<StudioTask> = {}
): StudioTask {
	const task: StudioTask = {
		id,
		projectPath,
		prompt: `testo ${id}`,
		images: [],
		options: { role: 'default', thinkingLevel: 'auto' },
		position: 0,
		createdAt: at,
		updatedAt: at,
		status: 'queued',
		...over
	};
	initializeTaskFields(task, at);
	return task;
}

const $plain = (task: StudioTask | undefined): StudioTask => JSON.parse(JSON.stringify(task));

async function withFakeWindow<T>(run: () => T | Promise<T>, failWrite?: () => boolean): Promise<T> {
	const globals = globalThis as unknown as { window?: unknown };
	const previous = globals.window;
	const files = new Map<string, string>();
	globals.window = {
		setTimeout: globalThis.setTimeout.bind(globalThis),
		clearTimeout: globalThis.clearTimeout.bind(globalThis),
		__TAURI_INTERNALS__: {
			invoke: async (command: string, args: Record<string, unknown>) => {
				if (command === 'project_tasks_read') return files.get(String(args.projectPath)) ?? '';
				if (command === 'project_tasks_write') {
					if (failWrite?.()) throw new Error('Disco pieno');
					files.set(String(args.projectPath), String(args.content));
					return null;
				}
				return null;
			}
		}
	};
	try {
		return await run();
	} finally {
		if (previous === undefined) delete globals.window;
		else globals.window = previous;
	}
}

describe('CMP-082: salvataggio e annullamento', () => {
	it('un errore lascia la stessa voce modificabile per il secondo tentativo', async () => {
		const path = 'c:/progetti/editor-save-failure';
		const savedTasks = taskStore.tasks;
		taskStore.tasks = [];
		let full = true;
		try {
			await withFakeWindow(async () => {
				await taskStore.loadProject(path);
				const task = studioTask('retry', normalizeProjectPath(path).toLowerCase());
				taskStore.enqueuePreparedTask(task);
				assert.equal(await taskStore.saveProjectImmediate(path), false);
				assert.equal(taskStore.taskInProject(path, task.id)?.prompt, task.prompt);
				taskStore.updatePrompt(task.id, 'corretto dopo errore', path);
				full = false;
				assert.equal(await taskStore.saveProjectImmediate(path), true);
				assert.deepEqual(taskStore.tasksFor(path).map(t => t.prompt), ['corretto dopo errore']);
			}, () => full);
		} finally {
			await taskStore.saveProjectImmediate(path);
			taskStore.tasks = savedTasks;
		}
	});

	it('CMP-088: l’unione toglie gli originali invariati, sopravvive alla rilettura e si annulla', async () => {
		const path = normalizeProjectPath('c:/progetti/editor-merge').toLowerCase();
		const savedTasks = taskStore.tasks;
		taskStore.tasks = [];
		try {
			await withFakeWindow(async () => {
				await taskStore.loadProject(path);
				for (const id of ['prima', 'a', 'mezzo', 'b', 'c']) taskStore.enqueuePreparedTask(studioTask(id, path));
				const originals = ['a', 'b', 'c'].map((id) => ({ id, prompt: `testo ${id}`, images: [] }));
				taskStore.updatePrompt('c', 'cambiato altrove', path);
				const mergedFrom = { title: 'a e altre 2', sources: [{ text: 'testo a' }] };
				taskStore.enqueuePreparedTask(studioTask('unito', path, 100, { mergedFrom }));
				const absorbed = taskStore.absorbTasks('unito', originals, path);
				assert.ok(absorbed);
				assert.deepEqual(taskStore.tasksFor(path).map((task) => task.id), ['prima', 'unito', 'mezzo', 'c']);
				assert.ok('a' in taskStore.removedFor(path) && 'b' in taskStore.removedFor(path));
				assert.equal(await taskStore.saveProjectImmediate(path), true);
				assert.deepEqual(
					parseProjectTasksFile(serializeProjectTasksFile(taskStore.tasksFor(path))).find((task) => task.id === 'unito')?.mergedFrom,
					mergedFrom
				);
				const saved = structuredClone($plain(taskStore.taskInProject(path, 'unito')));
				assert.equal(taskStore.undoEditorSave(saved, null, absorbed), true);
				assert.deepEqual(taskStore.tasksFor(path).map((task) => task.id), ['prima', 'a', 'mezzo', 'b', 'c']);
				const restored = taskStore.taskInProject(path, 'a');
				assert.ok((restored?.stateAt ?? 0) > taskStore.removedFor(path)['a']);
				assert.equal(await taskStore.saveProjectImmediate(path), true);
			});
		} finally {
			taskStore.tasks = savedTasks;
		}
	});

	it('non elimina un task avviato o modificato, nemmeno se la modifica non ha aggiornato la data', async () => {
		const path = normalizeProjectPath('c:/progetti/editor-undo-guard').toLowerCase();
		const savedTasks = taskStore.tasks;
		const task = studioTask('guard', path);
		const expected = structuredClone(task);
		taskStore.tasks = [task];
		try {
			task.status = 'dispatching';
			assert.equal(taskStore.undoEditorSave(expected, null), false);
			task.status = 'queued';
			task.prompt = 'aggiornato da un’altra copia';
			assert.equal(taskStore.undoEditorSave(expected, null), false);
			assert.equal(taskStore.taskInProject(path, task.id)?.prompt, task.prompt);
		} finally {
			await taskStore.saveProjectImmediate(path);
			taskStore.tasks = savedTasks;
		}
	});

	it('un titolo generato arrivato tardi non sostituisce quello scritto a mano', async () => {
		const path = normalizeProjectPath('c:/progetti/titolo-a-mano').toLowerCase();
		const savedTasks = taskStore.tasks;
		const task = studioTask('a-mano', path, 100, { title: 'A mano', titleHash: 'manual' });
		taskStore.tasks = [task];
		try {
			taskStore.setTaskTitle(task.id, 'Generato', 'hash', path);
			assert.equal(taskStore.taskInProject(path, task.id)?.title, 'A mano');
		} finally {
			await taskStore.saveProjectImmediate(path);
			taskStore.tasks = savedTasks;
		}
	});

	it('annulla solo il gruppo locale, anche dopo la generazione del titolo; un nuovo task viene tolto', async () => {
		const path = normalizeProjectPath('c:/progetti/editor-undo').toLowerCase();
		const savedTasks = taskStore.tasks;
		const task = studioTask('undo', path, 100, { branch: 'altro-ramo' });
		const expected = structuredClone(task);
		taskStore.tasks = [task];
		try {
			taskStore.setTaskTitle(task.id, 'Generato', 'hash', path);
			assert.equal(taskStore.undoEditorSave(expected, { prompt: 'originale', title: undefined, titleHash: undefined }), true);
			assert.equal(task.prompt, 'originale');
			assert.equal(task.title, undefined);
			assert.equal(task.branch, 'altro-ramo');
			assert.equal(taskStore.undoEditorSave(expected, null), false);
			assert.equal(taskStore.undoEditorSave(structuredClone(task), null), true);
			assert.equal(taskStore.taskInProject(path, task.id), undefined);
		} finally {
			await taskStore.saveProjectImmediate(path);
			taskStore.tasks = savedTasks;
		}
	});
});

describe('R-MI-92: scritture legate a percorso e id', () => {
	it('due copie con lo stesso id non si scambiano testo, opzioni, titolo e programmazione', async () => {
		const pathA = 'C:/progetti/alfa';
		const pathB = 'C:/progetti/beta';
		const keyA = normalizeProjectPath(pathA).toLowerCase();
		const keyB = normalizeProjectPath(pathB).toLowerCase();
		const savedTasks = taskStore.tasks;
		const savedSeq = { ...taskStore.rollbackSeq };
		const taskA = studioTask('uguale', keyA);
		const taskB = studioTask('uguale', keyB);
		taskStore.tasks = [taskA, taskB];
		try {
			assert.equal(taskStore.taskInProject(pathA, 'uguale'), taskA);
			assert.equal(taskStore.taskInProject(pathB, 'uguale'), taskB);

			taskStore.updateTask('uguale', 'solo alfa', undefined, { modelSelector: 'modello-alfa' }, pathA);
			assert.equal(taskStore.tasks[0]!.prompt, 'solo alfa');
			assert.equal(taskStore.tasks[0]!.options?.modelSelector, 'modello-alfa');
			assert.equal(taskStore.tasks[1]!.prompt, 'testo uguale', 'beta resta com era');
			assert.equal(taskStore.tasks[1]!.options?.modelSelector, undefined);

			taskStore.setTaskMachine('uguale', 'mac-alfa', pathA);
			taskStore.setSchedule(
				'uguale',
				{ kind: 'at', origin: 'user', setAt: 200, notBefore: 300 },
				pathB
			);
			taskStore.setTaskTitle('uguale', 'Titolo beta', 'hash-beta', pathB);
			assert.equal(taskStore.tasks[0]!.machineId, 'mac-alfa');
			assert.equal(taskStore.tasks[1]!.machineId, undefined);
			assert.equal(taskStore.tasks[0]!.schedule, undefined);
			assert.equal(taskStore.tasks[1]!.schedule?.notBefore, 300);
			assert.equal(taskStore.tasks[0]!.title, undefined);
			assert.equal(taskStore.tasks[1]!.title, 'Titolo beta');

			taskStore.markDispatching('uguale', pathB);
			assert.equal(taskStore.tasks[0]!.status, 'queued');
			assert.equal(taskStore.tasks[1]!.status, 'dispatching');
			taskStore.rollbackDispatch('uguale', pathB);
			assert.equal(taskStore.tasks[0]!.status, 'queued');
			assert.equal(taskStore.tasks[1]!.status, 'queued');

			taskStore.deleteTask('uguale', pathA);
			assert.equal(taskStore.taskInProject(pathA, 'uguale'), undefined);
			assert.equal(taskStore.taskInProject(pathB, 'uguale'), taskB, 'beta non si cancella');
		} finally {
			await taskStore.saveProjectImmediate(pathA);
			await taskStore.saveProjectImmediate(pathB);
			taskStore.tasks = savedTasks;
			taskStore.rollbackSeq = savedSeq;
		}
	});

	it('completa la spedizione solo della copia indicata, senza cancellare lo specchio', async () => {
		const pathA = 'C:/progetti/completa-alfa';
		const pathB = 'C:/progetti/completa-beta';
		const keyA = normalizeProjectPath(pathA).toLowerCase();
		const keyB = normalizeProjectPath(pathB).toLowerCase();
		const savedTasks = taskStore.tasks;
		const savedOrigins = taskStore.origins;
		const taskA = studioTask('stesso', keyA);
		const taskB = studioTask('stesso', keyB);
		taskStore.tasks = [taskA, taskB];
		try {
			await withFakeWindow(async () => {
				taskStore.completeDispatch('stesso', 'sessione-alfa', undefined, pathA);
				await taskStore.saveProjectImmediate(pathA);
				await taskStore.saveProjectImmediate(pathB);
			});
			assert.equal(taskStore.taskInProject(pathA, 'stesso'), undefined);
			assert.equal(
				taskStore.taskInProject(pathB, 'stesso'),
				taskB,
				'la copia beta con lo stesso id resta in coda'
			);
			assert.equal(
				taskStore.origins.some((origin) => origin.projectPath === keyA && origin.sessionId === 'sessione-alfa'),
				true
			);
			assert.equal(
				taskStore.origins.some((origin) => origin.projectPath === keyB),
				false,
				'nessuno storico sulla copia sbagliata'
			);
		} finally {
			// Toglie la voce di storico aggiunta dal test e ripristina lo stato.
			taskStore.origins = savedOrigins;
			taskStore.tasks = savedTasks;
		}
	});
});

describe('R-MI-92: rilettura da disco e coda remota', () => {
	const key = 'c:\\progetti\\app';

	it('conserva un task nuovo non ancora scritto su disco e i gruppi modificati qui', () => {
		const previous = studioTask('t1', key, 100);
		const memory = studioTask('t1', key, 100);
		memory.prompt = 'corretto qui';
		stampTaskFields(memory, ['content'], 200);
		const disk = studioTask('t1', key, 100);
		disk.options = { ...disk.options, modelSelector: 'scelto-altrove' };
		stampTaskFields(disk, ['options'], 200);
		const unsaved = studioTask('nuovo', key, 150);

		const result = mergeReloadedTasks([memory, unsaved], key, [disk], {
			previousDisk: [previous],
			spec: STUDIO_TASK_FIELD_SPEC
		});
		const merged = result.find((task) => task.id === 't1')!;
		assert.equal(merged.prompt, 'corretto qui', 'il testo scritto qui non si perde');
		assert.equal(merged.options?.modelSelector, 'scelto-altrove', 'le opzioni cambiate altrove arrivano');
		assert.equal(result.some((task) => task.id === 'nuovo'), true, 'il task appena creato resta');
	});

	it('una cancellazione esterna o remota non fa risorgere il task', () => {
		const deleted = studioTask('tolto', key, 100);
		const memoryDeleted = studioTask('tolto', key, 100);
		stampTaskFields(memoryDeleted, ['content'], 200);
		assert.equal(
			mergeReloadedTasks([memoryDeleted], key, [], {
				previousDisk: [deleted],
				spec: STUDIO_TASK_FIELD_SPEC
			}).some((task) => task.id === 'tolto'),
			false,
			'il disco dice cancellato: non torna'
		);
		const stillOnDisk = studioTask('rimosso-altrove', key, 100);
		assert.equal(
			mergeReloadedTasks([stillOnDisk], key, [stillOnDisk], {
				previousDisk: [stillOnDisk],
				removed: { 'rimosso-altrove': 300 },
				spec: STUDIO_TASK_FIELD_SPEC
			}).some((task) => task.id === 'rimosso-altrove'),
			false,
			'una rimozione nota non risorge dal disco'
		);
	});

	it('reloadProject da disco non perde il task nuovo non ancora salvato', async () => {
		const projectPath = 'C:/progetti/ricarica-multi-istanza';
		const projectKey = normalizeProjectPath(projectPath).toLowerCase();
		const savedTasks = taskStore.tasks;
		const first = studioTask('t1', projectKey, 100);
		const external = studioTask('t3', projectKey, 100, { position: 1 });
		const unsaved = studioTask('nuovo', projectKey, 150, { prompt: 'bozza appena creata' });
		const globals = globalThis as unknown as { window?: unknown };
		const previousWindow = globals.window;
		const files = new Map<string, string>([[projectPath, JSON.stringify([first])]]);
		globals.window = {
			setTimeout: globalThis.setTimeout.bind(globalThis),
			clearTimeout: globalThis.clearTimeout.bind(globalThis),
			__TAURI_INTERNALS__: {
				invoke: async (command: string, args: Record<string, unknown>) => {
					if (command === 'project_tasks_read') return files.get(String(args.projectPath)) ?? '';
					if (command === 'project_tasks_write') {
						files.set(String(args.projectPath), String(args.content));
					}
					return null;
				}
			}
		};
		try {
			await taskStore.loadProject(projectPath);
			// Task creato qui mentre il salvataggio differito non e' ancora partito.
			taskStore.tasks = [...taskStore.tasks.filter((task) => task.projectPath !== projectKey), unsaved];
			// Un'altra copia ha aggiunto un task al file.
			files.set(projectPath, JSON.stringify([first, external]));
			await taskStore.reloadProject(projectPath);
			assert.equal(
				taskStore.taskInProject(projectPath, 'nuovo')?.prompt,
				'bozza appena creata',
				'la rilettura non fa chiudere l editor del task nuovo'
			);
			assert.equal(taskStore.taskInProject(projectPath, 't3')?.id, 't3');

			// Cancellazione esterna di t1: il disco resta autoritativo.
			files.set(projectPath, JSON.stringify([external]));
			await taskStore.reloadProject(projectPath);
			assert.equal(taskStore.taskInProject(projectPath, 't1'), undefined);
			assert.equal(taskStore.taskInProject(projectPath, 'nuovo')?.id, 'nuovo');
		} finally {
			taskStore.tasks = savedTasks;
			if (previousWindow === undefined) delete globals.window;
			else globals.window = previousWindow;
		}
	});

	it('un task creato qui non sparisce al primo riepilogo dell host', () => {
		const keyRemote = 'c:/progetti/remoto-nuovo';
		const local = studioTask('appena-scritto', keyRemote, 150);
		const savedTasks = taskStore.tasks;
		taskStore.tasks = [local];
		try {
			taskStore.applyHostQueues('pc-1', [{ key: keyRemote, hostPath: 'C:/projects/remoto', tasks: [] }]);
			assert.equal(taskStore.taskInProject(keyRemote, 'appena-scritto')?.id, 'appena-scritto');
		} finally {
			taskStore.tasks = savedTasks;
		}
	});

	it('mergeHostQueue non fa risorgere un task tolto dall host', () => {
		const hostTask = studioTask('a', 'c:/progetto', 100);
		const edited = studioTask('a', 'c:/progetto', 100);
		edited.prompt = 'modificato qui';
		stampTaskFields(edited, ['content'], 200);
		const out = mergeHostQueue(
			[edited],
			[],
			new Set(['a']),
			{},
			STUDIO_TASK_FIELD_SPEC,
			new Set(['a'])
		);
		assert.equal(out.tasks.length, 0, 'l host l ha tolto: la modifica locale non lo riporta');
		assert.equal(out.edits.size, 0);
		assert.equal(hostTask.id, 'a');

		const fresh = mergeHostQueue(
			[studioTask('b', 'c:/progetto', 150)],
			[],
			new Set(['b']),
			{},
			STUDIO_TASK_FIELD_SPEC,
			new Set()
		);
		assert.deepEqual(fresh.tasks.map((task) => task.id), ['b'], 'un task nuovo resta finche l host non lo riceve');
	});

	it('un task cancellato altrove esce dallo specchio anche con una modifica in attesa', () => {
		const key = 'c:/progetti/remoto-fantasma';
		const entry = { key, hostPath: 'C:/projects/remoto-fantasma' };
		const pending = (id: string) => {
			const task = studioTask(id, key, 100);
			task.prompt = 'modificato qui';
			stampTaskFields(task, ['content'], 200);
			return task;
		};
		const savedTasks = taskStore.tasks;
		try {
			// Tolto sull'host dopo che lo aveva pubblicato.
			taskStore.tasks = [pending('a')];
			taskStore.applyHostQueues('pc-1', [{ ...entry, tasks: [studioTask('a', key, 100)] }]);
			assert.equal(taskStore.taskInProject(key, 'a')?.prompt, 'modificato qui');
			taskStore.applyHostQueues('pc-1', [{ ...entry, tasks: [] }]);
			assert.equal(taskStore.taskInProject(key, 'a'), undefined);

			// Tolto nell'altra copia: uno specchio salvato prima non sa cosa pubblicava l'host.
			taskStore.tasks = [pending('b'), pending('c')];
			taskStore.applyHostQueues('pc-1', [{ ...entry, tasks: [], removed: { b: 300 } }]);
			assert.equal(taskStore.taskInProject(key, 'b'), undefined);
			assert.equal(taskStore.taskInProject(key, 'c')?.id, 'c', 'un task scritto qui e mai consegnato resta');
		} finally {
			taskStore.tasks = savedTasks;
		}
	});

	it('applyHostQueues toglie lo specchio quando l host cancella il task', () => {
		const keyRemote = 'c:/progetti/remoto-cancel';
		const shared = studioTask('a', keyRemote, 100);
		const savedTasks = taskStore.tasks;
		taskStore.tasks = [shared];
		try {
			taskStore.applyHostQueues('pc-1', [{
				key: keyRemote,
				hostPath: 'C:/projects/remoto-cancel',
				tasks: [shared]
			}]);
			assert.equal(taskStore.taskInProject(keyRemote, 'a')?.id, 'a');
			taskStore.applyHostQueues('pc-1', [{
				key: keyRemote,
				hostPath: 'C:/projects/remoto-cancel',
				tasks: []
			}]);
			assert.equal(taskStore.taskInProject(keyRemote, 'a'), undefined);
		} finally {
			taskStore.tasks = savedTasks;
		}
	});
});
