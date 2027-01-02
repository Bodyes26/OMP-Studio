import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	parsePersistedState,
	sanitizeLoadedTasks,
	applyTaskModeDirectives,
	isStudioTask,
	isTaskSessionOrigin,
	serializeTaskState,
	parseProjectTasksFile,
	serializeProjectTasksFile,
	parseProjectTaskFile,
	parseDeliveryReceipts,
	deliveryTaskId,
	initializeTaskFields,
	stampTaskFields,
	taskFieldVersion,
	taskLifecycleAt,
	STUDIO_TASK_FIELD_SPEC,
	rankFrequentTaskModelConfigurations,
	rankFrequentTaskModels,
	pruneOrigins,
	mergeOriginRecords,
	type StudioTask,
	type TaskSessionOrigin,
	type PersistedTaskState
} from '../src/lib/stores/taskSerialization.ts';
import {
	type TaskDirective,
	type TaskDirectiveSnapshot,
	FACTORY_DIRECTIVES,
	createDirectiveSnapshot,
	compareDirectiveRevision,
	sanitizeDirectivesCatalog,
	applyTaskDirectives,
	directiveDisplayName
} from '../src/lib/stores/taskDirectives.ts';
import { FACTORY_DIRECTIVES as EXTENSION_DIRECTIVES, composeTaskPrompt } from '../extensions/studio-tasks.ts';
import { draftFrom } from '../src/lib/components/settings/tasks/directiveDraft.ts';
import { settingsStore } from '../src/lib/stores/settings.svelte.ts';
import { getLocale, overwriteGetLocale } from '../src/lib/paraglide/runtime.js';
import { promptLine } from '../src/lib/design/rounds.ts';
import { QueueHydration, mergeHydratedTasks, mergeReloadedTasks } from '../src/lib/stores/taskHydration.ts';
import { mergeQueues } from '../src/lib/stores/queueReplication.ts';
import { normalizeProjectPath, projectStore } from '../src/lib/stores/projects.svelte.ts';
import { taskStore } from '../src/lib/stores/tasks.svelte.ts';

describe('Store tasks.json: validazione e parsing', () => {
	const validTask: StudioTask = {
		id: 'task-1',
		projectPath: 'C:\\Projects\\App',
		prompt: 'Implementa feature X',
		position: 0,
		createdAt: 1700000000000,
		updatedAt: 1700000001000,
		status: 'queued'
	};

	describe('isStudioTask', () => {
		it('riconosce un task valido', () => {
			assert.equal(isStudioTask(validTask), true);
		});

		it('accetta task con immagini e opzioni', () => {
			const richTask = {
				...validTask,
				images: [{ type: 'image', data: 'abcd', mimeType: 'image/png' }],
				options: { discussionMode: true, planMode: true }
			};
			assert.equal(isStudioTask(richTask), true);
		});

		it('rifiuta oggetti mancanti di campi obbligatori o con tipi non validi', () => {
			assert.equal(isStudioTask(null), false);
			assert.equal(isStudioTask({}), false);
			assert.equal(isStudioTask({ ...validTask, id: 123 }), false);
			assert.equal(isStudioTask({ ...validTask, position: 'zero' }), false);
			assert.equal(isStudioTask({ ...validTask, status: 'unknown_status' }), false);
		});
	});

	describe('isTaskSessionOrigin', () => {
		it('riconosce una origine valida con configurazione modello', () => {
			const origin = {
				projectPath: 'C:\\Projects\\App',
				sessionId: 'sess-123',
				taskId: 'task-1',
				title: 'Task Session 1',
				launchedAt: 1700000000000,
				modelSelector: 'openai-codex/gpt-5.6',
				thinkingLevel: 'high'
			};
			assert.equal(isTaskSessionOrigin(origin), true);
		});

		it('accetta una origine con prompt, immagini e opzioni per il ripristino', () => {
			const origin = {
				projectPath: 'C:\\Projects\\App',
				sessionId: 'sess-restore',
				taskId: 'task-restore',
				title: 'Task da ripristinare',
				prompt: 'Prompt da non perdere',
				images: [{ type: 'image', mediaType: 'image/png', data: 'abc' }],
				options: { role: 'frontend', thinkingLevel: 'high' },
				launchedAt: 1700000000000,
				modelSelector: 'anthropic/claude-opus',
				thinkingLevel: 'high'
			};
			assert.equal(isTaskSessionOrigin(origin), true);
		});

		it('rifiuta origini incomplete', () => {
			assert.equal(isTaskSessionOrigin(null), false);
			assert.equal(isTaskSessionOrigin({ sessionId: '123' }), false);
		});
	});

	describe('rankFrequentTaskModelConfigurations', () => {
		it('ordina per frequenza nella finestra recente e usa la recenza come spareggio', () => {
			const base = {
				projectPath: 'C:\\Projects\\App',
				taskId: 'task-1',
				title: 'Task',
				thinkingLevel: 'high'
			};
			const ranked = rankFrequentTaskModelConfigurations([
				{ ...base, sessionId: 's1', launchedAt: 100, modelSelector: 'anthropic/claude-opus' },
				{ ...base, sessionId: 's2', launchedAt: 200, modelSelector: 'openai-codex/gpt-5.6' },
				{ ...base, sessionId: 's3', launchedAt: 300, modelSelector: 'anthropic/claude-opus' },
				{ ...base, sessionId: 's4', launchedAt: 400, modelSelector: 'openai-codex/gpt-5.6' },
				{ ...base, sessionId: 's5', launchedAt: 500, modelSelector: 'google/gemini-pro', thinkingLevel: 'auto' }
			], 4, 4);

			assert.deepEqual(ranked.map((item) => [item.modelSelector, item.count]), [
				['openai-codex/gpt-5.6', 2],
				['google/gemini-pro', 1],
				['anthropic/claude-opus', 1]
			]);
			assert.equal(ranked[1].thinkingLevel, 'auto');
		});

		it('ignora lo storico precedente privo di modello', () => {
			const ranked = rankFrequentTaskModelConfigurations([
				{
					projectPath: 'C:\\Projects\\App',
					sessionId: 'legacy',
					taskId: 'task-1',
					title: 'Task precedente',
					launchedAt: 100
				}
			]);
			assert.deepEqual(ranked, []);
		});
	});

	describe('rankFrequentTaskModels', () => {
		it('somma gli usi dello stesso modello con livelli di thinking diversi', () => {
			const base = {
				projectPath: 'C:\\Projects\\App',
				taskId: 'task-1',
				title: 'Task'
			};
			const ranked = rankFrequentTaskModels([
				{ ...base, sessionId: 'a1', launchedAt: 100, modelSelector: 'provider/model-a', thinkingLevel: 'high' },
				{ ...base, sessionId: 'b1', launchedAt: 200, modelSelector: 'provider/model-b', thinkingLevel: 'high' },
				{ ...base, sessionId: 'a2', launchedAt: 300, modelSelector: 'provider/model-a', thinkingLevel: 'low' },
				{ ...base, sessionId: 'b2', launchedAt: 400, modelSelector: 'provider/model-b', thinkingLevel: 'high' },
				{ ...base, sessionId: 'a3', launchedAt: 500, modelSelector: 'provider/model-a', thinkingLevel: 'high' }
			]);

			assert.deepEqual(ranked.map((item) => [item.modelSelector, item.count]), [
				['provider/model-a', 3],
				['provider/model-b', 2]
			]);
		});
	});

	describe('parsePersistedState', () => {
		it('deserializza uno stato completo e conforme', () => {
			const rawState = {
				tasks: [validTask],
				origins: [
					{
						projectPath: 'C:\\Projects\\App',
						sessionId: 'sess-1',
						taskId: 'task-1',
						title: 'Origine 1',
						launchedAt: 1700000000000
					}
				],
				views: {
					'c:\\projects\\app': 'queue'
				}
			};

			const parsed = parsePersistedState(rawState);
			assert.ok(parsed);
			assert.equal(parsed.tasks.length, 1);
			assert.equal(parsed.tasks[0].id, 'task-1');
			assert.equal(parsed.origins.length, 1);
			assert.equal(parsed.origins[0].sessionId, 'sess-1');
			assert.deepEqual(parsed.views, {});
		});

		it('restituisce null per valori non validi o primitivi', () => {
			assert.equal(parsePersistedState(null), null);
			assert.equal(parsePersistedState(undefined), null);
			assert.equal(parsePersistedState('string'), null);
			assert.equal(parsePersistedState(123), null);
			assert.equal(parsePersistedState({}), null);
			assert.equal(parsePersistedState({ tasks: [] }), null); // origins e views assenti
		});

		it('filtra task o origini corrotte mantenendo quelle valide', () => {
			const mixed = {
				tasks: [
					validTask,
					{ id: 'corrupt-task', prompt: 42 }, // non valido
					null
				],
				origins: [
					{
						projectPath: 'C:\\Projects\\App',
						sessionId: 'sess-ok',
						taskId: 'task-1',
						title: 'OK',
						launchedAt: 1000
					},
					{ invalid: true }
				],
				views: {
					proj1: 'queue',
					proj2: 'invalid_view', // vista non valida
					proj3: 'sessions',
					proj4: 'rules',
					proj5: 'commits',
					proj6: 'works'
				}
			};

			const parsed = parsePersistedState(mixed);
			assert.ok(parsed);
			assert.equal(parsed.tasks.length, 1);
			assert.equal(parsed.tasks[0].id, 'task-1');
			assert.equal(parsed.origins.length, 1);
			assert.deepEqual(parsed.views, { proj3: 'sessions', proj5: 'commits', proj6: 'works' });
		});
	});

	describe('sanitizeLoadedTasks', () => {
		it('rimuove i task vuoti senza prompt né immagini', () => {
			const tasks: StudioTask[] = [
				validTask,
				{ ...validTask, id: 'empty-1', prompt: '   ' },
				{ ...validTask, id: 'with-img', prompt: '   ', images: [{ type: 'image', data: 'x', mimeType: 'image/png' }] }
			];

			const cleaned = sanitizeLoadedTasks(tasks);
			assert.equal(cleaned.length, 2);
			assert.equal(cleaned[0].id, 'task-1');
			assert.equal(cleaned[1].id, 'with-img');
		});

		it('ripristina lo stato queued per i task rimasti in dispatching', () => {
			const tasks: StudioTask[] = [
				{ ...validTask, id: 'stuck-task', status: 'dispatching' }
			];

			const cleaned = sanitizeLoadedTasks(tasks);
			assert.equal(cleaned[0].status, 'queued');
		});
		it('migra i campi booleani legacy in snapshot di direttive congelati', () => {
			const legacyTasks: StudioTask[] = [
				{
					...validTask,
					id: 'legacy-1',
					options: {
						role: 'smol',
						planMode: true,
						discussionMode: true,
						minimalMode: true,
						researchMode: true
					}
				}
			];

			const cleaned = sanitizeLoadedTasks(legacyTasks);
			const opts = cleaned[0].options;
			assert.ok(opts?.directives);
			assert.equal(opts.directives.length, 4);
			assert.equal(opts.directives[0].factoryKey, 'plan');
			assert.equal(opts.directives[1].factoryKey, 'discussion');
			assert.equal(opts.directives[2].factoryKey, 'minimal');
			assert.equal(opts.directives[3].factoryKey, 'research');
		});
	});

	describe('Catalogo direttive e snapshot (taskDirectives.ts)', () => {
		it('non rimette un preset di fabbrica eliminato dall\'utente', () => {
			const catalog = sanitizeDirectivesCatalog([], ['plan']);
			assert.deepEqual(catalog.map((d) => d.factoryKey), ['discussion', 'minimal', 'research']);
		});

		it('sanitizeDirectivesCatalog include sempre tutti i 4 preset di fabbrica', () => {
			const catalog = sanitizeDirectivesCatalog([]);
			assert.equal(catalog.length, 4);
			assert.ok(catalog.some((d) => d.factoryKey === 'plan'));
			assert.ok(catalog.some((d) => d.factoryKey === 'discussion'));
			assert.ok(catalog.some((d) => d.factoryKey === 'minimal'));
			assert.ok(catalog.some((d) => d.factoryKey === 'research'));
		});

		it('preserva le direttive personalizzate e ordina correttamente', () => {
			const custom: TaskDirective = {
				id: 'dir_custom_1',
				name: 'Test First',
				description: 'Desc',
				tag: '/test',
				prompt: '[Direttiva: Test]',
				placement: 'before',
				order: 5,
				revision: 1
			};
			const catalog = sanitizeDirectivesCatalog([custom]);
			assert.equal(catalog.length, 5);
			assert.equal(catalog[0].id, 'dir_custom_1'); // order: 5 viene prima di order: 10
		});

		it('compareDirectiveRevision riconosce up_to_date, upgrade_available e orphan', () => {
			const catalog: TaskDirective[] = [
				{ ...FACTORY_DIRECTIVES[0], revision: 3 }
			];
			const upToDateSnap = createDirectiveSnapshot({ ...FACTORY_DIRECTIVES[0], revision: 3 });
			const oldSnap = createDirectiveSnapshot({ ...FACTORY_DIRECTIVES[0], revision: 1 });
			const orphanSnap: TaskDirectiveSnapshot = {
				id: 'non_existent',
				name: 'Deleted',
				tag: 'del',
				prompt: 'p',
				placement: 'before',
				order: 1,
				revision: 1
			};

			assert.equal(compareDirectiveRevision(upToDateSnap, catalog), 'up_to_date');
			assert.equal(compareDirectiveRevision(oldSnap, catalog), 'upgrade_available');
			assert.equal(compareDirectiveRevision(orphanSnap, catalog), 'orphan');
		});

		it('applyTaskDirectives compone deterministica prima -> prompt -> dopo', () => {
			const dBefore1: TaskDirectiveSnapshot = {
				id: 'b1',
				name: 'B1',
				tag: 'b1',
				prompt: '[Before 1]',
				placement: 'before',
				order: 10,
				revision: 1
			};
			const dBefore2: TaskDirectiveSnapshot = {
				id: 'b2',
				name: 'B2',
				tag: 'b2',
				prompt: '[Before 2]',
				placement: 'before',
				order: 20,
				revision: 1
			};
			const dAfter: TaskDirectiveSnapshot = {
				id: 'a1',
				name: 'A1',
				tag: 'a1',
				prompt: '[After 1]',
				placement: 'after',
				order: 30,
				revision: 1
			};

			const result = applyTaskDirectives('Corpo del task', [dAfter, dBefore2, dBefore1]);
			assert.equal(
				result,
				'[Before 1]\n\n[Before 2]\n\nCorpo del task\n\n[After 1]'
			);
		});

		describe('testi di fabbrica aggiornati', () => {
			const OLD_PROMPTS = {
				plan: "[Modalita Piano: formula prima un piano di esecuzione dettagliato passo-passo ed esponilo per approvazione prima di procedere con modifiche.]",
				discussion: "[Modalita Discussione: NON modificare codice subito. Analizza il progetto e usa la skill /grill-me o interroga l'utente con domande mirate per chiarire decisioni, vincoli e architettura prima di procedere.]",
				minimal: "[Modalita Minimale: applica la soluzione piu pigra, semplice e minimale possibile (/ponytail). Evita astrazioni premature, boilerplate o nuove dipendenze se non indispensabili.]",
				research: "[Direttiva Ricerca Online: Dopo aver analizzato al completo la richiesta e tutto il codice collegato nel progetto, effettua ricerche online approfondite sull'ambito e sulla richiesta (documentazione, riferimenti, librerie e best practice) prima di procedere con l'implementazione o le modifiche.]"
			};
			const saved = (key: keyof typeof OLD_PROMPTS, fields: Partial<TaskDirective> = {}): TaskDirective => ({
				...FACTORY_DIRECTIVES.find((d) => d.factoryKey === key)!,
				prompt: OLD_PROMPTS[key],
				revision: 1,
				...fields
			});
			const keys = Object.keys(OLD_PROMPTS) as (keyof typeof OLD_PROMPTS)[];

			it('chi non ha personalizzato il testo riceve quello nuovo, una volta sola', () => {
				const upgraded = sanitizeDirectivesCatalog(keys.map((key) => saved(key)));
				assert.deepEqual(upgraded.map((d) => [d.factoryKey, d.prompt, d.revision]),
					FACTORY_DIRECTIVES.map((d) => [d.factoryKey, d.prompt, 2]));
				assert.deepEqual(sanitizeDirectivesCatalog(upgraded), upgraded);
			});

			it('un testo personalizzato e le copie dell\'utente restano identici', () => {
				const edited = saved('plan', { prompt: `${OLD_PROMPTS.plan} Rispondi in inglese.`, revision: 4 });
				const copy = saved('minimal', { id: 'dir_copia', factoryKey: undefined, name: 'Mia copia' });
				const catalog = sanitizeDirectivesCatalog([edited, copy]);
				for (const original of [edited, copy]) {
					const kept = catalog.find((d) => d.id === original.id)!;
					assert.equal(kept.prompt, original.prompt);
					assert.equal(kept.revision, original.revision);
				}
			});

			it('col solo testo di fabbrica, nome, tag, posizione, ordine e visibilita\' restano dell\'utente', () => {
				const mine = { name: 'Cerca', description: 'Mia', tag: '/cerca', placement: 'before' as const, order: 3, hidden: true };
				const result = sanitizeDirectivesCatalog([saved('research', { ...mine, revision: 6 })])[0];
				assert.deepEqual({ ...result }, { ...result, ...mine });
				assert.equal(result.prompt, FACTORY_DIRECTIVES[3].prompt);
				assert.equal(result.revision, 7);
			});

			it('un preset eliminato non torna e un task in coda tiene il testo vecchio finche\' non si aggiorna', () => {
				const catalog = sanitizeDirectivesCatalog([saved('plan')], ['research']);
				assert.equal(catalog.some((d) => d.factoryKey === 'research'), false);
				const snapshot = createDirectiveSnapshot(saved('plan'));
				assert.equal(compareDirectiveRevision(snapshot, catalog), 'upgrade_available');
				assert.equal(applyTaskDirectives('Fai X', [snapshot]), `${OLD_PROMPTS.plan}\n\nFai X`);
			});

			/** Stessa lingua per l'app (Paraglide) e per l'estensione (ambiente). */
			const inLocale = (locale: 'it' | 'en', run: () => void) => {
				const previous = getLocale();
				overwriteGetLocale(() => locale);
				process.env.OMP_STUDIO_LOCALE = locale;
				try {
					run();
				} finally {
					overwriteGetLocale(() => previous);
					delete process.env.OMP_STUDIO_LOCALE;
				}
			};

			for (const locale of ['it', 'en'] as const) {
				it(`app ed estensione compongono lo stesso prompt per ogni combinazione (${locale})`, () => inLocale(locale, () => {
					const task = 'Aggiungi il filtro per data';
					for (let mask = 0; mask < 16; mask++) {
						const pick = <T,>(list: readonly T[]) => list.filter((_, i) => mask & (1 << i));
						const app = applyTaskDirectives(task, pick(FACTORY_DIRECTIVES));
						const before = pick(FACTORY_DIRECTIVES.slice(0, 3)).map((d) => d.prompt);
						const after = mask & 8 ? [FACTORY_DIRECTIVES[3].prompt] : [];
						assert.equal(app, [...before, task, ...after].join('\n\n'));
						assert.equal(composeTaskPrompt(task, { directives: pick(EXTENSION_DIRECTIVES) }), app);
						assert.equal(promptLine(app), task);
					}
					const identity = (d: { name: string; revision: number }) => [d.name, d.revision];
					assert.deepEqual(EXTENSION_DIRECTIVES.map(identity), FACTORY_DIRECTIVES.map(identity));
				}));
			}

			it('un preset salvato in italiano segue l\'interfaccia inglese, un testo dell\'utente no', () => {
				let italian: TaskDirective[] = [];
				inLocale('it', () => (italian = sanitizeDirectivesCatalog(FACTORY_DIRECTIVES)));
				inLocale('en', () => {
					const snapshots = italian.map(createDirectiveSnapshot);
					assert.deepEqual(snapshots.map((d) => d.prompt), FACTORY_DIRECTIVES.map((d) => d.prompt));
					assert.ok(snapshots.every((d) => !/Modalità|Direttiva/.test(d.prompt)));
					assert.equal(directiveDisplayName(italian[0]), 'Plan Mode');
					const mine = { ...italian[0], prompt: 'Il mio testo', name: 'Il mio nome' };
					assert.equal(createDirectiveSnapshot(mine).prompt, 'Il mio testo');
					assert.equal(directiveDisplayName(mine), 'Il mio nome');
				});
			});

			it('salvare senza modifiche dopo un cambio di lingua non alza la revisione', () => {
				inLocale('it', () => settingsStore.setTaskDirectives(sanitizeDirectivesCatalog(FACTORY_DIRECTIVES)));
				inLocale('en', () => {
					const plan = settingsStore.taskDirectives[0];
					settingsStore.upsertTaskDirective({ ...plan, ...draftFrom(plan), id: plan.id });
					assert.equal(settingsStore.taskDirectives[0].revision, plan.revision);
					settingsStore.upsertTaskDirective({ ...plan, prompt: 'Altro' });
					assert.equal(settingsStore.taskDirectives[0].revision, plan.revision + 1);
				});
			});

			it('la cronologia dei design toglie anche i vecchi testi, non il testo dell\'utente', () => {
				const old = applyTaskDirectives('Rivedi la home', keys.map((key) => saved(key, { prompt: OLD_PROMPTS[key] })));
				assert.equal(promptLine(old), 'Rivedi la home');
				assert.equal(promptLine('[Bozza] Rivedi [Home]'), '[Bozza] Rivedi [Home]');
			});
		});
	});

	describe('applyTaskModeDirectives', () => {
		it('preserva prompt semplice senza opzioni', () => {
			assert.equal(applyTaskModeDirectives('Mio prompt'), 'Mio prompt');
		});

		it('premette le direttive speciali nell\'ordine stabilito', () => {
			const formatted = applyTaskModeDirectives('Fai X', {
				discussionMode: true,
				planMode: true,
				minimalMode: true
			});

			assert.ok(formatted.includes(FACTORY_DIRECTIVES[1].prompt));
			assert.ok(formatted.includes(FACTORY_DIRECTIVES[0].prompt));
			assert.ok(formatted.includes(FACTORY_DIRECTIVES[2].prompt));
			assert.ok(formatted.endsWith('Fai X'));
		});

		it('appende la direttiva di ricerca online', () => {
			const formatted = applyTaskModeDirectives('Fai Y', {
				researchMode: true
			});

			assert.ok(formatted.includes(FACTORY_DIRECTIVES[3].prompt));
			assert.ok(formatted.startsWith('Fai Y'));
		});
	});

	describe('serializeTaskState', () => {
		it('produce un JSON valido e re-parsabile', () => {
			const state: PersistedTaskState = {
				tasks: [validTask],
				origins: [],
				views: { app: 'commits' }
			};

			const json = serializeTaskState(state);
			const reParsed = parsePersistedState(JSON.parse(json));
			assert.ok(reParsed);
			assert.equal(reParsed.tasks.length, 1);
			assert.equal(reParsed.views.app, 'commits');
		});
	});

	describe('parseProjectTasksFile & serializeProjectTasksFile', () => {
		it('serializza e ri-parsa correttamente i task di un progetto', () => {
			const sampleTasks: StudioTask[] = [
				{ ...validTask, id: 't1', status: 'queued', position: 0 },
				{ ...validTask, id: 't2', status: 'in_progress', position: 1 },
				{ ...validTask, id: 't3', status: 'completed', position: 2 },
				{ ...validTask, id: 't4', status: 'abandoned', position: 3 },
				{ ...validTask, id: 't5', status: 'dispatching', position: 4 }
			];

			const serialized = serializeProjectTasksFile(sampleTasks);
			const parsed = parseProjectTasksFile(serialized, 'C:\\Projects\\App');

			assert.equal(parsed.length, 5);
			assert.equal(parsed[0].status, 'queued');
			assert.equal(parsed[1].status, 'in_progress');
			assert.equal(parsed[2].status, 'completed');
			assert.equal(parsed[3].status, 'abandoned');
			// 'dispatching' viene sanitizzato a 'queued'
			assert.equal(parsed[4].status, 'queued');
			assert.equal(parsed[0].projectPath, 'C:\\Projects\\App');
		});

		it('una stringa vuota e\' una coda vuota, un JSON malformato e\' un errore', () => {
			assert.deepEqual(parseProjectTasksFile(''), []);
			assert.deepEqual(parseProjectTasksFile('   '), []);
			assert.throws(() => parseProjectTasksFile('{ not json }'), SyntaxError);
		});

		it('preserva opzione prewalk solo quando vera nel roundtrip di tasks.json', () => {
			const tasksWithPrewalk: StudioTask[] = [
				{
					...validTask,
					id: 't-prewalk-true',
					options: { role: 'smol', prewalk: true }
				},
				{
					...validTask,
					id: 't-prewalk-false',
					options: { role: 'smol', prewalk: false }
				},
				{
					...validTask,
					id: 't-no-prewalk',
					options: { role: 'default' }
				}
			];

			const serialized = serializeProjectTasksFile(tasksWithPrewalk);
			const parsed = parseProjectTasksFile(serialized, 'C:\\Projects\\App');

			assert.equal(parsed.length, 3);
			assert.equal(parsed[0].options?.prewalk, true);
			assert.equal(parsed[1].options?.prewalk, undefined);
			assert.equal(parsed[2].options?.prewalk, undefined);

			const reserialized = serializeProjectTasksFile(parsed);
			const reParsed = parseProjectTasksFile(reserialized, 'C:\\Projects\\App');
			assert.equal(reParsed[0].options?.prewalk, true);
			assert.equal(reParsed[1].options?.prewalk, undefined);
			assert.equal(reParsed[2].options?.prewalk, undefined);
			const rawPayload = JSON.parse(reserialized) as { tasks: Array<{ options?: Record<string, unknown> }> };
			assert.equal(rawPayload.tasks[0].options?.prewalk, true);
			assert.equal(rawPayload.tasks[1].options?.prewalk, undefined);
			assert.equal(rawPayload.tasks[2].options?.prewalk, undefined);
		});
	});
});

describe('Idratazione delle code di progetto', () => {
	it('legge una sola volta anche con richieste concorrenti', async () => {
		const hydration = new QueueHydration();
		// La lettura resta sospesa finche' il test non la sblocca: le tre
		// richieste sono cosi' davvero concorrenti, senza attese a tempo.
		const lettura = Promise.withResolvers<void>();
		let letture = 0;
		const read = async () => {
			letture++;
			await lettura.promise;
		};

		const esiti = Promise.all([
			hydration.ensure('c:/progetto', read),
			hydration.ensure('c:/progetto', read),
			hydration.ensure('c:/progetto', read)
		]);
		lettura.resolve();

		assert.deepEqual(await esiti, [true, true, true]);
		assert.equal(letture, 1);
		assert.equal(hydration.isHydrated('c:/progetto'), true);
		assert.equal(await hydration.ensure('c:/progetto', read), true);
		assert.equal(letture, 1);
	});

	it('una lettura fallita non risulta idratata e viene ritentata', async () => {
		const hydration = new QueueHydration();
		let tentativi = 0;
		const read = async () => {
			tentativi++;
			if (tentativi === 1) throw new Error('disco occupato');
		};

		assert.equal(await hydration.ensure('c:/progetto', read), false);
		assert.equal(hydration.isHydrated('c:/progetto'), false);

		assert.equal(await hydration.ensure('c:/progetto', read), true);
		assert.equal(tentativi, 2);
		assert.equal(hydration.isHydrated('c:/progetto'), true);
	});

	it('forget forza la rilettura del file cambiato da fuori', async () => {
		const hydration = new QueueHydration();
		let letture = 0;
		const read = async () => {
			letture++;
		};

		await hydration.ensure('c:/progetto', read);
		hydration.forget('c:/progetto');
		assert.equal(hydration.isHydrated('c:/progetto'), false);

		await hydration.ensure('c:/progetto', read);
		assert.equal(letture, 2);
	});

	it('forget durante una lettura in volo invalida il risultato e forza una nuova lettura', async () => {
		const hydration = new QueueHydration();
		const lettura1 = Promise.withResolvers<void>();
		let letture = 0;
		let valoreLetto = 0;

		const p1 = hydration.ensure('c:/progetto', async () => {
			letture++;
			await lettura1.promise;
			valoreLetto = 1;
		});

		// Mentre la prima lettura e' ancora sospesa, arriva forget() e una seconda ensure()
		hydration.forget('c:/progetto');
		const p2 = hydration.ensure('c:/progetto', async () => {
			letture++;
			valoreLetto = 2;
		});

		// Sblocchiamo la prima lettura
		lettura1.resolve();
		await Promise.all([p1, p2]);

		// Entrambe le letture sono state gestite e il valore finale e' quello della seconda lettura
		assert.equal(letture, 2);
		assert.equal(valoreLetto, 2);
		assert.equal(hydration.isHydrated('c:/progetto'), true);
	});

	it('non cancella una coda idratata mentre termina la lettura dello store globale', () => {
		const hydrated: StudioTask = {
			id: 'hydrated',
			projectPath: 'c:\\projects\\app',
			prompt: 'gia letto da .omp/tasks.json',
			position: 0,
			createdAt: 1700000000000,
			updatedAt: 1700000001000,
			status: 'queued'
		};
		const legacyUnique: StudioTask = {
			...hydrated,
			id: 'legacy',
			prompt: 'residuo dello store globale'
		};
		const staleDuplicate: StudioTask = {
			...hydrated,
			prompt: 'copia vecchia da non ripristinare'
		};

		const merged = mergeHydratedTasks([hydrated], [staleDuplicate, legacyUnique]);

		assert.deepEqual(merged, [hydrated, legacyUnique]);
		assert.equal(merged[0].prompt, 'gia letto da .omp/tasks.json');
	});
});

describe('Storico dei lanci: fusione e tetto', () => {
	const origin = (over: Partial<TaskSessionOrigin> = {}): TaskSessionOrigin => ({
		projectPath: 'c:\\projects\\app',
		sessionId: 'sess-1',
		taskId: 'task-1',
		title: 'lancio',
		launchedAt: 1700000000000,
		...over
	});

	it('non cancella il lancio locale quando un’altra finestra manda il suo elenco', () => {
		const locale = origin({ sessionId: 'nuovo', prompt: 'testo da recuperare', launchedAt: 1700000900000 });
		const stantio = origin({ sessionId: 'vecchio', launchedAt: 1700000100000 });

		const merged = mergeOriginRecords([stantio, locale], [stantio]);

		const survivor = merged.find((entry) => entry.sessionId === 'nuovo');
		assert.equal(survivor?.prompt, 'testo da recuperare');
		assert.equal(merged.filter((entry) => entry.sessionId === 'nuovo').length, 1);
	});

	it('a parita di lancio conserva la copia che porta ancora il prompt', () => {
		const completo = origin({ prompt: 'prompt del task' });
		const svuotato = origin({ prompt: undefined });

		assert.equal(mergeOriginRecords([completo], [svuotato])[0].prompt, 'prompt del task');
		assert.equal(mergeOriginRecords([svuotato], [completo])[0].prompt, 'prompt del task');
	});

	it('tiene il prompt solo per i lanci recenti e non supera il tetto per progetto', () => {
		const storico = Array.from({ length: 80 }, (_, index) =>
			origin({
				sessionId: `sess-${index}`,
				launchedAt: 1700000000000 + index,
				prompt: `prompt ${index}`,
				images: [{ data: 'AAAA', mimeType: 'image/png' }]
			})
		);

		const pruned = pruneOrigins(storico);

		assert.equal(pruned.length, 50);
		const recuperabili = pruned.filter((entry) => entry.prompt !== undefined);
		assert.deepEqual(
			recuperabili.map((entry) => entry.sessionId).sort(),
			['sess-77', 'sess-78', 'sess-79']
		);
		assert.ok(pruned.every((entry) => entry.images === undefined || entry.prompt !== undefined));
		// Identita' del lancio: la lista sessioni la usa per titolo e badge.
		assert.ok(pruned.every((entry) => entry.sessionId && entry.title && entry.taskId));
	});

	it('tiene i lanci di progetti diversi separati', () => {
		const altri = Array.from({ length: 60 }, (_, index) =>
			origin({ projectPath: 'c:\\projects\\altro', sessionId: `altro-${index}`, launchedAt: 1700000000000 + index })
		);

		const pruned = pruneOrigins([origin({ sessionId: 'solo-app' }), ...altri]);

		assert.equal(pruned.filter((entry) => entry.projectPath === 'c:\\projects\\app').length, 1);
		assert.equal(pruned.filter((entry) => entry.projectPath === 'c:\\projects\\altro').length, 50);
	});
});

describe('mergeReloadedTasks: rilettura autoritativa da disco', () => {
	const key = 'c:\\projects\\app';
	const task = (id: string, status: StudioTask['status'] = 'queued', position = 0): StudioTask => ({
		id,
		projectPath: key,
		prompt: `Task ${id}`,
		position,
		createdAt: 1700000000000,
		updatedAt: 1700000000000,
		status
	});

	it('elimina i task cancellati da disco senza resuscitarli', () => {
		const inMemory = [task('t1'), task('t2'), task('t3')];
		// Su disco t2 e' stato cancellato esternamente
		const fromDisk = [task('t1', 'queued', 0), task('t3', 'queued', 1)];

		const result = mergeReloadedTasks(inMemory, key, fromDisk);
		assert.deepEqual(result.map((t) => t.id), ['t1', 't3']);
		assert.deepEqual(result.map((t) => t.position), [0, 1]);
	});

	it('preserva i task in stato dispatching non ancora presenti su disco', () => {
		const inMemory = [task('t1'), task('t2', 'dispatching')];
		// Su disco t2 e' gia' stato estratto/rimosso prima del reload
		const fromDisk = [task('t1', 'queued', 0)];

		const result = mergeReloadedTasks(inMemory, key, fromDisk);
		assert.deepEqual(result.map((t) => t.id), ['t1', 't2']);
		assert.equal(result.find((t) => t.id === 't2')?.status, 'dispatching');
	});

	it('non tocca i task di altri progetti', () => {
		const otherTask: StudioTask = {
			...task('other-1'),
			projectPath: 'c:\\projects\\other'
		};
		const inMemory = [otherTask, task('t1')];
		const fromDisk = [task('t1', 'queued', 0), task('t2', 'queued', 1)];

		const result = mergeReloadedTasks(inMemory, key, fromDisk);
		assert.equal(result.some((t) => t.id === 'other-1' && t.projectPath === 'c:\\projects\\other'), true);
		assert.deepEqual(result.filter((t) => t.projectPath === key).map((t) => t.id), ['t1', 't2']);
	});
});

describe('S11-Q2/Q3: formato della coda con metadati e ricevute', () => {
	const base = (over: Partial<StudioTask> = {}): StudioTask => ({
		id: 't-1',
		projectPath: 'c:/p',
		prompt: 'testo',
		images: [],
		position: 0,
		createdAt: 100,
		updatedAt: 100,
		status: 'queued',
		...over
	});

	it('ricevute e task si leggono e si scrivono insieme', () => {
		const task = base({ deliveryId: 'delivery-1' });
		initializeTaskFields(task, 100);
		const raw = serializeProjectTasksFile([task], {
			'delivery-1': { taskId: 't-1', at: 100 }
		});
		const parsed = parseProjectTaskFile(raw);
		assert.deepEqual(parsed.receipts, { 'delivery-1': { taskId: 't-1', at: 100 } });
		assert.equal(parsed.tasks.length, 1);
		assert.equal(parsed.tasks[0]!.deliveryId, 'delivery-1');
	});

	it('un file vecchio (solo array) resta valido e senza ricevute', () => {
		const parsed = parseProjectTaskFile(JSON.stringify([base()]));
		assert.equal(parsed.tasks.length, 1);
		assert.deepEqual(parsed.receipts, {});
	});

	it('una ricevuta malformata si scarta, le altre restano', () => {
		assert.deepEqual(
			parseDeliveryReceipts({ good: { taskId: 't', at: 5 }, bad: { at: 1 }, also: 'x' }),
			{ good: { taskId: 't', at: 5 } }
		);
	});

	it('metadati malformati si scartano, il task resta', () => {
		const loaded = sanitizeLoadedTasks([
			{
				...base(),
				fieldVersions: { content: 50, meta: 'x', schedule: Number.NaN },
				stateAt: 'prima',
				deliveryId: 7
			} as unknown as StudioTask
		]);
		assert.equal(loaded.length, 1);
		assert.deepEqual(loaded[0]!.fieldVersions, { content: 50 });
		assert.equal(loaded[0]!.stateAt, undefined);
		assert.equal(loaded[0]!.deliveryId, undefined);
	});

	it('una modifica al testo non muove l istante della programmazione', () => {
		const task = base();
		initializeTaskFields(task, 100);
		task.schedule = { kind: 'at', origin: 'user', setAt: 200, notBefore: 5000 };
		stampTaskFields(task, ['schedule'], 200);
		task.prompt = 'nuovo';
		stampTaskFields(task, ['content'], 300);
		assert.equal(taskFieldVersion(task, 'schedule'), 200);
		assert.equal(taskFieldVersion(task, 'content'), 300);
		assert.equal(task.updatedAt, 300, 'la sintesi cresce');
	});

	it('la vita del task non cresce con il contenuto, solo con una transizione', () => {
		const task = base({ createdAt: 100 });
		initializeTaskFields(task, 100);
		task.prompt = 'modificato';
		stampTaskFields(task, ['content'], 400);
		assert.equal(taskLifecycleAt(task), 100, 'una modifica non annulla una rimozione');
		stampTaskFields(task, ['state'], 500);
		assert.equal(taskLifecycleAt(task), 500, 'una ripresa esplicita si');
	});

	it('lo scrittore senza metadati vale per il record intero', () => {
		const task = base({ updatedAt: 900 });
		assert.equal(taskFieldVersion(task, 'content'), 900);
		assert.equal(taskFieldVersion(task, 'schedule'), 900);
	});

	it('una ripresa fatta da una 1.10.0 e una transizione di vita', () => {
		const task = base({ createdAt: 100 });
		initializeTaskFields(task, 100);
		// La 1.10.0 non scrive `fieldVersions`: alza solo `updatedAt`.
		task.updatedAt = 300;
		assert.equal(taskLifecycleAt(task), 300, 'una rimozione a 200 non deve cancellarla');
	});

	it('l id di una consegna e stabile e diverso per identita diverse', () => {
		assert.equal(deliveryTaskId('delivery-1'), deliveryTaskId('delivery-1'));
		assert.notEqual(deliveryTaskId('delivery-1'), deliveryTaskId('delivery-2'));
		assert.match(deliveryTaskId('delivery-1'), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
	});
});

/**
 * T11-Q1/Q4/Q8: lo store vero, con l'IPC finto. `deliverQueuedTask` scrive
 * task e ricevute nello stesso file: qui si verifica la sezione critica per
 * progetto, la marca `missed`, la scrittura fallita e il formato di una 1.10.0.
 */
interface FakeTauri {
	files: Map<string, string>;
	writes: string[];
	failNextWrites: number;
	writeDelayMs: number;
}

function installFakeTauri(tauri: FakeTauri): () => void {
	const globals = globalThis as unknown as { window?: unknown };
	const previous = globals.window;
	globals.window = {
		// I nuovi tentativi di consegna (D7) armano un timer sulla finestra.
		setTimeout: globalThis.setTimeout.bind(globalThis),
		clearTimeout: globalThis.clearTimeout.bind(globalThis),
		__TAURI_INTERNALS__: {
			invoke: async (command: string, args: Record<string, unknown>) => {
				if (command === 'project_tasks_read') return tauri.files.get(String(args.projectPath)) ?? '';
				if (command === 'project_tasks_write') {
					if (tauri.writeDelayMs > 0) {
						await new Promise((resolve) => setTimeout(resolve, tauri.writeDelayMs));
					}
					if (tauri.failNextWrites > 0) {
						tauri.failNextWrites -= 1;
						throw new Error('rename atomico fallito');
					}
					tauri.files.set(String(args.projectPath), String(args.content));
					tauri.writes.push(String(args.content));
				}
				// `project_tasks_watch`, eventi della finestra: nessun effetto qui.
				return null;
			}
		}
	};
	return () => {
		if (previous === undefined) delete globals.window;
		else globals.window = previous;
	};
}

function fakeTauri(over: Partial<FakeTauri> = {}): FakeTauri {
	return { files: new Map(), writes: [], failNextWrites: 0, writeDelayMs: 0, ...over };
}

describe('T11-Q1/Q8: consegne rinvii nello store vero', () => {
	it('due consegne simultanee allo stesso progetto restano entrambe in coda e su disco', async () => {
		const ipc = fakeTauri({ writeDelayMs: 20 });
		const restore = installFakeTauri(ipc);
		const projectPath = 'C:/progetti/omp-consegne-simultanee';
		try {
			const [first, second] = await Promise.all([
				taskStore.deliverQueuedTask({
					projectPath,
					deliveryId: 'consegna-a',
					prompt: 'primo lavoro'
				}),
				taskStore.deliverQueuedTask({
					projectPath,
					deliveryId: 'consegna-b',
					prompt: 'secondo lavoro'
				})
			]);
			assert.notEqual(first.taskId, second.taskId);
			const written = parseProjectTaskFile(ipc.writes.at(-1)!, projectPath);
			assert.deepEqual(
				written.tasks.map((task) => task.deliveryId).sort(),
				['consegna-a', 'consegna-b'],
				'la seconda scrittura non cancella il primo lavoro'
			);
			assert.deepEqual(Object.keys(written.receipts).sort(), ['consegna-a', 'consegna-b']);
			assert.equal(taskStore.tasksFor(projectPath).length, 2);
		} finally {
			restore();
		}
	});

	it('un orario gia passato si salva gia fermo (missed)', async () => {
		const ipc = fakeTauri();
		const restore = installFakeTauri(ipc);
		const projectPath = 'C:/progetti/omp-consegne-missed';
		try {
			await taskStore.deliverQueuedTask({
				projectPath,
				deliveryId: 'consegna-missed',
				prompt: 'lavoro di ieri',
				schedule: {
					kind: 'at',
					origin: 'user',
					setAt: Date.now() - 7_200_000,
					notBefore: Date.now() - 3_600_000
				}
			});
			const written = parseProjectTaskFile(ipc.writes.at(-1)!, projectPath);
			assert.equal(written.tasks[0]?.schedule?.missed, true);
			assert.equal(taskStore.tasksFor(projectPath)[0]?.schedule?.missed, true);
		} finally {
			restore();
		}
	});

	it('una scrittura fallita non lascia una ricevuta e il nuovo tentativo la crea', async () => {
		const ipc = fakeTauri({ failNextWrites: 1 });
		const restore = installFakeTauri(ipc);
		const projectPath = 'C:/progetti/omp-consegne-scrittura';
		try {
			await assert.rejects(
				taskStore.deliverQueuedTask({
					projectPath,
					deliveryId: 'consegna-fallita',
					prompt: 'scrittura negata'
				}),
				/rename atomico fallito/
			);
			assert.equal(taskStore.tasksFor(projectPath).length, 0, 'nessun task in memoria senza file');

			const retry = await taskStore.deliverQueuedTask({
				projectPath,
				deliveryId: 'consegna-fallita',
				prompt: 'scrittura negata'
			});
			assert.equal(retry.created, true);
			const written = parseProjectTaskFile(ipc.writes.at(-1)!, projectPath);
			assert.equal(written.tasks.length, 1);
			assert.equal(written.receipts['consegna-fallita']?.taskId, retry.taskId);
		} finally {
			restore();
		}
	});

	it('una 1.10.0 perde le ricevute ma conserva deliveryId: nessun doppione', async () => {
		const ipc = fakeTauri();
		const projectPath = 'C:/progetti/omp-consegne-vecchio';
		const legacyTask: StudioTask = {
			id: deliveryTaskId('consegna-vecchia'),
			projectPath: normalizeProjectPath(projectPath).toLowerCase(),
			prompt: 'gia consegnato',
			images: [],
			position: 0,
			createdAt: 100,
			updatedAt: 100,
			status: 'queued',
			deliveryId: 'consegna-vecchia'
		};
		// La 1.10.0 non scrive il blocco `receipts`: il file e' un array semplice.
		ipc.files.set(projectPath, JSON.stringify([legacyTask]));
		const restore = installFakeTauri(ipc);
		try {
			const result = await taskStore.deliverQueuedTask({
				projectPath,
				deliveryId: 'consegna-vecchia',
				prompt: 'gia consegnato'
			});
			assert.equal(result.created, false, 'il task consegnato non si duplica');
			assert.equal(taskStore.tasksFor(projectPath).length, 1);
			const written = parseProjectTaskFile(ipc.writes.at(-1)!, projectPath);
			assert.equal(written.tasks.length, 1);
			assert.equal(written.receipts['consegna-vecchia']?.taskId, result.taskId);
		} finally {
			restore();
		}
	});
});

describe('T11-Q4: si timbra solo il gruppo che cambia davvero', () => {
	it('offline il telefono cambia il modello e il PC il testo: alla fusione restano entrambe', () => {
		const task: StudioTask = {
			id: 't-fusione',
			projectPath: 'c:/progetti/fusione',
			prompt: 'testo originale',
			images: [],
			options: { modelSelector: 'modello-iniziale' },
			position: 0,
			createdAt: 100,
			updatedAt: 100,
			status: 'queued'
		};
		initializeTaskFields(task, 100);
		taskStore.tasks = [task];

		// Il telefono (un'altra copia) cambia il modello a 200.
		const phone = structuredClone(task);
		phone.options = { modelSelector: 'scelto-dal-telefono' };
		stampTaskFields(phone, ['options'], 200);

		// Il PC corregge il testo passando anche immagini e opzioni, com'e'
		// l'editor: identiche, quindi non devono essere timbrate.
		taskStore.updateTask(task.id, 'testo corretto sul PC', [...(task.images ?? [])], { ...(task.options ?? {}) });
		const pc = taskStore.taskById(task.id)!;
		assert.equal(taskFieldVersion(pc, 'options'), 100, 'le opzioni non toccate restano ferme');
		assert.ok(taskFieldVersion(pc, 'content') > 200, 'il testo corretto vince');

		const merged = mergeQueues([pc], [phone], {}, STUDIO_TASK_FIELD_SPEC).tasks[0]!;
		assert.equal(merged.prompt, 'testo corretto sul PC');
		assert.equal(merged.options?.modelSelector, 'scelto-dal-telefono');
	});
});

describe('F11-Q1: la consegna in ritardo non timbra i task decisi dall host', () => {
	it('un task gia fermato dall host conserva la sua scelta nella consegna', async () => {
		const ipc = fakeTauri();
		const restore = installFakeTauri(ipc);
		const projectPath = 'C:/progetti/omp-remoto-ritardo';
		const key = normalizeProjectPath(projectPath).toLowerCase();
		const savedProjects = projectStore.projects;
		const savedTasks = taskStore.tasks;
		const sent: Array<{ tasks: StudioTask[] }> = [];
		let online = false;
		projectStore.projects = [{
			id: 'remote' as never,
			machineId: 'pc-1',
			canonicalProjectPath: normalizeProjectPath(projectPath),
			hostProjectId: 'host-remote'
		} as never];
		taskStore.setRemoteQueueBridge({
			online: () => online,
			send: async (_machine, _hostPath, payload) => {
				sent.push(JSON.parse(payload));
			}
		});
		try {
			// L'host ha gia' fermato A sulla sua programmazione (scelta sua).
			const hostA: StudioTask = {
				id: 'a',
				projectPath: key,
				prompt: 'A',
				images: [],
				position: 0,
				createdAt: 100,
				updatedAt: 500,
				status: 'queued',
				schedule: { kind: 'at', notBefore: 400, missed: true }
			};
			initializeTaskFields(hostA, 100);
			stampTaskFields(hostA, ['schedule'], 500);
			const hostB: StudioTask = {
				id: 'b',
				projectPath: key,
				prompt: 'B',
				images: [],
				position: 1,
				createdAt: 100,
				updatedAt: 100,
				status: 'queued',
				schedule: { kind: 'at', notBefore: 400 }
			};
			initializeTaskFields(hostB, 100);
			taskStore.applyHostQueues('pc-1', [{ key, hostPath: projectPath, tasks: [hostA, hostB] }]);

			// Offline: l'orario scelto qui per B e' passato prima della consegna.
			taskStore.setSchedule('b', {
				kind: 'at',
				origin: 'user',
				setAt: Date.now() - 7_200_000,
				notBefore: Date.now() - 3_600_000
			});
			await taskStore.saveProjectImmediate(projectPath);
			assert.equal(sent.length, 0, 'spenta: niente consegnato');

			// L'host torna raggiungibile: parte la consegna del solo B cambiato.
			online = true;
			await taskStore.saveProjectImmediate(projectPath);
			const delivered = sent.at(-1)?.tasks ?? [];
			const a = delivered.find((task) => task.id === 'a');
			const b = delivered.find((task) => task.id === 'b');
			assert.equal(a?.schedule?.missed, true, 'A resta fermo com era');
			assert.equal(
				a?.fieldVersions?.schedule,
				500,
				'il task non toccato qui non guadagna un timbro che batte la scelta dell host'
			);
			assert.equal(b?.schedule?.missed, true, 'B, programmato qui in ritardo, viaggia gia fermo');
			assert.ok(
				(b?.fieldVersions?.schedule ?? 0) > 500,
				'la marca di B viaggia con la programmazione, o l host la scarterebbe'
			);
		} finally {
			taskStore.setRemoteQueueBridge(null);
			taskStore.tasks = savedTasks;
			projectStore.projects = savedProjects;
			restore();
		}
	});
});

describe('R-MI-15: il riepilogo ripetuto non rispedisce la stessa coda', () => {
	it('lo stesso contenuto gia consegnato non riparte, ma dopo un errore si ritenta', async () => {
		const ipc = fakeTauri();
		const restore = installFakeTauri(ipc);
		const projectPath = 'C:/progetti/omp-riepilogo';
		const key = normalizeProjectPath(projectPath).toLowerCase();
		const savedProjects = projectStore.projects;
		const savedTasks = taskStore.tasks;
		const sent: string[] = [];
		let failNext = false;
		projectStore.projects = [{
			id: 'remote' as never,
			machineId: 'pc-1',
			canonicalProjectPath: normalizeProjectPath(projectPath),
			hostProjectId: 'host-riepilogo'
		} as never];
		taskStore.setRemoteQueueBridge({
			online: () => true,
			send: async (_machine, hostPath, payload) => {
				if (failNext) {
					failNext = false;
					throw new Error('rete assente');
				}
				// Il ponte e' uno solo: le altre code rimaste dallo store
				// condiviso non contano per questa prova.
				if (hostPath === projectPath) sent.push(payload);
			}
		});
		try {
			const host: StudioTask = {
				id: 'a',
				projectPath: key,
				prompt: 'A',
				images: [],
				position: 0,
				createdAt: 100,
				updatedAt: 100,
				status: 'queued'
			};
			initializeTaskFields(host, 100);
			taskStore.applyHostQueues('pc-1', [{ key, hostPath: projectPath, tasks: [host] }]);
			await new Promise((resolve) => setTimeout(resolve, 0));
			assert.equal(sent.length, 0, 'nessuna modifica qui: nulla da consegnare');

			// Modifica locale: la coda parte.
			taskStore.setSchedule('a', {
				kind: 'at',
				origin: 'user',
				setAt: Date.now(),
				notBefore: Date.now() + 3_600_000
			});
			await taskStore.saveProjectImmediate(projectPath);
			await new Promise((resolve) => setTimeout(resolve, 0));
			assert.equal(sent.length, 1, 'la modifica locale e stata consegnata');

			// L'host ripubblica lo stato senza la modifica: il contenuto da
			// mandare e identico all'ultimo consegnato, non si rispedisce.
			taskStore.applyHostQueues('pc-1', [{ key, hostPath: projectPath, tasks: [host] }]);
			await new Promise((resolve) => setTimeout(resolve, 0));
			assert.equal(sent.length, 1, 'contenuto identico: nessuna nuova consegna');

			// Rete giu': il tentativo fallisce.
			failNext = true;
			taskStore.setSchedule('a', {
				kind: 'at',
				origin: 'user',
				setAt: Date.now(),
				notBefore: Date.now() + 7_200_000
			});
			await taskStore.saveProjectImmediate(projectPath);
			await new Promise((resolve) => setTimeout(resolve, 0));
			assert.equal(sent.length, 1, 'fallita: nessun invio riuscito');

			// Al ritorno in linea la coda riparte: un tentativo fallito non vale
			// come consegna.
			taskStore.resumeRemoteQueues('pc-1');
			await new Promise((resolve) => setTimeout(resolve, 0));
			assert.equal(sent.length, 2, 'dopo l errore la coda si rimanda');
		} finally {
			taskStore.setRemoteQueueBridge(null);
			taskStore.tasks = savedTasks;
			projectStore.projects = savedProjects;
			restore();
		}
	});
});
