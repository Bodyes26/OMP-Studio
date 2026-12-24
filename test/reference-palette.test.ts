import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';
import { taskStore } from '../src/lib/stores/tasks.svelte.ts';
import { branchStore } from '../src/lib/stores/branches.svelte.ts';
import { i18n } from '../src/lib/i18n/i18n.svelte.ts';
import {
	prefetchReferencePalette,
	referencePrefetchIdle,
	referenceSuggestions,
	extractSymbolsFromSource
} from '../src/lib/agent/referencePalette.ts';
import { fileSuggestions } from '../src/lib/agent/suggestItems.ts';
import { rankFileCandidates } from '../src/lib/agent/fileMention.ts';
import { parseSymbolLocator } from '../src/lib/agent/referenceSyntax.ts';
import type { AgentSession, TranscriptEntry } from '../src/lib/agent/session.svelte.ts';
import type { ComposerAttachment } from '../src/lib/agent/components/AttachmentThumb.svelte';

interface Globals {
	window?: unknown;
	__TAURI_INTERNALS__?: unknown;
}

interface TauriScenario {
	files: string[];
	commits: Array<{ hash: string; short: string; subject: string; author: string; time: number }>;
	branches: Array<{ name: string; subject: string; isDefault: boolean; upstream: string | null }>;
	sources: Record<string, string>;
}

function project(
	id: string,
	name: string,
	path: string,
	lane: Partial<Project['lane']> = {}
): Project {
	return {
		id,
		name,
		label: null,
		canonicalProjectPath: path,
		hue: 200,
		colorMode: 'auto',
		machineId: 'local',
		hostProjectId: id,
		external: false,
		lane: {
			projectId: id,
			laneId: 'main',
			title: 'Principale',
			workspacePath: path,
			branch: 'main',
			baseCommit: null,
			targetBranch: null,
			createdAt: null,
			status: 'active',
			origin: 'main',
			agentState: 'idle',
			openFiles: [],
			activeFile: null,
			surface: 'gui',
			kind: 'git',
			...lane
		}
	} as unknown as Project;
}

function task(id: string, projectPath: string, prompt: string) {
	return {
		id,
		projectPath: taskStore.keyFor(projectPath),
		prompt,
		images: [],
		position: 0,
		createdAt: 1,
		updatedAt: 1,
		status: 'queued'
	};
}

function entries(): TranscriptEntry[] {
	return [
		{ id: 1, kind: 'user', content: 'chiedi del composer', images: [] },
		{
			id: 2,
			kind: 'assistant',
			blocks: [{ type: 'text', text: 'La palette composer e pronta' }],
			stopReason: 'stop'
		},
		{
			id: 3,
			kind: 'tool',
			toolCallId: 'call-1',
			toolName: 'bash',
			args: { command: 'npm test' },
			intent: 'Esegui test',
			result: { isError: true, content: [{ type: 'text', text: 'segreto output' }] },
			running: false,
			startedAt: 1,
			endedAt: 2
		},
		{
			id: 4,
			kind: 'tool',
			toolCallId: 'call-2',
			toolName: 'studio_preview',
			args: { title: 'Player compatto' },
			result: { details: { filePath: 'proto/player.html' }, isError: false },
			running: false,
			startedAt: 3,
			endedAt: 4
		}
	] as unknown as TranscriptEntry[];
}

function fakeSession(path: string, sessionEntries: TranscriptEntry[]): AgentSession {
	return {
		cwd: path,
		machineId: 'local',
		laneId: 'main',
		projectKey: 'p-a',
		sessionId: 'sess-a',
		sessionKey: 'lane:p-a:main',
		entries: sessionEntries
	} as unknown as AgentSession;
}

/** Le sorgenti e Git si caricano in sottofondo: un giro vuoto li attende senza timer. */
async function warm(session: AgentSession): Promise<void> {
	await referenceSuggestions(session, '', attachments);
	await referencePrefetchIdle();
	const projectA = projectStore.projects.find((project) => project.id === 'p-a');
	if (projectA) await branchStore.refresh(projectA, false);
}

const attachments: ComposerAttachment[] = [
	{
		id: 'att-1',
		kind: 'image',
		name: 'composer-screenshot.png',
		size: 2048,
		mimeType: 'image/png',
		tokens: 10
	}
];

describe('palette unificata dei riferimenti @', () => {
	const globals = globalThis as unknown as Globals;
	let previousWindow: unknown;
	let previousInternals: unknown;
	let previousProjects: Project[];
	let previousActiveId: string | null;
	let previousTasks: unknown[];
	let previousBranches: unknown;
	let scenario: TauriScenario;
	let root = '';

	beforeEach(() => {
		previousWindow = globals.window;
		previousInternals = globals.__TAURI_INTERNALS__;
		previousProjects = projectStore.projects;
		previousActiveId = projectStore.activeId;
		previousTasks = taskStore.tasks;
		previousBranches = branchStore.entries;
		root = `/tmp/palette-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
		const pathA = `${root}/a`;
		const pathB = `${root}/b`;
		scenario = {
			files: ['src/lib/Composer.svelte', 'src/lib/ComposerPalette.ts', 'docs/guida.md'],
			commits: [
				{ hash: 'abc1234567890', short: 'abc1234', subject: 'feat: composer palette', author: 'Maurizio', time: 1 }
			],
			branches: [
				{ name: 'main', subject: 'composer base', isDefault: true, upstream: null },
				{ name: 'feature/composer', subject: 'palette unificata', isDefault: false, upstream: 'origin/feature/composer' }
			],
			sources: {
				'src/lib/Composer.svelte': 'export function composerPalette() {}\nconst wave = 1;\n'
			}
		};
		const internals = {
			invoke: (cmd: string, args: Record<string, unknown> = {}) => {
				switch (cmd) {
					case 'project_files_list':
						return Promise.resolve(scenario.files);
					case 'git_recent_commits':
						return Promise.resolve(scenario.commits);
					case 'file_read': {
						const rel = String(args.rel ?? '');
						return Promise.resolve({ content: scenario.sources[rel] ?? '' });
					}
					case 'git_branches_overview':
						return Promise.resolve({
							repoRoot: pathA,
							projectSubpath: '',
							primaryCheckoutPath: pathA,
							primaryBranch: 'main',
							primaryDetached: false,
							unborn: false,
							defaultBranch: 'main',
							remotes: [],
							userEmail: null,
							operation: null,
							branches: scenario.branches,
							remoteBranches: []
						});
					default:
						return Promise.resolve(null);
				}
			},
			transformCallback: (fn: unknown) => fn
		};
		globals.window = {
			__TAURI_INTERNALS__: internals,
			addEventListener: () => undefined,
			removeEventListener: () => undefined
		};
		globals.__TAURI_INTERNALS__ = internals;

		const projectA = project('p-a', 'Progetto A', pathA, {
			openFiles: ['src/lib/Composer.svelte'],
			activeFile: 'src/lib/Composer.svelte'
		});
		const projectB = project('p-b', 'Progetto B', pathB);
		projectStore.projects = [projectA, projectB];
		projectStore.activeId = 'p-a';
		taskStore.tasks = [
			task('task-a', pathA, 'Composer'),
			task('task-b', pathB, 'Composer di B')
		] as unknown as typeof taskStore.tasks;
		branchStore.entries = {};
	});

	afterEach(() => {
		globals.window = previousWindow;
		globals.__TAURI_INTERNALS__ = previousInternals;
		projectStore.projects = previousProjects;
		projectStore.activeId = previousActiveId;
		taskStore.tasks = previousTasks as typeof taskStore.tasks;
		branchStore.entries = previousBranches as typeof branchStore.entries;
	});

	it('cerca file, simboli, task, messaggi, rami, commit e allegati distinguendo le categorie', async () => {
		const session = fakeSession(`${root}/a`, entries());
		await warm(session);
		const items = await referenceSuggestions(session, 'composer', attachments);
		const categories = items.map((item) => (item.kind === 'reference' ? item.category : item.kind));
		assert.equal(categories[0], 'file');
		for (const kind of ['file', 'symbol', 'task', 'message', 'branch', 'commit', 'attachment']) {
			assert.ok(categories.includes(kind as never), `categoria mancante: ${kind}`);
		}

		const fileItems = items.filter((item) => item.kind === 'file');
		assert.equal(fileItems[0]?.item.path, 'src/lib/Composer.svelte');
		assert.ok(fileItems.some((item) => item.kind === 'file' && item.item.path === 'src/lib/ComposerPalette.ts'));

		const symbol = items.find(
			(item) => item.kind === 'reference' && item.category === 'symbol' && item.label === 'composerPalette'
		);
		assert.ok(symbol && symbol.kind === 'reference');
		assert.equal(symbol.wire, '@ref:symbol:src/lib/Composer.svelte#composerPalette@1');
		assert.deepEqual(parseSymbolLocator(symbol.id), {
			path: 'src/lib/Composer.svelte',
			name: 'composerPalette',
			line: 1
		});

		const taskA = items.find(
			(item) => item.kind === 'reference' && item.category === 'task' && item.label === 'Composer'
		);
		const taskB = items.find(
			(item) => item.kind === 'reference' && item.category === 'task' && item.label === 'Composer di B'
		);
		assert.ok(taskA && taskA.kind === 'reference');
		assert.equal(taskA.wire, '@ref:task:task-a');
		assert.ok(taskB && taskB.kind === 'reference');
		assert.equal(taskB.wire, '@ref:task:task-b');
		assert.equal(taskB.hint, 'Progetto B');

		const branch = items.find(
			(item) => item.kind === 'reference' && item.category === 'branch' && item.label === 'feature/composer'
		);
		assert.ok(branch && branch.kind === 'reference');
		assert.equal(branch.wire, '@ref:branch:feature/composer');

		const commit = items.find((item) => item.kind === 'reference' && item.category === 'commit');
		assert.ok(commit && commit.kind === 'reference');
		assert.equal(commit.wire, '@ref:commit:abc1234567890');

		const attachment = items.find((item) => item.kind === 'reference' && item.category === 'attachment');
		assert.ok(attachment && attachment.kind === 'reference');
		assert.equal(attachment.wire, '@ref:attachment:att-1');

		const message = items.find((item) => item.kind === 'reference' && item.category === 'message');
		assert.ok(message && message.kind === 'reference');
		assert.equal(message.wire, '@ref:message:sess-a#2');
	});

	it('mantiene invariati coda, progetto attivo e allegati e non rivela output dei tool', async () => {
		const session = fakeSession(`${root}/a`, entries());
		const beforeAttachments = JSON.stringify(attachments);
		await warm(session);
		const items = await referenceSuggestions(session, 'test', attachments);
		const tool = items.find((item) => item.kind === 'reference' && item.category === 'tool');
		assert.ok(tool && tool.kind === 'reference');
		assert.equal(tool.wire, '@ref:tool:sess-a#call-1');
		assert.equal(tool.label, 'Esegui test');
		assert.ok(tool.hint?.includes('bash'));
		assert.ok(tool.hint !== 'bash');

		const serialized = JSON.stringify(items);
		assert.ok(!serialized.includes('segreto output'));
		assert.equal(projectStore.activeId, 'p-a');
		assert.deepEqual(
			taskStore.tasks.map((t) => [t.id, t.status]),
			[
				['task-a', 'queued'],
				['task-b', 'queued']
			]
		);
		assert.equal(JSON.stringify(attachments), beforeAttachments);
	});

	it('propone anche le anteprime del lavoro come categoria distinta', async () => {
		const session = fakeSession(`${root}/a`, entries());
		await warm(session);
		const items = await referenceSuggestions(session, 'player', attachments);
		const preview = items.find((item) => item.kind === 'reference' && item.category === 'preview');
		assert.ok(preview && preview.kind === 'reference');
		assert.equal(preview.label, 'Player compatto');
		assert.equal(preview.wire, '@ref:preview:sess-a#call-2');
	});

	it('conserva la ricerca file esistente con ranking e priorita invariati', async () => {
		const session = fakeSession(`${root}/a`, entries());
		await warm(session);
		const items = await referenceSuggestions(session, 'composer', attachments);
		const expectedFiles = fileSuggestions(
			rankFileCandidates('composer', scenario.files, {
				activeFile: 'src/lib/Composer.svelte',
				openFiles: ['src/lib/Composer.svelte'],
				touchedFiles: []
			}, 8)
		);
		assert.deepEqual(
			items.filter((item) => item.kind === 'file'),
			expectedFiles
		);
	});

	it('cita un progetto senza cambiare il progetto attivo', async () => {
		const session = fakeSession(`${root}/a`, entries());
		await warm(session);
		const items = await referenceSuggestions(session, 'progetto', attachments);
		const projects = items.filter((item) => item.kind === 'reference' && item.category === 'project');
		const projectB = projects.find((item) => item.kind === 'reference' && item.wire === '@ref:project:p-b');
		assert.ok(projectB && projectB.kind === 'reference');
		assert.equal(projectB.label, 'Progetto B');
		assert.equal(projectStore.activeId, 'p-a');
	});

	it('include anche file aperti e toccati fuori dal catalogo, con la stessa priorita', async () => {
		const projectA = projectStore.projects[0];
		projectA.lane.openFiles = ['src/lib/Aperto.ts'];
		projectA.lane.activeFile = 'src/lib/Aperto.ts';
		const sessionEntries = [
			{
				id: 9,
				kind: 'tool',
				toolCallId: 'call-touch',
				toolName: 'read',
				args: { path: 'src/lib/Toccato.ts' },
				running: false,
				startedAt: 1
			}
		] as unknown as TranscriptEntry[];
		const session = fakeSession(`${root}/a`, sessionEntries);
		const items = await referenceSuggestions(session, 'aperto', attachments);
		const openItem = items.find((item) => item.kind === 'file' && item.item.path === 'src/lib/Aperto.ts');
		assert.ok(openItem && openItem.kind === 'file');
		assert.equal(openItem.item.priority, 'active');

		const touchedItems = await referenceSuggestions(session, 'toccato', attachments);
		const touchedItem = touchedItems.find((item) => item.kind === 'file' && item.item.path === 'src/lib/Toccato.ts');
		assert.ok(touchedItem && touchedItem.kind === 'file');
		assert.equal(touchedItem.item.priority, 'touched');
	});

	it('riflette le mutazioni sul posto di transcript, task e progetto', async () => {
		const userEntry = { id: 1, kind: 'user' as const, content: 'prima bozza', images: [] };
		const assistantBlock = { type: 'text' as const, text: 'risposta iniziale' };
		const assistantEntry = {
			id: 2,
			kind: 'assistant' as const,
			blocks: [assistantBlock],
			stopReason: 'stop'
		};
		const toolEntry = {
			id: 3,
			kind: 'tool' as const,
			toolCallId: 'call-live',
			toolName: 'bash',
			args: { command: 'npm test' },
			intent: 'Prima intenzione',
			running: true,
			startedAt: 1,
			result: undefined as { isError: boolean; content: unknown[] } | undefined
		};
		const changedEntries = [userEntry, assistantEntry, toolEntry] as unknown as TranscriptEntry[];
		const session = fakeSession(`${root}/a`, changedEntries);
		await warm(session);
		const baseline = await referenceSuggestions(session, 'prima', attachments, { refresh: false });
		assert.ok(
			baseline.some(
				(item) => item.kind === 'reference' && item.category === 'message' && item.wire === '@ref:message:sess-a#1'
			)
		);

		userEntry.content = 'testo aggiornato';
		const userUpdated = await referenceSuggestions(session, 'aggiornato', attachments, { refresh: false });
		assert.ok(
			userUpdated.some(
				(item) => item.kind === 'reference' && item.category === 'message' && item.wire === '@ref:message:sess-a#1'
			)
		);
		const userOld = await referenceSuggestions(session, 'bozza', attachments, { refresh: false });
		assert.ok(
			!userOld.some(
				(item) => item.kind === 'reference' && item.category === 'message' && item.wire === '@ref:message:sess-a#1'
			)
		);

		assert.equal(assistantBlock.text, 'risposta iniziale');
		assistantBlock.text = 'risposta aggiornata';
		const assistantUpdated = await referenceSuggestions(session, 'aggiornata', attachments, { refresh: false });
		assert.ok(
			assistantUpdated.some(
				(item) => item.kind === 'reference' && item.category === 'message' && item.wire === '@ref:message:sess-a#2'
			)
		);

		toolEntry.intent = 'Nuova intenzione';
		toolEntry.running = false;
		toolEntry.result = { isError: true, content: [] };
		const toolUpdated = await referenceSuggestions(session, 'Nuova', attachments, { refresh: false });
		const toolItem = toolUpdated.find(
			(item) => item.kind === 'reference' && item.category === 'tool' && item.wire === '@ref:tool:sess-a#call-live'
		);
		assert.ok(toolItem && toolItem.kind === 'reference');
		assert.equal(toolItem.label, 'Nuova intenzione');

		const taskA = taskStore.tasks.find((task) => task.id === 'task-a');
		assert.ok(taskA);
		taskA.prompt = 'Lavoro rinominato';
		const taskUpdated = await referenceSuggestions(session, 'rinominato', attachments, { refresh: false });
		const taskItem = taskUpdated.find(
			(item) => item.kind === 'reference' && item.category === 'task' && item.wire === '@ref:task:task-a'
		);
		assert.ok(taskItem && taskItem.kind === 'reference');
		assert.equal(taskItem.label, 'Lavoro rinominato');

		const projectA = projectStore.projects.find((project) => project.id === 'p-a');
		assert.ok(projectA);
		projectA.label = 'Etichetta nuova';
		const projectUpdated = await referenceSuggestions(session, 'Etichetta', attachments, { refresh: false });
		const projectItem = projectUpdated.find(
			(item) => item.kind === 'reference' && item.category === 'project' && item.wire === '@ref:project:p-a'
		);
		assert.ok(projectItem && projectItem.kind === 'reference');
		assert.equal(projectItem.label, 'Etichetta nuova');
		const taskHint = projectUpdated.find(
			(item) => item.kind === 'reference' && item.category === 'task' && item.wire === '@ref:task:task-a'
		);
		assert.ok(taskHint && taskHint.kind === 'reference');
		assert.equal(taskHint.hint, 'Etichetta nuova');
	});

	it('ripubblica il catalogo file quando la lettura in sottofondo termina dopo il debounce', async () => {
		const session = fakeSession(`${root}/a`, entries());
		await warm(session);
		const before = await referenceSuggestions(session, 'composer', attachments, { refresh: false });
		assert.ok(
			before.some((item) => item.kind === 'file' && item.item.path === 'src/lib/Composer.svelte')
		);

		// Interno Tauri finto installato da beforeEach: qui si rallenta solo l'IPC dei file.
		const internals = globals.__TAURI_INTERNALS__ as {
			invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown>;
		};
		const originalInvoke = internals.invoke;
		const realNow = Date.now;
		let release: ((files: string[]) => void) | null = null;
		scenario.files = ['src/lib/NuovoCatalogo.ts', 'docs/guida.md'];
		internals.invoke = (cmd, args, options) => {
			if (cmd !== 'project_files_list') return originalInvoke(cmd, args, options);
			const { promise, resolve } = Promise.withResolvers<string[]>();
			release = resolve;
			return promise;
		};
		Date.now = () => realNow() + 20_000;
		try {
			const refreshing = prefetchReferencePalette(session);
			const releaseRead = release;
			assert.ok(releaseRead);
			const stale = await referenceSuggestions(session, 'NuovoCatalogo', attachments, { refresh: false });
			assert.ok(
				!stale.some((item) => item.kind === 'file' && item.item.path === 'src/lib/NuovoCatalogo.ts')
			);
			releaseRead(scenario.files);
			assert.equal(await refreshing, true);
			const fresh = await referenceSuggestions(session, 'NuovoCatalogo', attachments, { refresh: false });
			assert.ok(
				fresh.some((item) => item.kind === 'file' && item.item.path === 'src/lib/NuovoCatalogo.ts')
			);
		} finally {
			Date.now = realNow;
			internals.invoke = originalInvoke;
		}
	});

	it('ricostruisce i gruppi quando cambia la lingua', async () => {
		const previousLocale = i18n.locale;
		taskStore.tasks = [
			task('task-a', `${root}/a`, 'Composer'),
			task('task-b', `${root}/b`, 'Composer di B'),
			task('task-empty', `${root}/a`, '')
		] as unknown as typeof taskStore.tasks;
		const session = fakeSession(`${root}/a`, entries());
		i18n.locale = 'en';
		try {
			const english = await referenceSuggestions(session, '', attachments, { refresh: false });
			const enTask = english.find(
				(item) =>
					item.kind === 'reference' &&
					item.category === 'task' &&
					item.wire === '@ref:task:task-empty'
			);
			assert.ok(enTask && enTask.kind === 'reference');
			assert.equal(enTask.label, 'Untitled task');

			i18n.locale = 'it';
			const italian = await referenceSuggestions(session, '', attachments, { refresh: false });
			const itTask = italian.find(
				(item) =>
					item.kind === 'reference' &&
					item.category === 'task' &&
					item.wire === '@ref:task:task-empty'
			);
			assert.ok(itTask && itTask.kind === 'reference');
			assert.equal(itTask.label, 'Task senza titolo');
		} finally {
			i18n.locale = previousLocale;
		}
	});

	it('estrae simboli dal sorgente aperto senza dipendere dall editor', () => {
		const symbols = extractSymbolsFromSource(
			'src/lib/esempio.ts',
			'export function alpha() {}\nexport class Beta {}\nexport const gamma = 1\ntype Delta = string;\n'
		);
		assert.deepEqual(
			symbols.map((symbol) => [symbol.name, symbol.line]),
			[
				['alpha', 1],
				['Beta', 2],
				['gamma', 3],
				['Delta', 4]
			]
		);
		const rust = extractSymbolsFromSource('src/lib.rs', 'pub async fn avvia() {}\nstruct Stato;\n');
		assert.deepEqual(rust.map((symbol) => symbol.name), ['avvia', 'Stato']);
		const python = extractSymbolsFromSource('app.py', 'def run():\n    pass\nclass App:\n    pass\n');
		assert.deepEqual(python.map((symbol) => symbol.name), ['run', 'App']);
	});
});
