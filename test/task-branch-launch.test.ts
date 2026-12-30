import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	newBranchBase,
	planTaskBranchStart,
	planViewStart,
	type TaskBranchStartInput
} from '../src/lib/lanes/taskBranchPlan.ts';
import {
	isStudioTask,
	sanitizeLoadedTasks,
	serializeProjectTasksFile,
	parseProjectTaskFile,
	initializeTaskFields,
	stampTaskFields,
	STUDIO_TASK_FIELD_SPEC,
	type StudioTask
} from '../src/lib/stores/taskSerialization.ts';
import { mergeReloadedTasks } from '../src/lib/stores/taskHydration.ts';
import { taskStore } from '../src/lib/stores/tasks.svelte.ts';

const BRANCHES = [
	{ name: 'main', kind: 'local' as const },
	{ name: 'develop', kind: 'local' as const },
	{ name: 'feature/esistente', kind: 'local' as const },
	{ name: 'origin/feature/remoto', kind: 'remote' as const }
];

function input(over: Partial<TaskBranchStartInput> = {}): TaskBranchStartInput {
	return {
		branch: 'feature/nuovo',
		lanes: [],
		branches: BRANCHES,
		primaryBranch: 'main',
		defaultBranch: 'main',
		mainIdle: true,
		...over
	};
}

describe('CMP-020/022: piano del ramo richiesto da un task', () => {
	it('un ramo nuovo si crea dalla base anche con la Principale occupata', () => {
		const plan = planTaskBranchStart(input({ mainIdle: false }));
		assert.deepEqual(plan, { kind: 'create', branch: 'feature/nuovo', base: 'main' });
	});

	it('la base segue il default, poi i nomi convenzionali, infine la copia principale', () => {
		assert.equal(
			newBranchBase({ branches: BRANCHES, primaryBranch: 'main', defaultBranch: 'develop' }),
			'develop'
		);
		assert.equal(
			newBranchBase({
				branches: [
					{ name: 'feature/altra', kind: 'local' },
					{ name: 'develop', kind: 'local' }
				],
				primaryBranch: 'feature/altra',
				defaultBranch: null
			}),
			'develop'
		);
		assert.equal(
			newBranchBase({
				branches: [{ name: 'feature/altra', kind: 'local' }],
				primaryBranch: 'feature/altra',
				defaultBranch: null
			}),
			'feature/altra'
		);
	});

	it('un ramo con corsia aperta si riusa senza duplicarlo', () => {
		const plan = planTaskBranchStart(
			input({
				branch: 'feature/esistente',
				lanes: [{ laneId: 'wt-1', branch: 'feature/esistente', kind: 'git', status: 'active' }]
			})
		);
		assert.deepEqual(plan, {
			kind: 'reuse',
			laneId: 'wt-1',
			branch: 'feature/esistente'
		});
	});

	it('un ramo con corsia chiusa chiede la riapertura della stessa corsia', () => {
		const plan = planTaskBranchStart(
			input({
				branch: 'feature/esistente',
				lanes: [{ laneId: 'wt-2', branch: 'feature/esistente', kind: 'git', status: 'closed' }]
			})
		);
		assert.deepEqual(plan, {
			kind: 'reuse',
			laneId: 'wt-2',
			branch: 'feature/esistente',
			reopen: true
		});
	});

	it('un ramo esistente senza corsia si apre in una cartella dedicata', () => {
		assert.deepEqual(planTaskBranchStart(input({ branch: 'feature/esistente' })), {
			kind: 'open',
			branch: 'feature/esistente',
			branchKind: 'local'
		});
	});

	it('un ramo remoto esistente si apre tracciandolo', () => {
		assert.deepEqual(planTaskBranchStart(input({ branch: 'origin/feature/remoto' })), {
			kind: 'open',
			branch: 'origin/feature/remoto',
			branchKind: 'remote'
		});
	});

	it('il ramo gia in checkout nella Principale ci resta solo se la Principale e ferma', () => {
		assert.deepEqual(planTaskBranchStart(input({ branch: 'main', mainIdle: true })), {
			kind: 'main',
			laneId: 'main',
			branch: 'main'
		});
		assert.deepEqual(planTaskBranchStart(input({ branch: 'main', mainIdle: false })), {
			kind: 'error',
			code: 'primary_busy',
			branch: 'main'
		});
	});

	it('un nome non valido si rifiuta senza tentare Git', () => {
		assert.deepEqual(planTaskBranchStart(input({ branch: 'feature/..x' })), {
			kind: 'error',
			code: 'invalid',
			branch: 'feature/..x'
		});
	});
});

describe('RAM-040: «Avvia» parte nel ramo aperto', () => {
	const view = (over: Partial<Parameters<typeof planViewStart>[0]> = {}) =>
		planViewStart({ main: false, busy: false, newLane: false, branches: BRANCHES, primaryBranch: 'main', ...over });

	it('in un ramo libero vince il ramo aperto, qualunque sia quello salvato', () => {
		for (const savedBranch of [undefined, 'main', 'feature/esistente', 'feature/nuovo']) {
			assert.equal(view({ savedBranch }), 'here');
		}
	});

	it('in un ramo al lavoro ne serve uno nuovo, mai main o un altro ramo esistente', () => {
		for (const savedBranch of [undefined, 'main', 'feature/esistente', 'feature/remoto']) {
			assert.equal(view({ busy: true, savedBranch }), 'busy');
		}
		assert.equal(view({ busy: true, savedBranch: 'feature/nuovo' }), 'saved');
	});

	it('da main vale il ramo salvato; «main» salvato segue la coda anche se main lavora', () => {
		assert.equal(view({ main: true, savedBranch: 'feature/nuovo' }), 'saved');
		assert.equal(view({ main: true, savedBranch: 'feature/esistente' }), 'saved');
		assert.equal(view({ main: true, savedBranch: 'main' }), 'queue');
		assert.equal(view({ main: true, busy: true, savedBranch: 'main' }), 'queue');
	});

	it('la corsia nuova chiesta a mano non finisce in un ramo esistente', () => {
		assert.equal(view({ newLane: true, savedBranch: 'main' }), 'queue');
		assert.equal(view({ newLane: true, savedBranch: 'feature/esistente' }), 'queue');
		assert.equal(view({ newLane: true, savedBranch: 'feature/nuovo' }), 'saved');
	});
});

function task(over: Partial<StudioTask> = {}): StudioTask {
	return {
		id: 'task-branch-1',
		projectPath: 'p',
		prompt: 'base',
		position: 0,
		createdAt: 1,
		updatedAt: 1,
		status: 'queued',
		...over
	};
}

describe('CMP-020/022: ramo del task in serializzazione e idratazione', () => {
	it('valida e normalizza il campo branch senza toccare il resto del task', () => {
		assert.equal(isStudioTask(task({ branch: 'feature/x' })), true);

		const malformed = { ...task({ id: 'c' }), branch: 7 } as unknown as StudioTask;
		const loaded = sanitizeLoadedTasks([
			task({ id: 'a', branch: '  feature/x  ' }),
			task({ id: 'b', branch: '   ' }),
			malformed
		]);
		assert.equal(loaded.length, 3, 'un ramo malformato non fa scartare il task');
		assert.equal(loaded[0]?.branch, 'feature/x');
		assert.equal(loaded[1]?.branch, undefined);
		assert.equal('branch' in loaded[1]!, false, 'un ramo vuoto resta assente nel record');
		assert.equal(loaded[2]?.branch, undefined);
		assert.equal('branch' in loaded[2]!, false);
	});

	it('il ramo sopravvive al giro nel file della coda', () => {
		const raw = serializeProjectTasksFile([task({ branch: 'feature/deferred' })]);
		const parsed = parseProjectTaskFile(raw);
		assert.equal(parsed.tasks[0]?.branch, 'feature/deferred');
	});

	it('una modifica al ramo e una al testo si fondono per gruppo senza sovrascriversi', () => {
		const previous = task({ branch: 'feature/vecchia' });
		initializeTaskFields(previous, 100);
		const disk = task({ branch: 'feature/vecchia' });
		initializeTaskFields(disk, 100);
		disk.prompt = 'testo dal disco';
		stampTaskFields(disk, ['content'], 400);
		const memory = task({ branch: 'feature/vecchia' });
		initializeTaskFields(memory, 100);
		memory.branch = 'feature/nuova';
		stampTaskFields(memory, ['branch'], 300);

		const merged = mergeReloadedTasks([memory], 'p', [disk], {
			previousDisk: [previous],
			spec: STUDIO_TASK_FIELD_SPEC
		});
		assert.equal(merged.length, 1);
		assert.equal(merged[0]?.prompt, 'testo dal disco');
		assert.equal(merged[0]?.branch, 'feature/nuova');
	});
});

describe('CMP-017/CMP-020: task preparato non in coda, ramo salvato solo con il task', () => {
	it('prepareTask non inserisce nulla, enqueue usa la posizione corrente e setTaskBranch normalizza', () => {
		const saved = taskStore.tasks;
		const projectPath = '/tmp/omp-branch-prepared';
		try {
			const prepared = taskStore.prepareTask(projectPath);
			prepared.prompt = 'lavora sul ramo nuovo';
			prepared.branch = 'feature/nuovo';
			assert.equal(taskStore.taskById(prepared.id), undefined);
			assert.equal(taskStore.tasksFor(projectPath).length, 0);

			taskStore.enqueuePreparedTask(prepared);
			const queued = taskStore.taskInProject(projectPath, prepared.id);
			assert.equal(queued?.position, 0);
			assert.equal(queued?.branch, 'feature/nuovo');

			const second = taskStore.prepareTask(projectPath);
			second.prompt = 'secondo';
			taskStore.enqueuePreparedTask(second);
			assert.equal(taskStore.taskInProject(projectPath, second.id)?.position, 1);

			taskStore.setTaskBranch(second.id, '  feature/altro  ', projectPath);
			assert.equal(taskStore.taskInProject(projectPath, second.id)?.branch, 'feature/altro');
			taskStore.setTaskBranch(second.id, null, projectPath);
			assert.equal(taskStore.taskInProject(projectPath, second.id)?.branch, undefined);
		} finally {
			taskStore.tasks = saved;
		}
	});
});
