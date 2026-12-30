import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	createTaskCommands,
	type TaskCommandDeps
} from '../src/lib/remote/taskCommands.ts';
import { findCommandTask, handleRemoteCommand, type CommandContext, type RemoteCommandExecutor } from '../src/lib/remote/commands.ts';
import type { RemoteCommandEvent } from '../src/lib/remote/bridge.ts';
import { taskStore, type StudioTask, type TaskSchedule } from '../src/lib/stores/tasks.svelte.ts';


describe('remote task commands (R5)', () => {
	const dummyDevice = { id: 'dev-1', name: 'iPhone' };

	function createMockTask(overrides?: Partial<StudioTask>): StudioTask {
		return {
			id: 'task-1',
			projectPath: '/test/proj',
			prompt: 'Initial prompt',
			images: [],
			position: 0,
			createdAt: 1000,
			updatedAt: 1000,
			status: 'queued',
			options: { role: 'default' },
			...overrides
		};
	}

	function createMockDeps(overrides?: Partial<TaskCommandDeps>) {
		const tasks = new Map<string, StudioTask>();
		const defaultTask = createMockTask();
		tasks.set(defaultTask.id, defaultTask);

		let deletedId: string | null = null;
		let movedTo: { id: string; toIndex: number } | null = null;
		let requestedTitleId: string | null = null;
		const deliveredInputs: Array<Parameters<TaskCommandDeps['deliverQueuedTask']>[0]> = [];
		const deliveryCreates = new Set<string>();
		const fixedNow = 1_700_000_000_000;

		const deps: TaskCommandDeps = {
			findProject: (id) =>
				id === 'p1' ? { id: 'p1', canonicalProjectPath: '/test/proj' } : undefined,
			loadProject: async () => true,
			createTask: (projectPath) => {
				const newTask: StudioTask = {
					id: `task-${tasks.size + 1}`,
					projectPath,
					prompt: '',
					images: [],
					position: tasks.size,
					createdAt: fixedNow,
					updatedAt: fixedNow,
					status: 'queued',
					options: { role: 'default' }
				};
				tasks.set(newTask.id, newTask);
				return newTask;
			},
			taskById: (id) => tasks.get(id),
			tasksFor: (projectPath) =>
				Array.from(tasks.values()).filter((t) => t.projectPath === projectPath),
			updatePrompt: (id, prompt) => {
				const t = tasks.get(id);
				if (t) {
					t.prompt = prompt;
					t.updatedAt = fixedNow;
				}
			},
			deleteTask: (id) => {
				deletedId = id;
				tasks.delete(id);
			},
			setSchedule: (id, schedule) => {
				const t = tasks.get(id);
				if (t) {
					if (schedule) t.schedule = { ...schedule };
					else delete t.schedule;
				}
			},
			moveTaskToIndex: (id, toIndex) => {
				movedTo = { id, toIndex };
			},
			buildResetSchedule: (task) => {
				if (task.options?.role === 'no-provider') return null;
				return {
					kind: 'reset',
					provider: 'anthropic',
					origin: 'user',
					setAt: fixedNow
				};
			},
			requestTaskTitle: (id) => {
				requestedTitleId = id;
			},
			deliverQueuedTask: async (input) => {
				deliveredInputs.push(input);
				if (deliveryCreates.has(input.deliveryId)) {
					return { taskId: `delivered-${input.deliveryId}`, created: false };
				}
				deliveryCreates.add(input.deliveryId);
				const task = createMockTask({
					id: `delivered-${input.deliveryId}`,
					projectPath: input.projectPath,
					prompt: input.prompt,
					schedule: input.schedule
				});
				tasks.set(task.id, task);
				return { taskId: task.id, created: true };
			},
			now: () => fixedNow,
			...overrides
		};

		return {
			deps,
			commands: createTaskCommands(deps),
			tasks,
			getDeletedId: () => deletedId,
			getMovedTo: () => movedTo,
			getRequestedTitleId: () => requestedTitleId,
			getDeliveredInputs: () => deliveredInputs,
			fixedNow
		};
	}

	describe('stesso id nella coda locale e nello specchio di un altro computer', () => {
		const local = '/users/me/app';
		const mirror = 'c:/users/me/app';
		const project = { id: 'p1', canonicalProjectPath: '/Users/me/App' };

		/** Lo specchio viene prima: la ricerca per solo id trova quello. */
		async function withCopies(run: () => Promise<void>) {
			const saved = taskStore.tasks;
			taskStore.tasks = [mirror, local].flatMap((projectPath) => [
				createMockTask({ id: 'shared', projectPath, position: 0 }),
				createMockTask({ id: 'other', projectPath, position: 1 })
			]);
			try {
				await run();
			} finally {
				taskStore.tasks = saved;
			}
		}
		const copy = (path: string, id = 'shared') => taskStore.taskInProject(path, id);

		async function runTask(taskId: string, target: { id: string; canonicalProjectPath: string }) {
			const started: string[] = [];
			const results: Array<{ ok: boolean; error?: string }> = [];
			await handleRemoteCommand(
				{ commandId: 'c1', device: dummyDevice, command: { kind: 'run_task', projectId: target.id, taskId } } as RemoteCommandEvent,
				{
					isEnabled: () => true,
					findProject: () => target,
					findTask: findCommandTask,
					executor: {
						runTask: async (_projectId: string, id: string) => {
							started.push(id);
							return { kind: 'started' };
						}
					} as unknown as RemoteCommandExecutor,
					reportResult: async (_id, ok, error) => {
						results.push({ ok, error });
					}
				} as CommandContext
			);
			return { started, results };
		}

		it('run_task avvia la copia del progetto indicato', () => withCopies(async () => {
			const { started, results } = await runTask('shared', project);
			assert.deepEqual(started, ['shared']);
			assert.equal(results[0]?.ok, true);
		}));

		it('run_task rifiuta ancora un task di un altro progetto', () => withCopies(async () => {
			const { started, results } = await runTask('shared', { id: 'p2', canonicalProjectPath: '/users/me/altro' });
			assert.deepEqual(started, []);
			assert.equal(results[0]?.ok, false);
		}));

		it('modifica, sposta ed elimina senza toccare lo specchio', () => withCopies(async () => {
			const commands = createTaskCommands({ findProject: () => project, requestTaskTitle: () => undefined });
			await commands.updateRemoteTask('p1', 'shared', { prompt: 'nuovo testo' });
			assert.equal(copy(local)?.prompt, 'nuovo testo');
			assert.equal(copy(mirror)?.prompt, 'Initial prompt');
			assert.equal((await commands.getRemoteTask('p1', 'shared')).prompt, 'nuovo testo');

			await commands.moveRemoteTask('p1', 'shared', 1);
			assert.equal(copy(local)?.position, 1);
			assert.equal(copy(mirror)?.position, 0);

			await commands.deleteRemoteTask('p1', 'shared');
			assert.equal(copy(local), undefined);
			assert.ok(copy(mirror));
		}));
	});

	describe('createRemoteTask', () => {
		it('rejects empty or whitespace-only prompt', async () => {
			const { commands } = createMockDeps();
			await assert.rejects(
				() => commands.createRemoteTask('p1', '   ', null),
				/Empty prompt/
			);
		});

		it('rejects prompt exceeding 20000 characters', async () => {
			const { commands } = createMockDeps();
			const longPrompt = 'a'.repeat(20_001);
			await assert.rejects(
				() => commands.createRemoteTask('p1', longPrompt, null),
				/Prompt too long/
			);
		});

		it('rejects non-string prompt', async () => {
			const { commands } = createMockDeps();
			await assert.rejects(
				() => commands.createRemoteTask('p1', null as unknown as string, null),
				/Invalid prompt/
			);
		});

		it('rejects when project is not found', async () => {
			const { commands } = createMockDeps();
			await assert.rejects(
				() => commands.createRemoteTask('unknown-project', 'Valid prompt', null),
				/unknown-project/
			);
		});

		it('creates task and updates prompt and requests title', async () => {
			const { commands, tasks, getRequestedTitleId } = createMockDeps();
			const result = await commands.createRemoteTask('p1', 'Implement feature X', null);

			assert.ok(result.taskId);
			const created = tasks.get(result.taskId);
			assert.ok(created);
			assert.equal(created.prompt, 'Implement feature X');
			assert.equal(created.status, 'queued');
			assert.equal(getRequestedTitleId(), result.taskId);
		});

		it('creates task with valid at schedule', async () => {
			const { commands, tasks, fixedNow } = createMockDeps();
			const futureTime = fixedNow + 3600_000;
			const result = await commands.createRemoteTask(
				'p1',
				'Scheduled task',
				{ kind: 'at', notBefore: futureTime }
			);

			const created = tasks.get(result.taskId);
			assert.ok(created);
			assert.equal(created?.schedule?.kind, 'at');
			assert.equal(created?.schedule?.notBefore, futureTime);
		});

		it('rejects at schedule in the past', async () => {
			const { commands, fixedNow } = createMockDeps();
			const pastTime = fixedNow - 120_000;
			await assert.rejects(
				() =>
					commands.createRemoteTask(
						'p1',
						'Past task',
						{ kind: 'at', notBefore: pastTime }
					),
				/in the past/
			);
		});

		it('rejects at schedule too far in the future', async () => {
			const { commands, fixedNow } = createMockDeps();
			const absurdFuture = fixedNow + 400 * 24 * 3600 * 1000;
			await assert.rejects(
				() =>
					commands.createRemoteTask(
						'p1',
						'Future task',
						{ kind: 'at', notBefore: absurdFuture }
					),
				/too far in the future/
			);
		});

		it('consegna attestata: un orario gia passato entra come programmazione da salvare (S11-Q1)', async () => {
			const { commands, getDeliveredInputs, fixedNow } = createMockDeps();
			const pastTime = fixedNow - 3 * 3600_000;
			const result = await commands.createRemoteTask(
				'p1',
				'Lavoro di ieri',
				{ kind: 'at', notBefore: pastTime },
				undefined,
				undefined,
				{ commandId: 'delivery-1', queuedAt: pastTime }
			);

			assert.equal(result.created, true);
			const inputs = getDeliveredInputs();
			assert.equal(inputs.length, 1);
			assert.equal(inputs[0]!.deliveryId, 'delivery-1');
			assert.equal(inputs[0]!.schedule?.kind, 'at');
			assert.equal(inputs[0]!.schedule?.notBefore, pastTime);
		});

		it('consegna attestata con orario futuro mantiene la programmazione', async () => {
			const { commands, getDeliveredInputs, fixedNow } = createMockDeps();
			const futureTime = fixedNow + 2 * 3600_000;
			await commands.createRemoteTask(
				'p1',
				'Lavoro di domani',
				{ kind: 'at', notBefore: futureTime },
				undefined,
				undefined,
				{ commandId: 'delivery-future', queuedAt: fixedNow - 60_000 }
			);

			const inputs = getDeliveredInputs();
			assert.equal(inputs[0]!.schedule?.kind, 'at');
			assert.equal(inputs[0]!.schedule?.notBefore, futureTime);
			assert.notEqual(inputs[0]!.schedule?.missed, true);
		});

		it('la risposta al relay arriva solo dopo la scrittura durevole', async () => {
			const saved = Promise.withResolvers<{ taskId: string; created: boolean }>();
			const { commands } = createMockDeps({ deliverQueuedTask: () => saved.promise });
			let resolved = false;
			const pending = commands
				.createRemoteTask('p1', 'Attesa del salvataggio', null, undefined, undefined, {
					commandId: 'delivery-slow',
					queuedAt: 0
				})
				.then((value) => {
					resolved = true;
					return value;
				});

			// Gira le microattese interne (lettura progetto, immagini) senza
			// dipendere da un'attesa reale: la promessa dello store resta aperta.
			for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
			assert.equal(resolved, false, 'nessuna conferma prima che lo store abbia scritto');

			saved.resolve({ taskId: 't-saved', created: true });
			assert.deepEqual(await pending, { taskId: 't-saved', created: true });
		});

		it('un secondo tentativo con la stessa identita non crea un doppione', async () => {
			const { commands, getDeliveredInputs } = createMockDeps();
			const first = await commands.createRemoteTask('p1', 'Una volta sola', null, undefined, undefined, {
				commandId: 'delivery-2',
				queuedAt: 0
			});
			const second = await commands.createRemoteTask('p1', 'Una volta sola', null, undefined, undefined, {
				commandId: 'delivery-2',
				queuedAt: 0
			});

			assert.equal(first.created, true);
			assert.equal(second.created, false);
			assert.equal(first.taskId, second.taskId);
			assert.deepEqual(
				getDeliveredInputs().map((input) => input.deliveryId),
				['delivery-2', 'delivery-2']
			);
		});

		it('la consegna attestata non ammette una data assurda', async () => {
			const { commands, getDeliveredInputs, fixedNow } = createMockDeps();
			await assert.rejects(
				() =>
					commands.createRemoteTask(
						'p1',
						'Data assurda',
						{ kind: 'at', notBefore: fixedNow + 400 * 24 * 3600 * 1000 },
						undefined,
						undefined,
						{ commandId: 'delivery-3', queuedAt: 0 }
					),
				/too far in the future/
			);
			assert.equal(getDeliveredInputs().length, 0);
		});

		it('creates task with reset schedule', async () => {
			const { commands, tasks } = createMockDeps();
			const result = await commands.createRemoteTask(
				'p1',
				'Reset task',
				{ kind: 'reset' }
			);

			const created = tasks.get(result.taskId);
			assert.ok(created);
			assert.equal(created?.schedule?.kind, 'reset');
			assert.equal(created?.schedule?.provider, 'anthropic');
		});

		it('rolls back task creation if reset provider resolution fails', async () => {
			const { commands, tasks } = createMockDeps({
				createTask: (projectPath) => {
					const newTask = createMockTask({
						id: 'task-no-provider',
						projectPath,
						options: { role: 'no-provider' }
					});
					tasks.set(newTask.id, newTask);
					return newTask;
				}
			});

			await assert.rejects(
				() =>
					commands.createRemoteTask(
						'p1',
						'Reset task without provider',
						{ kind: 'reset' }
					),
				/No quota provider configured/
			);

			assert.equal(tasks.has('task-no-provider'), false);
		});
	});

	describe('updateRemoteTask', () => {
		it('rejects unknown task with not_found', async () => {
			const { commands } = createMockDeps();
			await assert.rejects(
				() => commands.updateRemoteTask('p1', 'nonexistent', { prompt: 'new text' }),
				/nonexistent/
			);
		});

		it('rejects empty prompt on update', async () => {
			const { commands } = createMockDeps();
			await assert.rejects(
				() => commands.updateRemoteTask('p1', 'task-1', { prompt: '   ' }),
				/Empty prompt/
			);
		});

		it('updates prompt and requests title when prompt changed', async () => {
			const { commands, tasks, getRequestedTitleId } = createMockDeps();
			await commands.updateRemoteTask('p1', 'task-1', { prompt: 'Updated text' });

			const task = tasks.get('task-1');
			assert.equal(task?.prompt, 'Updated text');
			assert.equal(getRequestedTitleId(), 'task-1');
		});

		it('does not re-request title when prompt is unchanged', async () => {
			const { commands, getRequestedTitleId } = createMockDeps();
			await commands.updateRemoteTask('p1', 'task-1', { prompt: 'Initial prompt' });

			assert.equal(getRequestedTitleId(), null);
		});

		it('removes schedule when schedule is null', async () => {
			const { commands, tasks } = createMockDeps();
			const task = tasks.get('task-1')!;
			task.schedule = { kind: 'reset', provider: 'test', origin: 'user', setAt: 1000 };

			await commands.updateRemoteTask('p1', 'task-1', { schedule: null });

			assert.equal(tasks.get('task-1')?.schedule, undefined);
		});

		it('updates schedule to at time', async () => {
			const { commands, tasks, fixedNow } = createMockDeps();
			const future = fixedNow + 1800_000;
			await commands.updateRemoteTask(
				'p1',
				'task-1',
				{ schedule: { kind: 'at', notBefore: future } }
			);

			const task = tasks.get('task-1');
			assert.equal(task?.schedule?.kind, 'at');
			assert.equal(task?.schedule?.notBefore, future);
		});
	});

	describe('deleteRemoteTask', () => {
		it('rejects unknown task with not_found', async () => {
			const { commands } = createMockDeps();
			await assert.rejects(
				() => commands.deleteRemoteTask('p1', 'nonexistent'),
				/nonexistent/
			);
		});

		it('deletes existing task', async () => {
			const { commands, tasks, getDeletedId } = createMockDeps();
			await commands.deleteRemoteTask('p1', 'task-1');

			assert.equal(getDeletedId(), 'task-1');
			assert.equal(tasks.has('task-1'), false);
		});
	});

	describe('moveRemoteTask', () => {
		it('rejects invalid toIndex (NaN, float, string)', async () => {
			const { commands } = createMockDeps();
			await assert.rejects(
				() => commands.moveRemoteTask('p1', 'task-1', 1.5),
				/Invalid destination index/
			);
			await assert.rejects(
				() => commands.moveRemoteTask('p1', 'task-1', NaN),
				/Invalid destination index/
			);
		});

		it('rejects unknown task with not_found', async () => {
			const { commands } = createMockDeps();
			await assert.rejects(
				() => commands.moveRemoteTask('p1', 'nonexistent', 0),
				/nonexistent/
			);
		});

		it('calls moveTaskToIndex with target index', async () => {
			const { commands, getMovedTo } = createMockDeps();
			await commands.moveRemoteTask('p1', 'task-1', 2);

			const moved = getMovedTo();
			assert.deepEqual(moved, { id: 'task-1', toIndex: 2 });
		});
	});

	describe('handleRemoteCommand integration for tasks', () => {
		it('handles create_task through handleRemoteCommand', async () => {
			let createdPrompt = '';
			const executor: Partial<RemoteCommandExecutor> = {
				runTask: async () => {},
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {},
				createTask: async (_pId, prompt) => {
					createdPrompt = prompt;
					return { taskId: 't-new' };
				}
			};

			const results: Array<{ commandId: string; ok: boolean; data?: unknown }> = [];
			const ctx: CommandContext = {
				isEnabled: () => true,
				findProject: () => ({ id: 'p1', name: 'Proj 1', canonicalProjectPath: '/dev/p1' }),
				findTask: () => undefined,
				executor: executor as RemoteCommandExecutor,
				reportResult: async (commandId, ok, _err, data) => {
					results.push({ commandId, ok, data });
				}
			};

			const event: RemoteCommandEvent = {
				commandId: 'cmd-create',
				device: dummyDevice,
				command: {
					kind: 'create_task',
					projectId: 'p1',
					prompt: 'New task prompt',
					schedule: null
				}
			};

			await handleRemoteCommand(event, ctx);
			assert.equal(results.length, 1);
			assert.equal(results[0].ok, true);
			assert.equal(createdPrompt, 'New task prompt');
			assert.deepEqual(results[0].data, { taskId: 't-new' });
		});

		it('passa delivery a create_task e riporta il tentativo riusato', async () => {
			let seenDelivery: unknown = null;
			const executor: Partial<RemoteCommandExecutor> = {
				runTask: async () => {},
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {},
				createTask: async (_pId, _prompt, _schedule, _options, _images, delivery) => {
					seenDelivery = delivery;
					return { taskId: 't-delivered', created: false };
				}
			};

			const results: Array<{ commandId: string; ok: boolean; data?: unknown }> = [];
			const ctx: CommandContext = {
				isEnabled: () => true,
				findProject: () => ({ id: 'p1', name: 'Proj 1', canonicalProjectPath: '/dev/p1' }),
				findTask: () => undefined,
				executor: executor as RemoteCommandExecutor,
				reportResult: async (commandId, ok, _err, data) => {
					results.push({ commandId, ok, data });
				}
			};

			await handleRemoteCommand(
				{
					commandId: 'cmd-delivery',
					device: dummyDevice,
					command: { kind: 'create_task', projectId: 'p1', prompt: 'Ritorno', schedule: null },
					delivery: { commandId: 'cmd-delivery', queuedAt: 1000 }
				},
				ctx
			);

			assert.deepEqual(seenDelivery, { commandId: 'cmd-delivery', queuedAt: 1000 });
			assert.equal(results[0]!.ok, true);
			assert.deepEqual(results[0]!.data, {
				taskId: 't-delivered',
				delivery: { commandId: 'cmd-delivery', duplicate: true }
			});
		});

		it('handles move_task through handleRemoteCommand with queued validation', async () => {
			let movedTask: { id: string; toIndex: number } | null = null;
			const executor: Partial<RemoteCommandExecutor> = {
				runTask: async () => {},
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {},
				moveTask: async (_pId, taskId, toIndex) => {
					movedTask = { id: taskId, toIndex };
				}
			};

			const results: Array<{ commandId: string; ok: boolean }> = [];
			const ctx: CommandContext = {
				isEnabled: () => true,
				findProject: () => ({ id: 'p1', name: 'Proj 1', canonicalProjectPath: '/dev/p1' }),
				findTask: (id) => ({ id, projectPath: '/dev/p1', status: 'queued' }),
				executor: executor as RemoteCommandExecutor,
				reportResult: async (commandId, ok) => {
					results.push({ commandId, ok });
				}
			};

			const event: RemoteCommandEvent = {
				commandId: 'cmd-move',
				device: dummyDevice,
				command: {
					kind: 'move_task',
					projectId: 'p1',
					taskId: 't1',
					toIndex: 2
				}
			};

			await handleRemoteCommand(event, ctx);
			assert.equal(results.length, 1);
			assert.equal(results[0].ok, true);
			assert.deepEqual(movedTask, { id: 't1', toIndex: 2 });
		});

		it('rejects move_task when task is not queued', async () => {
			const executor: Partial<RemoteCommandExecutor> = {
				runTask: async () => {},
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {}
			};

			const results: Array<{ commandId: string; ok: boolean; error?: { code: string } }> = [];
			const ctx: CommandContext = {
				isEnabled: () => true,
				findProject: () => ({ id: 'p1', name: 'Proj 1', canonicalProjectPath: '/dev/p1' }),
				findTask: (id) => ({ id, projectPath: '/dev/p1', status: 'in_progress' }),
				executor: executor as RemoteCommandExecutor,
				reportResult: async (commandId, ok, error) => {
					results.push({ commandId, ok, error });
				}
			};

			const event: RemoteCommandEvent = {
				commandId: 'cmd-move-not-queued',
				device: dummyDevice,
				command: {
					kind: 'move_task',
					projectId: 'p1',
					taskId: 't1',
					toIndex: 1
				}
			};

			await handleRemoteCommand(event, ctx);
			assert.equal(results.length, 1);
			assert.equal(results[0].ok, false);
			assert.equal(results[0].error?.code, 'rejected');
		});
	});
});
