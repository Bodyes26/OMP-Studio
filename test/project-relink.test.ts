/**
 * R-MI-100 (S75): ricollegamento reversibile di un progetto spostato.
 *
 * Verifica le regole pure del confronto (stesso origin non basta), la ricerca
 * limitata, il fermo dei task recuperati, i collegamenti separati di tessera,
 * storico e coda, e l'annullamento che non cancella il lavoro successivo.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	activeHistoryPaths,
	activeQueueAliases,
	buildRelinkSearchRequest,
	compareRelinkCandidate,
	hasRelinkScope,
	isAbsoluteProjectPath,
	movePathSettingEntry,
	planRelinkFreeze,
	relinkRecoversQueue,
	renameExcludedPath,
	type RelinkCandidate,
	type RelinkRecord
} from '../src/lib/stores/projectRelink.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';
import { projectRelink } from '../src/lib/stores/projectRelink.svelte.ts';
import { taskStore } from '../src/lib/stores/tasks.svelte.ts';
import {
	parsePersistedState,
	parseProjectTasksFile,
	type StudioTask
} from '../src/lib/stores/taskSerialization.ts';
import { MAIN_LANE_ID, canonicalProjectPath, createMainLane, projectId } from '../src/lib/types/lanes.ts';

function localProject(path: string): Project {
	const canonical = canonicalProjectPath(path);
	const id = projectId(`relink-${path}`);
	return {
		id,
		name: path.split('/').pop() ?? path,
		label: null,
		canonicalProjectPath: canonical,
		hue: 0,
		colorMode: 'auto',
		lane: createMainLane(id, canonical, 'gui'),
		layout: { left: 260, center: 0.5, leftSection: 'files', editorOpen: true },
		lastOpened: 0,
		autoDispatch: false,
		taskDefaults: null,
		worktreeResumeChat: true,
		external: false
	};
}

function candidate(over: Partial<RelinkCandidate> = {}): RelinkCandidate {
	return {
		path: '/volumi/nuovo/progetto',
		name: 'progetto',
		repoSlug: 'bodyes26/omp-studio',
		rootCommit: 'aaaa1111',
		branch: 'main',
		headCommit: 'bbbb2222',
		...over
	};
}

describe('Confronto del ricollegamento (R-MI-100)', () => {
	const target = {
		repoSlug: 'Bodyes26/OMP-Studio',
		rootCommit: 'AAAA1111',
		branch: 'main',
		headCommit: 'BBBB2222'
	};

	it('identita, repository, ramo e commit uguali: corrispondenza esatta', () => {
		const result = compareRelinkCandidate(target, candidate());
		assert.equal(result.verdict, 'exact');
		assert.equal(result.selectable, true);
		assert.deepEqual(result.issues, []);
	});

	it('lo stesso origin con un primo commit diverso e un altro clone e non si propone', () => {
		const result = compareRelinkCandidate(target, candidate({ rootCommit: 'cccc3333' }));
		assert.equal(result.verdict, 'other-clone');
		assert.equal(result.selectable, false);
		assert.ok(result.issues.includes('root-different'));
	});

	it('lo stesso origin da solo non identifica il clone', () => {
		const result = compareRelinkCandidate(
			{ repoSlug: 'bodyes26/omp-studio' },
			candidate({ rootCommit: 'aaaa1111', branch: 'main', headCommit: 'bbbb2222' })
		);
		assert.equal(result.verdict, 'origin-only');
		assert.equal(result.selectable, false, 'senza primo commit confrontabile non si propone');
	});

	it('senza primo commit salvato, origin+ramo+commit uguali si propongono con avviso', () => {
		const result = compareRelinkCandidate(
			{ repoSlug: 'bodyes26/omp-studio', branch: 'main', headCommit: 'bbbb2222' },
			candidate()
		);
		assert.equal(result.verdict, 'moved');
		assert.equal(result.selectable, true);
		assert.ok(result.issues.includes('root-unknown'));
	});

	it('stesso repository ma ramo o commit diversi: copia spostata con differenze', () => {
		const branch = compareRelinkCandidate(target, candidate({ branch: 'feat' }));
		assert.equal(branch.verdict, 'moved');
		assert.equal(branch.selectable, true);
		assert.ok(branch.issues.includes('branch-different'));
		const commit = compareRelinkCandidate(target, candidate({ headCommit: 'dddd4444' }));
		assert.equal(commit.verdict, 'moved');
		assert.ok(commit.issues.includes('commit-different'));
	});

	it('repository diverso e candidato senza git non sono abbinabili', () => {
		assert.equal(compareRelinkCandidate(target, candidate({ repoSlug: 'altro/repo' })).verdict, 'other-repository');
		assert.equal(
			compareRelinkCandidate(target, candidate({ repoSlug: null, rootCommit: null, headCommit: null })).verdict,
			'no-identity'
		);
	});

	it('senza origin vale il primo commit, ma ramo e commit vanno comunque confrontati', () => {
		const result = compareRelinkCandidate(
			{ rootCommit: 'aaaa1111', branch: 'main', headCommit: 'bbbb2222' },
			candidate({ repoSlug: null, rootCommit: 'aaaa1111', branch: 'main', headCommit: 'bbbb2222' })
		);
		assert.equal(result.verdict, 'exact');
		assert.deepEqual(result.issues, []);
	});
});

describe('Ricerca limitata e selezione separata (R-MI-100)', () => {
	it('la richiesta contiene solo cartelle note e radici indicate, senza duplicati', () => {
		const request = buildRelinkSearchRequest({
			knownFolders: ['/dev/uno', '/dev/uno/', '  ', null as unknown as string],
			roots: ['/Volumi/Disco', 'c:\\Lavoro\\', 'C:/lavoro']
		});
		assert.deepEqual(request.knownFolders, ['/dev/uno']);
		assert.deepEqual(request.roots, ['/Volumi/Disco', 'c:\\Lavoro\\']);
	});

	it('riconosce solo percorsi assoluti locali', () => {
		assert.equal(isAbsoluteProjectPath('/Users/x/progetto'), true);
		assert.equal(isAbsoluteProjectPath('C:\\Users\\x\\progetto'), true);
		assert.equal(isAbsoluteProjectPath('relativo/progetto'), false);
		assert.equal(isAbsoluteProjectPath(''), false);
	});

	it('selezione separata di tessera, storico e coda', () => {
		assert.equal(hasRelinkScope({ tile: false, history: false, queue: false }), false);
		assert.equal(hasRelinkScope({ tile: false, history: true, queue: false }), true);
		assert.equal(relinkRecoversQueue({ tile: false, history: true, queue: false }), false);
		assert.equal(relinkRecoversQueue({ tile: true, history: false, queue: false }), true);
		assert.equal(relinkRecoversQueue({ tile: false, history: false, queue: true }), true);
	});

	it('collegamenti allo storico e alla coda solo se attivi e con lo stesso nuovo percorso', () => {
		const records: RelinkRecord[] = [
			{
				id: '1',
				at: 1,
				projectId: 'p',
				oldPath: '/vecchio/uno',
				newPath: '/nuovo/uno',
				scopes: { tile: true, history: true, queue: true },
				active: true
			},
			{
				id: '2',
				at: 2,
				projectId: 'p',
				oldPath: '/vecchio/due',
				newPath: '/nuovo/uno',
				scopes: { tile: false, history: true, queue: false },
				active: false
			}
		];
		assert.deepEqual(activeHistoryPaths('/nuovo/uno', records), ['/nuovo/uno', '/vecchio/uno']);
		assert.deepEqual(activeQueueAliases('/nuovo/uno', records), ['/vecchio/uno']);
		assert.deepEqual(activeHistoryPaths('/altro', records), ['/altro']);
	});

	it('dopo A -> B -> C storico e coda seguono tutta la catena senza cicli', () => {
		const base = { projectId: 'p', at: 1, scopes: { tile: true, history: true, queue: true }, active: true };
		const records: RelinkRecord[] = [
			{ ...base, id: '1', oldPath: '/virtuale/a', newPath: '/virtuale/b' },
			{ ...base, id: '2', oldPath: '/virtuale/b', newPath: '/virtuale/c' }
		];
		assert.deepEqual(activeHistoryPaths('/virtuale/c', records), [
			'/virtuale/c',
			'/virtuale/b',
			'/virtuale/a'
		]);
		assert.deepEqual(activeQueueAliases('/virtuale/c', records), ['/virtuale/b', '/virtuale/a']);

		const cycle: RelinkRecord[] = [
			{ ...base, id: '3', oldPath: '/virtuale/c', newPath: '/virtuale/a' }
		];
		assert.deepEqual(activeHistoryPaths('/virtuale/c', [...records, ...cycle]), [
			'/virtuale/c',
			'/virtuale/b',
			'/virtuale/a'
		]);
	});

	it('sposta esclusione dai modelli gratuiti e preferenze Actions senza doppioni', () => {
		const excluded = renameExcludedPath(['/vecchio/progetto', '/altro'], '/vecchio/progetto', '/nuovo/progetto');
		assert.equal(excluded.changed, true);
		assert.deepEqual(excluded.excluded, ['/nuovo/progetto', '/altro']);
		const duplicate = renameExcludedPath(
			['/vecchio/progetto', '/nuovo/progetto'],
			'/vecchio/progetto',
			'/nuovo/progetto'
		);
		assert.deepEqual(duplicate.excluded, ['/nuovo/progetto']);

		const prefs = { enabled: true, companion: false, remote: true };
		const moved = movePathSettingEntry({ '/vecchio/progetto': prefs }, '/vecchio/progetto', '/nuovo/progetto');
		assert.equal(moved.changed, true);
		assert.deepEqual(moved.entries, { '/nuovo/progetto': prefs });
		const back = movePathSettingEntry(moved.entries, '/nuovo/progetto', '/vecchio/progetto');
		assert.deepEqual(back.entries, { '/vecchio/progetto': prefs });
	});
});

describe('Task recuperati fermi (R-MI-100)', () => {
	it('ferma i task in coda, compresi i programmati, e lascia stare gli altri', () => {
		const plan = planRelinkFreeze([
			{ id: 'a', queued: true, scheduled: false, alreadyManual: false },
			{ id: 'b', queued: true, scheduled: true, alreadyManual: false },
			{ id: 'c', queued: true, scheduled: false, alreadyManual: true },
			{ id: 'd', queued: false, scheduled: false, alreadyManual: false },
			{ id: 'e', queued: true, scheduled: true, alreadyManual: true }
		]);
		assert.deepEqual(plan.freezeIds, ['a', 'b', 'e']);
		assert.deepEqual(plan.scheduledIds, ['b', 'e']);
	});

	it('il fermo in memoria non scrive nel repository e l annullamento toglie solo i flag aggiunti', () => {
		const path = '/virtuale/fermo/progetto';
		const tasks = [
			{ id: 'a', projectPath: path, prompt: 'A', position: 0, createdAt: 1, updatedAt: 1, status: 'queued' as const },
			{
				id: 'b',
				projectPath: path,
				prompt: 'B',
				position: 1,
				createdAt: 2,
				updatedAt: 2,
				status: 'queued' as const,
				schedule: { kind: 'at' as const, origin: 'user' as const, setAt: 2, notBefore: 999 }
			},
			{
				id: 'c',
				projectPath: path,
				prompt: 'C',
				position: 2,
				createdAt: 3,
				updatedAt: 3,
				status: 'queued' as const,
				manualStartOnly: true as const
			}
		];
		taskStore.tasks = tasks as typeof taskStore.tasks;
		const frozen = taskStore.freezeRecoveredTasks(path);
		assert.deepEqual(frozen.sort(), ['a', 'b']);
		assert.equal(taskStore.tasks[0].manualStartOnly, true);
		assert.equal(taskStore.tasks[1].manualStartOnly, undefined, 'il programmato resta sul banner, non manuale');
		assert.equal(taskStore.tasks[1].schedule?.missed, true, 'un programmato fermo non parte da solo');
		assert.equal(taskStore.tasks[2].manualStartOnly, true, 'gia manuale resta com era');

		const internals = taskStore as unknown as {
			fileContent(key: string, tasks: readonly StudioTask[]): string;
		};
		const storedWhileFrozen = parseProjectTasksFile(internals.fileContent(path, taskStore.tasks), path);
		assert.equal(storedWhileFrozen[0]?.manualStartOnly, undefined, 'il fermo non va nel file');
		assert.equal(storedWhileFrozen[1]?.schedule?.missed, undefined, 'il fermo non va nel file');

		taskStore.clearRelinkFreeze(path);
		assert.equal(taskStore.tasks[0].manualStartOnly, undefined);
		assert.equal(taskStore.tasks[1].manualStartOnly, undefined);
		assert.equal(taskStore.tasks[1].schedule?.missed, undefined);
		assert.equal(taskStore.tasks[2].manualStartOnly, true);
		taskStore.tasks = [];
	});

	it('riprogrammare un task fermato toglie il fermo anche alla rilettura', () => {
		const path = '/virtuale/riprogrammato/progetto';
		const future = 9_999_999_999_999;
		const task: StudioTask = {
			id: 'b',
			projectPath: path,
			prompt: 'B',
			position: 0,
			createdAt: 2,
			updatedAt: 2,
			status: 'queued',
			schedule: { kind: 'at', origin: 'user', setAt: 2, notBefore: future }
		};
		taskStore.tasks = [task];
		taskStore.freezeRecoveredTasks(path);
		assert.equal(taskStore.tasks[0].schedule?.missed, true);

		taskStore.setSchedule('b', { kind: 'at', origin: 'user', setAt: 10, notBefore: future }, path);
		assert.equal(taskStore.tasks[0].schedule?.missed, undefined, 'il nuovo orario non parte fermo');

		const internals = taskStore as unknown as {
			relinkFrozen: Record<string, { taskId: string }[]>;
			applyRelinkFreezeTo(key: string, tasks: readonly StudioTask[]): void;
		};
		assert.equal(internals.relinkFrozen[path], undefined, 'il record del fermo e stato tolto');
		// Simula la rilettura del file: senza record il fermo non torna.
		internals.applyRelinkFreezeTo(path, taskStore.tasks);
		assert.equal(taskStore.tasks[0].schedule?.missed, undefined);
		taskStore.tasks = [];
	});

	it('la catena dei percorsi resta anche nelle origini della coda', () => {
		const pathA = '/virtuale/catena/a';
		const pathB = '/virtuale/catena/b';
		const pathC = '/virtuale/catena/c';
		taskStore.origins = [
			{
				projectPath: pathA,
				sessionId: 'sess-a',
				taskId: 'task-a',
				title: 'A',
				launchedAt: 1
			}
		];
		taskStore.relinkQueueAlias(pathB, pathA);
		taskStore.relinkQueueAlias(pathC, pathB);
		assert.equal(taskStore.originsFor(pathC).some((origin) => origin.sessionId === 'sess-a'), true);
		assert.equal(taskStore.historyView(pathB), 'works');
		taskStore.removeQueueAlias(pathC, pathB);
		taskStore.removeQueueAlias(pathB, pathA);
		taskStore.origins = [];
	});
});

describe('Ricollegamento della tessera e collegamenti reversibili (R-MI-100)', () => {
	it('stessa tessera, nessun duplicato, metadati spostati e ripristinati', () => {
		const oldPath = '/virtuale/vecchio/progetto';
		const newPath = '/virtuale/nuovo/progetto';
		const project = localProject(oldPath);
		projectStore.projects = [project];
		projectStore.missingPaths = { [oldPath.toLowerCase()]: true };
		assert.equal(projectStore.missingProjects.length, 1);
		const previous = projectStore.relinkProjectPath(project.id, newPath);
		assert.equal(previous, oldPath);
		assert.equal(projectStore.projects.length, 1, 'nessuna tessera in piu');
		assert.equal(projectStore.projects[0].id, project.id);
		assert.equal(projectStore.projects[0].canonicalProjectPath, newPath);
		assert.equal(projectStore.projects[0].lane.workspacePath, newPath);
		assert.equal(projectStore.missingProjects.length, 0);
		assert.equal(projectStore.getProjectMetadata(newPath)?.id, project.id);
		assert.equal(projectStore.getProjectMetadata(oldPath), undefined);

		assert.equal(projectStore.relinkProjectPath(project.id, oldPath), newPath);
		assert.equal(projectStore.projects[0].canonicalProjectPath, oldPath);
		assert.equal(projectStore.projects.length, 1);
		assert.equal(projectStore.getProjectMetadata(oldPath)?.id, project.id);
		projectStore.projects = [];
		projectStore.missingPaths = {};
	});

	it('rifiuta un percorso gia aperto come altra tessera e le copie remote', () => {
		const a = localProject('/virtuale/a');
		const b = localProject('/virtuale/b');
		const remote: Project = {
			...localProject('/virtuale/remoto'),
			machineId: 'mac-1',
			id: projectId('remoto-1')
		};
		projectStore.projects = [a, b, remote];
		assert.throws(() => projectStore.relinkProjectPath(a.id, b.canonicalProjectPath!), /relink-path-in-use/);
		assert.throws(() => projectStore.relinkProjectPath(remote.id, '/virtuale/x'), /relink-remote-project/);
		assert.equal(projectStore.projects[1].canonicalProjectPath, '/virtuale/b', 'la tessera occupata non cambia');
		projectStore.projects = [];
	});

	it('applica e annulla i tre collegamenti senza cancellare il lavoro successivo', async () => {
		const oldPath = '/virtuale/vecchio/progetto-undo';
		const newPath = '/virtuale/nuovo/progetto-undo';
		const project = localProject(oldPath);
		projectStore.projects = [project];
		projectStore.missingPaths = { [oldPath.toLowerCase()]: true };
		taskStore.origins = [
			{
				projectPath: oldPath.toLowerCase(),
				sessionId: 'sess-old',
				taskId: 'task-old',
				title: 'Vecchio lavoro',
				launchedAt: 10
			}
		];
		taskStore.views = { [oldPath.toLowerCase()]: 'sessions' };
		taskStore.tasks = [
			{ id: 'old', projectPath: newPath.toLowerCase(), prompt: 'Recuperato', position: 0, createdAt: 1, updatedAt: 1, status: 'queued' }
		] as typeof taskStore.tasks;

		const record = await projectRelink.applyRelink({
			projectId: project.id,
			candidatePath: newPath,
			scopes: { tile: true, history: true, queue: true },
			confirmed: true
		});
		assert.equal(projectStore.projects[0].canonicalProjectPath, newPath);
		assert.deepEqual(projectRelink.historyPathsFor(newPath), [newPath, oldPath]);
		assert.equal(taskStore.originsFor(newPath).some((origin) => origin.sessionId === 'sess-old'), true);
		assert.equal(taskStore.originForTask(newPath, 'task-old')?.title, 'Vecchio lavoro');
		assert.equal(taskStore.historyView(newPath), 'sessions');
		assert.equal(taskStore.tasks[0].manualStartOnly, true, 'il task recuperato e fermo');
		assert.deepEqual(record.frozenTaskIds, ['old']);

		// Lavoro fatto dopo il ricollegamento: non deve sparire con l'annullamento.
		taskStore.tasks = [
			...taskStore.tasks,
			{ id: 'nuovo', projectPath: newPath.toLowerCase(), prompt: 'Dopo', position: 1, createdAt: 50, updatedAt: 50, status: 'queued' }
		] as typeof taskStore.tasks;
		taskStore.origins = [
			...taskStore.origins,
			{ projectPath: newPath.toLowerCase(), sessionId: 'sess-new', taskId: 'task-new', title: 'Nuovo lavoro', launchedAt: 50 }
		];

		const undone = await projectRelink.undoRelink(record.id);
		assert.equal(undone.tileRestored, true);
		assert.equal(projectStore.projects[0].canonicalProjectPath, oldPath);
		assert.equal(projectStore.projects.length, 1);
		assert.deepEqual(projectRelink.historyPathsFor(newPath), [newPath], 'lo storico non e piu collegato');
		assert.equal(taskStore.originsFor(newPath).some((origin) => origin.sessionId === 'sess-old'), false);
		assert.equal(taskStore.historyView(newPath), 'works');
		assert.equal(taskStore.originsFor(newPath).some((origin) => origin.sessionId === 'sess-new'), true, 'il lavoro successivo resta');
		assert.equal(taskStore.tasks.some((task) => task.id === 'nuovo'), true, 'il task successivo resta');
		assert.equal(taskStore.tasks.find((task) => task.id === 'old')?.manualStartOnly, undefined);
		projectStore.projects = [];
		projectStore.missingPaths = {};
		taskStore.tasks = [];
		taskStore.origins = [];
		taskStore.views = {};
	});

	it('selezioni separate: lo storico si collega senza spostare la tessera', async () => {
		const oldPath = '/virtuale/vecchio/solo-storico';
		const newPath = '/virtuale/nuovo/solo-storico';
		const project = localProject(oldPath);
		projectStore.projects = [project];
		const record = await projectRelink.applyRelink({
			projectId: project.id,
			candidatePath: newPath,
			scopes: { tile: false, history: true, queue: false },
			confirmed: true
		});
		assert.equal(projectStore.projects[0].canonicalProjectPath, oldPath, 'la tessera non si sposta');
		assert.deepEqual(projectRelink.historyPathsFor(newPath), [newPath, oldPath]);
		const undone = await projectRelink.undoRelink(record.id);
		assert.equal(undone.tileRestored, false);
		assert.deepEqual(projectRelink.historyPathsFor(newPath), [newPath]);
		projectStore.projects = [];
		projectStore.missingPaths = {};
	});

	it('rifiuta la conferma mancante, i collegamenti vuoti e una cartella gia aperta', async () => {
		const project = localProject('/virtuale/senza-conferma');
		const occupied = localProject('/virtuale/occupato');
		projectStore.projects = [project, occupied];
		await assert.rejects(
			() => projectRelink.applyRelink({
				projectId: project.id,
				candidatePath: '/virtuale/altro',
				scopes: { tile: true, history: false, queue: false },
				confirmed: false as unknown as true
			}),
			/relink-confirm-required/
		);
		await assert.rejects(
			() => projectRelink.applyRelink({
				projectId: project.id,
				candidatePath: '/virtuale/altro',
				scopes: { tile: false, history: false, queue: false },
				confirmed: true
			}),
			/relink-no-scopes/
		);
		await assert.rejects(
			() => projectRelink.applyRelink({
				projectId: project.id,
				candidatePath: '/virtuale/occupato',
				scopes: { tile: false, history: true, queue: true },
				confirmed: true
			}),
			/relink-path-in-use/
		);
		projectStore.projects = [];
	});
});

describe('Persistenza dei collegamenti di coda (R-MI-100)', () => {
	it('queueAliases e relinkFrozen sopravvivono al giro di parse', () => {
		const parsed = parsePersistedState({
			tasks: [],
			origins: [],
			views: {},
			queueAliases: { '/nuovo': ['/vecchio', ''] },
			relinkFrozen: { '/nuovo': [{ taskId: 'a', addedManual: true }, { invalid: true }] }
		});
		assert.ok(parsed);
		assert.deepEqual(parsed.queueAliases, { '/nuovo': ['/vecchio'] });
		assert.deepEqual(parsed.relinkFrozen, { '/nuovo': [{ taskId: 'a', addedManual: true, markedMissed: undefined }] });
	});
});
