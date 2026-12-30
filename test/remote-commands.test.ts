import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { handleRemoteCommand, createRemotePromptResolver, taskBelongsToProject } from '../src/lib/remote/commands.ts';
import type { CommandContext, RemoteCommandExecutor } from '../src/lib/remote/commands.ts';
import type { RemoteCommandEvent } from '../src/lib/remote/bridge.ts';
import type { CommandError } from '$remote-protocol';
import { promptBus } from '../src/lib/agent/promptBus.ts';
import { RemoteStore } from '../src/lib/remote/remoteStore.svelte.ts';
import { remoteBridge } from '../src/lib/remote/bridge.ts';
describe('remote command handling', () => {
	const dummyDevice = { id: 'dev-1', name: 'iPhone' };

	type ContextOverrides = Omit<Partial<CommandContext>, 'executor'> & {
		executor?: Partial<RemoteCommandExecutor>;
	};

	function createContext({ executor: executorOverrides, ...overrides }: ContextOverrides = {}): {
		ctx: CommandContext;
		results: Array<{ commandId: string; ok: boolean; error?: CommandError; data?: unknown }>;
		notifications: Array<{ deviceName: string; projectName: string; kind: string }>;
	} {
		const results: Array<{ commandId: string; ok: boolean; error?: CommandError; data?: unknown }> = [];
		const notifications: Array<{ deviceName: string; projectName: string; kind: string }> = [];
		const unused = async (): Promise<never> => {
			throw new Error('esecutore non previsto dal test');
		};

		const executor: RemoteCommandExecutor = {
			runTask: async () => {},
			waitQuotaReset: async () => {},
			dismissQuotaBlocked: async () => {},
			createTask: unused,
			updateTask: unused,
			deleteTask: unused,
			moveTask: unused,
			abort: unused,
			sendPrompt: unused,
			chatHistory: unused,
			getArtifact: unused,
			listProjectFolders: unused,
			openProject: unused,
			createProject: unused,
			getTask: unused,
			respondDispatch: unused,
			refreshQuota: unused,
			composerCatalog: unused,
			setLaneRole: unused,
			setLaneModel: unused,
			setLaneThinking: unused,
			stageAttachment: unused,
			refreshContext: unused,
			compactContext: unused,
			listSessions: unused,
			sessionHistory: unused,
			resumeSession: unused,
			design: unused,
			markSessionSeen: unused,
			...executorOverrides
		};

		const ctx: CommandContext = {
			isEnabled: () => true,
			findProject: (id) => (id === 'p1' ? { id: 'p1', name: 'Project 1', canonicalProjectPath: '/dev/p1' } : undefined),
			findTask: (id) => (id === 't1' ? { id: 't1', projectPath: '/dev/p1', status: 'queued' } : undefined),
			executor,
			resolvePrompt: async () => true,
			reportResult: async (commandId, ok, error, data) => {
				results.push({ commandId, ok, error, data });
			},
			notify: (dev, proj, kind) => {
				notifications.push({ deviceName: dev.name, projectName: proj.name, kind });
			},
			...overrides
		};

		return { ctx, results, notifications };
	}

	it('R-REM-39: la lettura del permesso non rivela i telefoni altrui né produce una cattura', async t => {
		t.mock.method(remoteBridge, 'listPhones', async () => [
			{ id: 'other', captureAllowed: true },
			{ id: dummyDevice.id, captureAllowed: false }
		]);
		const { ctx, results } = createContext();
		await handleRemoteCommand({ commandId: 'perm', device: dummyDevice, command: { kind: 'capture_permission' } }, ctx);
		assert.deepEqual(results[0].data, { allowed: false });
	});

	it('R-REM-45: una revoca durante la lettura non consegna al telefono il documento della tavola', async () => {
		let alive = true;
		const { ctx, results } = createContext({
			commandAlive: async () => alive,
			executor: { design: async path => {
				assert.equal(path, '/dev/p1');
				alive = false;
				return { html: '<div>Privato</div>', next: null };
			} }
		});
		await handleRemoteCommand({ commandId: 'design', device: dummyDevice, command: {
			kind: 'design_html', projectId: 'p1', designId: 'chat', rev: 'r', boardId: 'b', offset: 0
		} }, ctx);
		assert.equal(results[0].error?.code, 'disabled');
		assert.equal(results[0].data, undefined);
	});

	it('R-REM-39: invia la finestra soltanto al telefono autorizzato e ricontrolla la revoca dopo lo scatto', async () => {
		const image = { mimeType: 'image/jpeg' as const, data: '/9j/test', capturedAt: 123 };
		let alive = true;
		const { ctx, results } = createContext({
			commandAlive: async () => alive,
			executor: { captureStudioWindow: async device => {
				assert.equal(device.id, dummyDevice.id);
				return image;
			} }
		});
		const event: RemoteCommandEvent = { commandId: 'cap-1', device: dummyDevice, command: { kind: 'capture_studio_window' } };
		await handleRemoteCommand(event, ctx);
		assert.deepEqual(results[0].data, image);
		ctx.executor.captureStudioWindow = async () => {
			alive = false;
			return image;
		};
		await handleRemoteCommand({ ...event, commandId: 'cap-2' }, ctx);
		assert.equal(results[1].error?.code, 'disabled');
		assert.equal(results[1].data, undefined);
		const unsupported = createContext();
		await handleRemoteCommand(event, unsupported.ctx);
		assert.equal(unsupported.results[0].error?.code, 'unsupported');
	});

	it('rejects command with disabled when remote control is turned off', async () => {
		const { ctx, results } = createContext({ isEnabled: () => false });
		const event: RemoteCommandEvent = {
			commandId: 'cmd-1',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'p1', taskId: 't1' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'disabled');
	});

	it('a revoked action stops before the effect even when it was already delivered (RV11-19)', async () => {
		let writes = 0;
		let alive = false;
		const { ctx, results } = createContext({
			channel: 'desktop',
			commandAlive: async () => alive,
			executor: {
				writeQueue: async () => {
					writes += 1;
				}
			}
		});
		const event: RemoteCommandEvent = {
			commandId: 'cmd-q1',
			device: dummyDevice,
			command: { kind: 'write_queue', projectPath: '/dev/p1', tasks: '{"tasks":[]}' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(writes, 0, 'revocato: la coda non si tocca');
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'disabled');

		alive = true;
		await handleRemoteCommand({ ...event, commandId: 'cmd-q2' }, ctx);
		assert.equal(writes, 1, 'ancora atteso: il comando si esegue');
		assert.equal(results[1].ok, true);
	});

	it('rejects command with not_found when project is unknown', async () => {
		const { ctx, results } = createContext();
		const event: RemoteCommandEvent = {
			commandId: 'cmd-2',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'unknown-project', taskId: 't1' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'not_found');
	});

	it('rejects run_task with not_found when task is unknown', async () => {
		const { ctx, results } = createContext();
		const event: RemoteCommandEvent = {
			commandId: 'cmd-3',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'p1', taskId: 'unknown-task' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'not_found');
	});

	it('rejects respond_ui with not_found when prompt request is not pending', async () => {
		const { ctx, results } = createContext({ resolvePrompt: async () => false });
		const event: RemoteCommandEvent = {
			commandId: 'cmd-4',
			device: dummyDevice,
			command: {
				kind: 'respond_ui',
				projectId: 'p1',
				laneId: null,
				requestId: 'req-unknown',
				answer: { action: 'confirm', confirmed: true }
			}
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'not_found');
	});

	it('executes run_task successfully and reports ok with notification', async () => {
		let ranTaskId = '';
		const { ctx, results, notifications } = createContext({
			executor: {
				runTask: async (_p, t) => {
					ranTaskId = t;
				},
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {}
			}
		});

		const event: RemoteCommandEvent = {
			commandId: 'cmd-5',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'p1', taskId: 't1' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(ranTaskId, 't1');
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, true);
		assert.equal(notifications.length, 1);
		assert.equal(notifications[0].deviceName, 'iPhone');
		assert.equal(notifications[0].kind, 'run_task');
	});

	it('handles executor failures and reports failed error code', async () => {
		const { ctx, results } = createContext({
			executor: {
				runTask: async () => {
					throw new Error('Disk full');
				},
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {}
			}
		});

		const event: RemoteCommandEvent = {
			commandId: 'cmd-6',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'p1', taskId: 't1' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'failed');
		assert.match(results[0].error?.message ?? '', /Disk full/);
	});

	it('reports the message of a native error object', async () => {
		const { ctx, results } = createContext({
			executor: {
				runTask: () => Promise.reject({ code: 'branch_not_found', message: 'Ramo non trovato' }),
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {}
			}
		});
		await handleRemoteCommand(
			{ commandId: 'cmd-native', device: dummyDevice, command: { kind: 'run_task', projectId: 'p1', taskId: 't1' } },
			ctx
		);
		assert.deepEqual(results[0].error, { code: 'failed', message: 'Ramo non trovato' });
	});

	it('rejects run_task with not_found when task belongs to another project and does not dispatch', async () => {
		let runTaskCalled = false;
		const { ctx, results } = createContext({
			findTask: (id) => (id === 't-other' ? { id: 't-other', projectPath: '/dev/other-project', status: 'queued' } : undefined),
			executor: {
				runTask: async () => {
					runTaskCalled = true;
				},
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {}
			}
		});

		const event: RemoteCommandEvent = {
			commandId: 'cmd-cross',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'p1', taskId: 't-other' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(runTaskCalled, false);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'not_found');
		// Il testo segue la lingua dell'interfaccia: si verifica il fatto, non la frase.
		assert.match(results[0].error?.message ?? '', /t-other/);
	});

	it('rejects run_task with rejected when task is not queued', async () => {
		let runTaskCalled = false;
		const { ctx, results } = createContext({
			findTask: (id) => (id === 't-running' ? { id: 't-running', projectPath: '/dev/p1', status: 'in_progress' } : undefined),
			executor: {
				runTask: async () => {
					runTaskCalled = true;
				},
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {}
			}
		});

		const event: RemoteCommandEvent = {
			commandId: 'cmd-not-queued',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'p1', taskId: 't-running' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(runTaskCalled, false);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'rejected');
		assert.match(results[0].error?.message ?? '', /in_progress/);
	});

	it('maps handler outcome blocked to rejected with reason', async () => {
		const { ctx, results } = createContext({
			executor: {
				runTask: async () => ({ kind: 'blocked', reason: 'Principale occupata' }),
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {}
			}
		});

		const event: RemoteCommandEvent = {
			commandId: 'cmd-blocked',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'p1', taskId: 't1' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'rejected');
		assert.equal(results[0].error?.message, 'Principale occupata');
	});


	it('maps handler outcome failed to failed error code', async () => {
		const { ctx, results } = createContext({
			executor: {
				runTask: async () => ({ kind: 'failed', message: 'Creazione worktree fallita' }),
				waitQuotaReset: async () => {},
				dismissQuotaBlocked: async () => {}
			}
		});

		const event: RemoteCommandEvent = {
			commandId: 'cmd-failed-outcome',
			device: dummyDevice,
			command: { kind: 'run_task', projectId: 'p1', taskId: 't1' }
		};

		await handleRemoteCommand(event, ctx);
		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'failed');
		assert.equal(results[0].error?.message, 'Creazione worktree fallita');
	});

	it('stale requestId with another single pending prompt reports not_found and leaves other prompt untouched', async () => {
		// Il responder locale evita il ramo request/ack verso l'owner, che senza
		// una finestra vera attenderebbe il timeout di 10 s: qui interessa che
		// l'altra richiesta resti intatta e annullabile.
		const reqB = promptBus.registerRequest({
			requestId: 'prompt-B-test',
			projectId: 'p1',
			title: 'Domanda B',
			responder: async () => true
		});
		assert.equal(promptBus.hasPending('prompt-B-test'), true);

		const resolvePrompt = createRemotePromptResolver();
		const { ctx, results } = createContext({ resolvePrompt });

		const event: RemoteCommandEvent = {
			commandId: 'cmd-stale',
			device: dummyDevice,
			command: {
				kind: 'respond_ui',
				projectId: 'p1',
				laneId: null,
				requestId: 'prompt-A-stale',
				answer: { action: 'confirm', confirmed: true }
			}
		};

		await handleRemoteCommand(event, ctx);

		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'not_found');
		assert.equal(promptBus.hasPending('prompt-B-test'), true);
		const promptB = promptBus.getRequest('prompt-B-test');
		assert.equal(promptB?.status, 'pending');

		await promptBus.cancelRequest('prompt-B-test');
	});

	it('respond_ui returns not_found when request exists but belongs to a different lane', async () => {
		const reqMain = promptBus.registerRequest({
			requestId: 'prompt-main-lane',
			projectId: 'p1',
			laneId: 'main',
			title: 'Domanda Principale',
			responder: async () => true
		});

		const resolvePrompt = createRemotePromptResolver();
		const { ctx, results } = createContext({ resolvePrompt });

		// Il comando indica la corsia 'feat-x', mentre la richiesta e' su 'main'
		const event: RemoteCommandEvent = {
			commandId: 'cmd-lane-mismatch',
			device: dummyDevice,
			command: {
				kind: 'respond_ui',
				projectId: 'p1',
				laneId: 'feat-x',
				requestId: 'prompt-main-lane',
				answer: { action: 'confirm', confirmed: true }
			}
		};

		await handleRemoteCommand(event, ctx);

		assert.equal(results.length, 1);
		assert.equal(results[0].ok, false);
		assert.equal(results[0].error?.code, 'not_found');
		assert.equal(promptBus.hasPending('prompt-main-lane'), true);

		await promptBus.cancelRequest('prompt-main-lane');
	});
	it('taskBelongsToProject correctly matches id and canonicalProjectPath across formats', () => {
		const project = { id: 'p1', name: 'Project 1', canonicalProjectPath: '/Users/dev/OMP-Studio' };

		// Corrispondenza per ID
		assert.equal(taskBelongsToProject({ id: 't1', projectPath: 'p1' }, project), true);

		// Corrispondenza per percorso canonico identico
		assert.equal(taskBelongsToProject({ id: 't1', projectPath: '/Users/dev/OMP-Studio' }, project), true);

		// Corrispondenza con trailing slash o maiuscole/minuscole
		assert.equal(taskBelongsToProject({ id: 't1', projectPath: '/users/dev/omp-studio/' }, project), true);

		// Corrispondenza con separatori Windows
		assert.equal(taskBelongsToProject({ id: 't1', projectPath: '\\Users\\dev\\OMP-Studio' }, project), true);

		// Percorso differente
		assert.equal(taskBelongsToProject({ id: 't1', projectPath: '/other/path' }, project), false);

		// Senza percorso
		assert.equal(taskBelongsToProject({ id: 't1' }, project), false);
	});
});


describe('RemoteStore lifecycle', () => {
	it('keeps a live connection when an older startup snapshot arrives late', async () => {
		const started = Promise.withResolvers<void>();
		const snapshot = Promise.withResolvers<RemoteStore['status']>();
		let emit!: (status: RemoteStore['status']) => void;
		const store = new RemoteStore({
			...remoteBridge,
			status: () => {
				started.resolve();
				return snapshot.promise;
			},
			onStatus: async (listener) => {
				emit = listener;
				return () => {};
			}
		});
		const old = store.status;
		const pending = store.init();
		await started.promise;
		emit({ ...old, enabled: true, paired: true, connection: 'connected' });
		snapshot.resolve(old);
		await pending;
		assert.equal(store.status.connection, 'connected');
		store.destroy();
	});

	it('destroy during init leaves no listener', async () => {
		let unlistenCalled = false;
		const unlistenFn = () => {
			unlistenCalled = true;
		};
		const onStatusCalled = Promise.withResolvers<void>();
		const onStatusResolvers = Promise.withResolvers<void>();

		const mockBridge = {
			...remoteBridge,
			onStatus: () => {
				onStatusCalled.resolve();
				return onStatusResolvers.promise.then(() => unlistenFn);
			}
		};

		const store = new RemoteStore(mockBridge);
		const initPromise = store.init();

		await onStatusCalled.promise;

		// Distruggi lo store mentre onStatus() e' in volo
		store.destroy();

		// Risolvi onStatus() asincrono
		onStatusResolvers.resolve();
		await initPromise;

		// L'ascoltatore deve essere stato disiscritto immediatamente
		assert.equal(unlistenCalled, true);
	});
});
