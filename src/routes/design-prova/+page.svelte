<!--
  Pagina di prova di Studio Design (solo `npm run dev`).

  Mostra la superficie vera (DesignSurface) su un archivio in memoria costruito
  con i prototipi di test/fixtures/design: la 5D come livelli, poi interattiva,
  poi una versione con opzioni, varianti e tavole chiaro/scuro, con la sua
  specifica. `?dal-vivo` aggiunge una versione nuova dopo qualche secondo.
  `?scavo` simula invece un turno che costruisce a parti e scrive una tavola in
  streaming (`?scavo=passi`: un passo per volta da `window.scavo`). Serve a
  provare la superficie nel browser, dove i comandi Tauri non ci sono. Nella
  build di produzione le fixture non vengono incluse e la pagina lo dice.
-->
<script lang="ts">
	import DesignSurface from '#lib/design/DesignSurface.svelte';
	import DesignDeck from '#lib/design/DesignDeck.svelte';
	import { boardContent, importPrototype, newDesign, pageFrames, putBoard } from '#lib/design/document.ts';
	import { BOARDS_FILE, boardsText, type BoardsMeta } from '#lib/design/boards.ts';
	import type { DesignEvent, DesignSave } from '#lib/design/rounds.ts';
	import { mergeRows, SPEC_FILE, specText } from '#lib/design/spec.ts';
	import { designFiles } from '#lib/design/folder.ts';
	import { liveBuilds } from '#lib/design/liveBuild.svelte.ts';
	import type { DesignOverview } from '#lib/design/archive.ts';
	import type { PaperDocument } from '#lib/design/core.ts';
	import type { BoardChanges, DesignStorage } from '#lib/design/archive.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { provideProjectBackendInstance, type ProjectBackend } from '#lib/backend/projectScope.ts';

	// In produzione `import.meta.env.DEV` e' falso: il glob diventa `{}` e le fixture non entrano nel bundle.
	const fixtures: Record<string, () => Promise<string>> = import.meta.env.DEV
		? import.meta.glob<string>('../../../test/fixtures/design/*.html', { query: '?raw', import: 'default' })
		: {};

	interface Stored extends DesignSave {
		doc: PaperDocument;
		meta: BoardsMeta;
		spec: string | null;
	}
	interface Entry {
		name: string;
		saves: Stored[];
	}

	const archive = new Map<string, Entry>();
	let storage: DesignStorage = { mode: 'studio' };
	let ready = $state(false);
	let error = $state<string | null>(null);
	let sent = $state('');
	let count = 0;
	let working: DesignOverview['working'] = [];
	let revision = $state(0);
	/** Design chiesto dalla scheda; null: il piu' recente. */
	let asked = $state<string | null>(null);
	let shownTab = $state(true);
	let project = $state('prova');
	let closed = $state<string[]>([]);
	if (import.meta.env.DEV && typeof window !== 'undefined') {
		Object.assign(window, {
			designProject: (id: string) => {
				closed = closed.filter((key) => key !== id);
				project = id;
			},
			designClose: (id: string) => (closed = [...closed, id])
		});
	}

	function save(entry: Entry, turn: string, title: string | null, doc: PaperDocument, minutesAgo: number, meta?: BoardsMeta, event: DesignEvent | null = null, spec?: string) {
		const hash = (++count).toString(16).padStart(40, 'a');
		const last = entry.saves[0];
		entry.saves.unshift({
			hash,
			short: hash.slice(-7),
			subject: title ?? turn,
			date: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
			sessionId: 'prova',
			toolCallId: null,
			turn,
			prompt: turn,
			title,
			dropped: null,
			event,
			doc,
			meta: meta ?? last?.meta ?? {},
			spec: spec ?? last?.spec ?? null
		});
		return hash;
	}

	const PROVA = `<!doctype html><html><head><style>body{margin:0;font:14px system-ui;background:#151820;color:#eee;padding:24px}body[data-tema=chiaro]{background:#fff;color:#111}label{display:block;margin:8px 0}.bar{border:1px solid #888;padding:12px;margin-top:16px}button[aria-pressed=true]{outline:2px solid #3af}</style></head><body>
<label><input type="checkbox" data-option="T1"> T1 Titolo compatto</label><label><input type="checkbox" data-option="T2"> T2 Barra ridotta</label>
<button data-option="tema" data-value="scuro">Scuro</button> <button data-option="tema" data-value="chiaro">Chiaro</button>
<p><input id="nota" placeholder="Scrivi qui"></p><div class="bar" id="out"></div>
<script>const draw=()=>{const o=studioOptions.get();document.body.dataset.tema=o.tema;out.textContent=(o.T1?'Titolo compatto':'Titolo intero')+' · '+(o.T2?'barra ridotta':'barra intera')};studioOptions.onChange(draw);draw()<\/script></body></html>`;

	const PARTS = [
		['testata', 'Testata', 'left:0;top:0;width:900px;height:56px', '<h1>Conversazioni</h1>'],
		['elenco', 'Elenco', 'left:0;top:56px;width:240px;height:584px', '<p>Rilascio 2.4</p><p>Disegno della barra</p><p>Prove su Windows</p><p>Note di lavoro</p>'],
		['messaggi', 'Messaggi', 'left:240px;top:56px;width:660px;height:440px', '<p class="bolla">Puoi preparare la nota di rilascio?</p><p class="bolla">Ecco la bozza: tre correzioni e una funzione nuova.</p><p class="bolla">Aggiungi anche il sito.</p>'],
		['composer', 'Composer', 'left:240px;top:496px;width:660px;height:104px', '<textarea placeholder="Scrivi un messaggio"></textarea> <button>Invia</button>'],
		['stato', 'Stato', 'left:240px;top:600px;width:660px;height:40px', '<small>Collegato · 2 agenti al lavoro</small>']
	] as const;

	const chat = (ready: readonly string[]) =>
		`<!doctype html><html><head><style>body{margin:0;width:900px;height:640px;position:relative;background:#161a22;color:#e8e8ea;font:14px system-ui}section{position:absolute;box-sizing:border-box;padding:10px 16px;border:1px solid #333a48;overflow:hidden}h1{margin:4px 0;font-size:18px}.bolla{padding:12px;border-radius:8px;background:#252b38}textarea{width:520px;height:64px}</style></head><body>${PARTS.map(([id, label, place, content]) => `<section style="${place}"><!--part:${id} ${label}-->${ready.includes(id) ? content : ''}<!--/part:${id}--></section>`).join('')}</body></html>`;

	const page = (title: string) =>
		`<!doctype html><html><head><style>body{margin:0;padding:24px;background:#10131a;color:#e8e8ea;font:15px system-ui}article{margin:12px 0;padding:14px;border-radius:8px;background:#232936}button{padding:8px 16px}</style></head><body><h2>${title}</h2>${[1, 2, 3, 4, 5].map((n) => `<article><strong>Voce ${n}</strong><p>Una riga di spiegazione abbastanza lunga da andare a capo nella tavola.</p></article>`).join('')}<button>Conferma</button></body></html>`;

	/** Il turno simulato: ogni passo e' cio' che farebbe l'agente. */
	function scavoSteps(entry: Entry): Record<string, () => void> {
		let doc = entry.saves[0]!.doc;
		const ready: string[] = [];
		const publish = (name: string, html: string, width: number, height: number) => {
			working = [{ designId: 'scavo', sessionId: 'prova', turn: 'scavo' }];
			doc = putBoard(doc, { name, html, width, height, interactive: true }).doc;
			save(entry, 'scavo', 'Chat a parti', doc, 0);
			liveBuilds.set('prova', null);
			revision++;
		};
		const fill = (...ids: string[]) => () => {
			ready.push(...ids);
			publish('Chat', chat(ready), 900, 640);
		};
		const write = (name: string, share: number, phase: 'writing' | 'saving' = 'writing') => () => {
			const html = page(name);
			liveBuilds.set('prova', {
				projectKey: 'prova',
				machine: LOCAL_MACHINE,
				sessionId: 'prova',
				toolCallId: name,
				tool: 'publish_boards',
				phase,
				fileId: 'scavo',
				name: null,
				title: null,
				sharedCss: null,
				boards: [{ id: null, name, html: html.slice(0, Math.round(html.length * share)), width: 420, height: 640, interactive: true, shared: null, complete: share === 1 }]
			});
		};
		return {
			scheletro: fill(),
			messaggi: fill('messaggi'),
			testataElenco: fill('testata', 'elenco'),
			stile: write('Dettaglio', 0.12),
			meta: write('Dettaglio', 0.55),
			intera: write('Dettaglio', 1, 'saving'),
			salvata: () => publish('Dettaglio', page('Dettaglio'), 420, 640),
			altra: write('Impostazioni', 0.6),
			interrotta: () => liveBuilds.set('prova', null),
			composer: fill('composer'),
			stato: fill('stato'),
			fine: () => {
				working = [];
				revision++;
			}
		};
	}

	async function build() {
		const load = (name: string) => fixtures[`../../../test/fixtures/design/${name}`]!();
		if (new URLSearchParams(location.search).has('nuovo')) {
			// SD-040: un design che nell'archivio non c'e' ancora, scritto e poi salvato.
			const html = page('Bozza');
			const write = (share: number, phase: 'writing' | 'saving' = 'writing') =>
				liveBuilds.set('prova', {
					projectKey: 'prova',
					machine: LOCAL_MACHINE,
					sessionId: 'prova',
					toolCallId: 'nuovo',
					tool: 'publish_boards',
					phase,
					fileId: null,
					name: 'Idea nuova',
					title: null,
					sharedCss: null,
					boards: [{ id: null, name: 'Bozza', html: html.slice(0, Math.round(html.length * share)), width: 420, height: 640, interactive: true, shared: null, complete: share === 1 }]
				});
			Object.assign(window, {
				nuovo: {
					meta: () => write(0.6),
					intera: () => write(1, 'saving'),
					salvata: () => {
						const entry: Entry = { name: 'Idea nuova', saves: [] };
						archive.set('idea-nuova', entry);
						save(entry, 'nuovo', 'Prima bozza', putBoard(newDesign('Idea nuova'), { name: 'Bozza', html, width: 420, height: 640, interactive: true }).doc, 0);
						liveBuilds.set('prova', null);
					},
					interrotta: () => liveBuilds.set('prova', null)
				}
			});
			asked = 'idea-nuova';
			ready = true;
			return;
		}
		const mode = new URLSearchParams(location.search).get('scavo');
		if (mode !== null) {
			const entry: Entry = { name: 'Scavo', saves: [] };
			archive.set('scavo', entry);
			const first = importPrototype(newDesign('Scavo'), await load('button-variants.html'), { name: 'Pulsanti', width: 640, height: 420 }).doc;
			save(entry, 'prima', 'Prima proposta', first, 40);
			const steps = scavoSteps(entry);
			Object.assign(window, { scavo: steps, scavoScheda: (shown: boolean) => (shownTab = shown) });
			ready = true;
			if (mode !== 'passi') Object.values(steps).forEach((step, index) => setTimeout(step, 1500 * (index + 1)));
			return;
		}
		const [questionario, raw, rings, buttons] = await Promise.all(
			['ask-studio-v5d.questionario.html', 'ask-studio-v5d.html', 'anelli-stato.html', 'button-variants.html'].map(load)
		);
		const ask: Entry = { name: 'Ask 5D', saves: [] };
		archive.set('ask-5d', ask);
		let doc = importPrototype(newDesign('Ask 5D'), questionario!, { name: '5D · tela (livelli)', width: 1365, height: 768 }).doc;
		save(ask, 'Fammi la 5D', null, doc, 90);
		const first = save(ask, 'Fammi la 5D', 'Prima proposta', doc, 88);
		doc = putBoard(doc, { name: '5D · prova', html: raw!, width: 744, height: 768, interactive: true }).doc;
		save(ask, 'Rendila provabile', 'Questionario interattivo', doc, 30);
		save(ask, 'evento', null, doc, 29, undefined, { kind: 'approve', rev: first });
		const add = (name: string, html: string, width: number, height: number, interactive = false) => {
			const put = putBoard(doc, { name, html, width, height, interactive });
			doc = put.doc;
			return put.id;
		};
		const meta: BoardsMeta = {
			[add('Composer', PROVA, 640, 360, true)]: {
				options: [
					{ id: 'T1', label: 'Titolo compatto', type: 'toggle', value: true },
					{ id: 'T2', label: 'Barra ridotta', type: 'toggle', value: false },
					{ id: 'tema', label: 'Tema', type: 'choice', value: 'scuro', choices: [{ value: 'scuro', label: 'Scuro' }, { value: 'chiaro', label: 'Chiaro' }] }
				]
			}
		};
		for (const [name, note] of [['A · Compatta', 'Più messaggi a schermo.'], ['B · Ariosa', 'Più facile da scansionare.'], ['C · Mista', 'Compatta solo con molti risultati.']] as const) {
			meta[add(name, buttons!, 640, 420)] = { group: 'varianti', note };
		}
		for (const name of ['Anelli · scuro', 'Pulsanti · scuro', 'Anelli · chiaro', 'Pulsanti · chiaro']) add(name, name.startsWith('Anelli') ? rings! : buttons!, 520, 360);
		const third = save(ask, 'Aggiungi varianti', 'Varianti e opzioni', doc, 2, meta);
		const rows = mergeRows([], [
			{ kind: 'size', text: 'Opzioni da 44 px', board: 'Composer' },
			{ kind: 'shortcut', text: 'Tasti 1–9 visibili accanto alle opzioni', board: '5D · prova' },
			{ kind: 'text', text: 'Numero della domanda nella testata' }
		]);
		rows[0] = { ...rows[0]!, status: 'met', evidence: 'AskCard.svelte:210' };
		save(ask, 'evento', null, doc, 1, undefined, { kind: 'spec', rev: third }, specText({ rev: third, confirmed: false, rows }));
		const solo: Entry = { name: 'Pulsanti', saves: [] };
		archive.set('pulsanti', solo);
		save(solo, 'Pulsanti', 'Prima proposta', importPrototype(newDesign('Pulsanti'), buttons!, { name: 'Varianti', width: 640, height: 420 }).doc, 400);
		if (new URLSearchParams(location.search).has('dal-vivo')) {
			setTimeout(() => {
				add('Composer', PROVA.replace('T2 Barra ridotta', 'T2 Barra molto ridotta'), 640, 360, true);
				save(ask, 'Barra più piccola', 'Barra più piccola', doc, 0, meta);
			}, 6000);
		}
		ready = true;
	}

	/** I comandi di src-tauri/src/design.rs, risolti sull'archivio in memoria. */
	const backend: ProjectBackend = {
		machine: LOCAL_MACHINE,
		async invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
			const entry = archive.get(String(args.designId ?? ''));
			switch (command) {
				case 'design_overview':
					return {
						storage,
						busy: [],
						working,
						designs: [...archive].map(([id, e]) => ({ id, name: e.name, tip: e.saves[0]!.hash, updated: e.saves[0]!.date, subject: e.saves[0]!.subject }))
					} as T;
				case 'design_history':
					return (entry?.saves.map(({ doc: _doc, meta: _meta, spec: _spec, ...v }) => v) ?? []) as T;
				case 'design_files': {
					const picked = args.rev ? entry?.saves.find((v) => v.hash === args.rev) : entry?.saves[0];
					if (!picked) throw new Error('version not found');
					const boards = boardsText(picked.meta, () => true);
					return { ...Object.fromEntries(designFiles(picked.doc)), ...(boards ? { [BOARDS_FILE]: boards } : {}), ...(picked.spec ? { [SPEC_FILE]: picked.spec } : {}) } as T;
				}
				case 'design_changes':
					return (args.pairs as Array<{ base: string | null; rev: string }>).map(({ base, rev }): BoardChanges => {
						const after = entry!.saves.find((v) => v.hash === rev)!.doc;
						const before = entry!.saves.find((v) => v.hash === base)?.doc;
						const old = before ? pageFrames(before) : [];
						const now = pageFrames(after);
						return {
							added: now.filter((f) => !old.some((o) => o.id === f.id)).map((f) => f.name),
							removed: old.filter((o) => !now.some((f) => f.id === o.id)).map((o) => o.name),
							changed: now.filter((f) => old.some((o) => o.id === f.id) && boardContent(before!, f.id) !== boardContent(after, f.id)).map((f) => f.name)
						};
					}) as T;
				case 'design_mark':
					return save(entry!, 'evento', null, entry!.saves[0]!.doc, 0, undefined, args.event as DesignEvent, (args.spec as string | null) ?? undefined) as T;
				case 'design_storage_set':
					storage = args.mode === 'project' ? { mode: 'project', folder: String(args.folder ?? '') } : { mode: 'studio' };
					return storage as T;
				default:
					throw new Error(`${command} non disponibile nella pagina di prova`);
			}
		},
		listen: () => Promise.resolve(() => {}),
		listenResync: () => Promise.resolve(() => {})
	} as ProjectBackend;
	provideProjectBackendInstance(backend);

	$effect(() => {
		if (!import.meta.env.DEV) {
			error = 'La pagina di prova esiste solo con `npm run dev`.';
			return;
		}
		build().catch((e: unknown) => (error = e instanceof Error ? e.message : String(e)));
	});
</script>

<svelte:head><title>Studio Design · prova</title></svelte:head>

<main class="design-prova">
	{#if ready}
		<DesignDeck current={shownTab ? { key: project } : null} resolve={(entry) => closed.includes(entry.key) ? null : entry.key}>
			{#snippet children(id, shown)}
				<DesignSurface projectPath={'/' + id} projectId={id} sessionId="prova" designId={asked} onAbandoned={() => (sent = 'scheda chiusa')} {revision} active={shown} detached onToChat={(text) => void (sent = text)} onOpenChat={(id, prompt) => void (sent = `${id}: ${prompt}`)} />
			{/snippet}
		</DesignDeck>
		{#if sent}<pre class="sent" data-testid="composer">{sent}</pre>{/if}
	{:else}
		<p class="empty">{error ?? 'Importazione dei prototipi…'}</p>
	{/if}
</main>

<style>
	.design-prova {
		position: relative;
		height: 100vh;
		background: var(--bg-sunken);
		color: var(--ink);
		font-family: var(--font-ui);
	}

	.sent {
		position: fixed;
		right: 16px;
		bottom: 16px;
		max-width: 60ch;
		margin: 0;
		padding: var(--space-3);
		border: 1px solid var(--line);
		background: var(--bg-raised);
		font-size: var(--text-caption);
		white-space: pre-wrap;
	}

	.empty {
		padding: var(--space-4);
		color: var(--ink-muted);
	}
</style>
