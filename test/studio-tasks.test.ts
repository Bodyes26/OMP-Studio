import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
	ensureProjectOmpDir,
	loadProjectTasks,
	saveProjectTasks,
	composeTaskPrompt,
	FACTORY_DIRECTIVES,
	normalizeTaskOptions,
	resolveTaskRoot,
	type ProjectTask,
	type TaskDirectiveSnapshot
} from '../extensions/studio-tasks.ts';

describe('Estensione studio-tasks: I/O atomico e gestione task', () => {
	let tempProjectDir: string;

	before(() => {
		tempProjectDir = mkdtempSync(join(tmpdir(), 'omp-studio-tasks-test-'));
	});

	after(() => {
		try {
			rmSync(tempProjectDir, { recursive: true, force: true });
		} catch {
			// ignore cleanup error
		}
	});

	it('da un ramo in una cartella separata la coda resta quella del progetto', () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), 'omp-studio-tasks-root-')));
		try {
			const main = join(base, 'progetto');
			const lane = join(base, '.omp-wt-progetto-wt-1');
			mkdirSync(join(main, 'app'), { recursive: true });
			writeFileSync(join(main, 'app', 'a.txt'), 'a');
			const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: main, stdio: 'ignore' });
			git('init', '-q', '-b', 'main');
			git('add', '-A');
			git('commit', '-q', '-m', 'base');
			git('worktree', 'add', '-q', lane, '-b', 'ramo');

			assert.equal(resolveTaskRoot(lane, 'wt-1', lane), main);
			assert.equal(resolveTaskRoot(join(lane, 'app'), 'wt-1', join(lane, 'app')), join(main, 'app'));
			assert.equal(resolveTaskRoot(main, 'main', main), main);
			assert.equal(resolveTaskRoot(join(main, 'app'), undefined, main), join(main, 'app'));
			// Subagente isolato in un worktree, partito dalla chat principale.
			assert.equal(resolveTaskRoot(lane, 'main', main), main);
			// Worktree aperto in Studio come progetto a se'.
			assert.equal(resolveTaskRoot(lane, 'main', lane), lane);
			// Fuori da git.
			assert.equal(resolveTaskRoot(base, undefined, base), base);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});

	it('crea la cartella .omp e imposta .gitignore con tasks.json', () => {
		const ompDir = ensureProjectOmpDir(tempProjectDir);
		assert.ok(existsSync(ompDir));

		const gitignorePath = join(ompDir, '.gitignore');
		assert.ok(existsSync(gitignorePath));
		const content = readFileSync(gitignorePath, 'utf8');
		assert.ok(content.includes('tasks.json'));
	});

	it('salva e ricarica i task migrando i flag legacy in snapshot di direttive', () => {
		const sampleTasks: ProjectTask[] = [
			{
				id: 't-1',
				prompt: 'Primo task di test',
				position: 0,
				status: 'queued',
				createdAt: 1000,
				updatedAt: 1000,
				options: { role: 'smol', planMode: true }
			},
			{
				id: 't-2',
				prompt: 'Secondo task con discussione',
				position: 1,
				status: 'in_progress',
				createdAt: 2000,
				updatedAt: 2500,
				options: { discussionMode: true }
			}
		];

		saveProjectTasks(tempProjectDir, sampleTasks);

		const loaded = loadProjectTasks(tempProjectDir);
		assert.equal(loaded.length, 2);
		assert.equal(loaded[0].id, 't-1');
		assert.equal(loaded[0].prompt, 'Primo task di test');
		assert.equal(loaded[0].options?.role, 'smol');
		assert.equal(loaded[0].options?.directives?.length, 1);
		assert.equal(loaded[0].options?.directives?.[0].factoryKey, 'plan');
		assert.equal(loaded[0].options?.directives?.[0].id, 'dir_factory_plan');
		assert.equal(loaded[1].id, 't-2');
		assert.equal(loaded[1].status, 'in_progress');
		assert.equal(loaded[1].options?.directives?.length, 1);
		assert.equal(loaded[1].options?.directives?.[0].factoryKey, 'discussion');
	});

	it('gestisce task vuoti o file inesistenti ritornando array vuoto', () => {
		const nonExistent = join(tempProjectDir, 'does-not-exist');
		const tasks = loadProjectTasks(nonExistent);
		assert.deepEqual(tasks, []);
	});

	it('salva in modo atomico riassegnando le posizioni corrette', () => {
		const tasks: ProjectTask[] = [
			{
				id: 't-b',
				prompt: 'Task B',
				position: 10,
				status: 'completed',
				createdAt: 1000,
				updatedAt: 1000
			},
			{
				id: 't-a',
				prompt: 'Task A',
				position: 5,
				status: 'queued',
				createdAt: 2000,
				updatedAt: 2000
			}
		];

		saveProjectTasks(tempProjectDir, tasks);

		const reloaded = loadProjectTasks(tempProjectDir);
		assert.equal(reloaded.length, 2);
		assert.equal(reloaded[0].position, 0);
		assert.equal(reloaded[1].position, 1);
	});

	it('salva e ricarica i task con snapshot di direttive personalizzate', () => {
		const snap: TaskDirectiveSnapshot = {
			id: 'dir-custom-1',
			name: 'Test Rigorosi',
			tag: 'test',
			prompt: '[Direttiva: Test rigorosi]',
			placement: 'before',
			order: 10,
			revision: 1
		};
		const tasks: ProjectTask[] = [
			{
				id: 't-snap',
				prompt: 'Task con snapshot',
				position: 0,
				status: 'queued',
				createdAt: 1000,
				updatedAt: 1000,
				options: {
					role: 'default',
					directives: [snap]
				}
			}
		];
		saveProjectTasks(tempProjectDir, tasks);
		const loaded = loadProjectTasks(tempProjectDir);
		assert.equal(loaded.length, 1);
		assert.equal(loaded[0].options?.directives?.length, 1);
		assert.equal(loaded[0].options?.directives?.[0].id, 'dir-custom-1');
		assert.equal(loaded[0].options?.directives?.[0].prompt, '[Direttiva: Test rigorosi]');
	});

	it('composeTaskPrompt compone le direttive prima e dopo nell\'ordine corretto', () => {
		const snapBefore: TaskDirectiveSnapshot = {
			id: 'b',
			name: 'B',
			tag: 'b',
			prompt: '[Before]',
			placement: 'before',
			order: 10,
			revision: 1
		};
		const snapAfter: TaskDirectiveSnapshot = {
			id: 'a',
			name: 'A',
			tag: 'a',
			prompt: '[After]',
			placement: 'after',
			order: 20,
			revision: 1
		};

		const composed = composeTaskPrompt('Mio prompt', {
			directives: [snapAfter, snapBefore]
		});
		assert.equal(composed, '[Before]\n\nMio prompt\n\n[After]');
	});

	it('composeTaskPrompt gestisce opzioni miste (snapshot + flag legacy) senza ignorare alcun flag', () => {
		const customSnap: TaskDirectiveSnapshot = {
			id: 'custom-security',
			name: 'Security Check',
			tag: 'sec',
			prompt: '[Direttiva Sicurezza]',
			placement: 'before',
			order: 5,
			revision: 1
		};

		// Task misto: direttiva personalizzata (order 5) + planMode (order 10) + researchMode (order 40, placement after)
		const composed = composeTaskPrompt('Implementa autenticazione', {
			directives: [customSnap],
			planMode: true,
			researchMode: true
		});

		assert.ok(composed.startsWith(`[Direttiva Sicurezza]\n\n${FACTORY_DIRECTIVES[0].prompt}`));
		assert.ok(composed.includes('\n\nImplementa autenticazione\n\n'));
		assert.ok(composed.endsWith(FACTORY_DIRECTIVES.find((d) => d.factoryKey === 'research')!.prompt));
	});

	describe('direttive personalizzate in Studio', () => {
		const plan = { id: 'dir_factory_plan', factoryKey: 'plan', name: 'Mio piano', description: 'Mia', tag: '/p', prompt: '[Il mio piano]', placement: 'after', order: 7, revision: 4 };
		const withSettings = (content: string, run: () => void) => {
			const dir = mkdtempSync(join(tmpdir(), 'omp-studio-settings-'));
			const previous = process.env.OMP_STUDIO_SETTINGS;
			process.env.OMP_STUDIO_SETTINGS = join(dir, 'settings.json');
			writeFileSync(process.env.OMP_STUDIO_SETTINGS, content);
			try {
				run();
			} finally {
				if (previous === undefined) delete process.env.OMP_STUDIO_SETTINGS;
				else process.env.OMP_STUDIO_SETTINGS = previous;
				rmSync(dir, { recursive: true, force: true });
			}
		};
		const catalog = (...taskDirectives: unknown[]) => JSON.stringify({ studioSettings: { taskDirectives } });

		it('un task creato dall\'agente usa testo, posizione e revisione dell\'utente', () => {
			withSettings(catalog(plan), () => {
				assert.deepEqual(normalizeTaskOptions({ planMode: true })?.directives, [plan]);
				assert.equal(composeTaskPrompt('Fai X', { planMode: true }), 'Fai X\n\n[Il mio piano]');
				assert.equal(normalizeTaskOptions({ minimalMode: true })?.directives?.[0].prompt, FACTORY_DIRECTIVES[2].prompt);
			});
		});

		it('un testo non personalizzato segue la lingua; uno superato si aggiorna come in Studio', () => {
			const old = '[Modalita Piano: formula prima un piano di esecuzione dettagliato passo-passo ed esponilo per approvazione prima di procedere con modifiche.]';
			withSettings(catalog({ ...plan, prompt: old, revision: 3 }), () => {
				const [directive] = normalizeTaskOptions({ planMode: true })!.directives!;
				assert.equal(directive.prompt, FACTORY_DIRECTIVES[0].prompt);
				assert.equal(directive.revision, 4);
				assert.equal(directive.name, 'Mio piano');
			});
		});

		it('impostazioni assenti o illeggibili: testo di fabbrica', () => {
			for (const content of ['{ rotto', '{}', catalog(null, 'x')]) {
				withSettings(content, () => assert.equal(normalizeTaskOptions({ planMode: true })?.directives?.[0].prompt, FACTORY_DIRECTIVES[0].prompt));
			}
		});
	});

	it('composeTaskPrompt non duplica direttive di fabbrica se gia presenti negli snapshot', () => {
		const planSnap: TaskDirectiveSnapshot = {
			id: 'dir_factory_plan',
			factoryKey: 'plan',
			name: 'Modalità Piano Custom',
			tag: '/plan',
			prompt: '[Piano Personalizzato]',
			placement: 'before',
			order: 10,
			revision: 2
		};

		const composed = composeTaskPrompt('Mio task', {
			directives: [planSnap],
			planMode: true
		});

		assert.equal(composed, '[Piano Personalizzato]\n\nMio task');
	});
	it('conserva i campi scritti da Studio (immagini, titolo, modello) quando l\'estensione riscrive la coda', () => {
		const dir = mkdtempSync(join(tmpdir(), 'omp-studio-tasks-preserve-'));
		try {
			ensureProjectOmpDir(dir);
			const studioFile = {
				version: 1,
				tasks: [
					{
						id: 't-studio',
						projectPath: dir,
						prompt: 'Sistema il layout',
						images: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }],
						title: 'Layout',
						titleHash: 'abc123',
						position: 0,
						createdAt: 1000,
						updatedAt: 1000,
						status: 'queued',
						options: {
							role: 'default',
							modelSelector: 'ollama/qwen3:32b',
							includeEditorContext: true,
							thinkingLevel: 'high'
						}
					}
				]
			};
			writeFileSync(join(dir, '.omp', 'tasks.json'), JSON.stringify(studioFile), 'utf8');

			const loaded = loadProjectTasks(dir);
			loaded.push({
				id: 't-agent',
				prompt: 'Task aggiunto dall\'agente',
				position: 1,
				status: 'queued',
				createdAt: 2000,
				updatedAt: 2000
			});
			saveProjectTasks(dir, loaded);

			const saved = JSON.parse(readFileSync(join(dir, '.omp', 'tasks.json'), 'utf8'));
			const original = saved.tasks.find((t: { id: string }) => t.id === 't-studio');
			assert.deepEqual(original.images, studioFile.tasks[0].images);
			assert.equal(original.title, 'Layout');
			assert.equal(original.titleHash, 'abc123');
			assert.equal(original.projectPath, dir);
			assert.equal(original.options.modelSelector, 'ollama/qwen3:32b');
			assert.equal(original.options.includeEditorContext, true);
			assert.equal(original.options.thinkingLevel, 'high');
			assert.equal(original.options.role, 'default');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('conserva ricevute di consegna e metadati per campo riscrivendo la coda (S11-Q2/Q3)', () => {
		const dir = mkdtempSync(join(tmpdir(), 'omp-studio-tasks-metadata-'));
		try {
			ensureProjectOmpDir(dir);
			writeFileSync(
				join(dir, '.omp', 'tasks.json'),
				JSON.stringify({
					version: 1,
					tasks: [
						{
							id: 't-studio',
							prompt: 'testo',
							position: 0,
							status: 'queued',
							createdAt: 1000,
							updatedAt: 1000,
							machineId: 'mac-uuid',
							stateAt: 1000,
							fieldVersions: { meta: 1000, content: 1000, schedule: 1000, machine: 1000 }
						}
					],
					receipts: { 'delivery-1': { taskId: 't-studio', at: 1000 } }
				}),
				'utf8'
			);

			const loaded = loadProjectTasks(dir);
			loaded[0]!.prompt = 'modificato dal tool';
			saveProjectTasks(dir, loaded);

			const saved = JSON.parse(readFileSync(join(dir, '.omp', 'tasks.json'), 'utf8'));
			assert.deepEqual(saved.receipts['delivery-1'], { taskId: 't-studio', at: 1000 }, 'un lavoro consegnato non torna');
			assert.equal(saved.tasks[0].machineId, 'mac-uuid', 'assegnazione assoluta conservata');
			assert.equal(saved.tasks[0].fieldVersions.machine, 1000, 'istanti per campo conservati');
			assert.equal(saved.tasks[0].stateAt, 1000);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('le opzioni con soli campi di Studio non vengono scartate dalla normalizzazione', () => {
		const normalized = normalizeTaskOptions({ modelSelector: 'anthropic/claude-x', includeEditorContext: false });
		assert.equal(normalized?.modelSelector, 'anthropic/claude-x');
		assert.equal(normalized?.includeEditorContext, false);
		assert.equal(normalizeTaskOptions({ planMode: false }), undefined);
	});
});
