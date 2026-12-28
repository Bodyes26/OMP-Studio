<!--
  Pagina di prova di Studio Design (solo `npm run dev`).

  Mostra la superficie vera (DesignSurface) su un archivio in memoria costruito
  con i prototipi di test/fixtures/design: la 5D come livelli, poi interattiva,
  poi una versione con opzioni, varianti e tavole chiaro/scuro, con la sua
  specifica. `?dal-vivo` aggiunge una versione nuova dopo qualche secondo. Serve
  a provare griglia, versioni, confronto e opzioni nel browser, dove i comandi
  Tauri non ci sono. Nella build di produzione le fixture non vengono incluse e
  la pagina lo dice.
-->
<script lang="ts">
	import DesignSurface from '#lib/design/DesignSurface.svelte';
	import { boardContent, importPrototype, newDesign, pageFrames, putBoard } from '#lib/design/document.ts';
	import { BOARDS_FILE, boardsText, type BoardsMeta } from '#lib/design/boards.ts';
	import type { DesignEvent, DesignSave } from '#lib/design/rounds.ts';
	import { mergeRows, SPEC_FILE, specText } from '#lib/design/spec.ts';
	import { designFiles } from '#lib/design/folder.ts';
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

	async function build() {
		const load = (name: string) => fixtures[`../../../test/fixtures/design/${name}`]!();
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
						working: [],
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
		<DesignSurface projectPath="/prova" sessionId="prova" detached onToChat={(text) => void (sent = text)} onOpenChat={(id, prompt) => void (sent = `${id}: ${prompt}`)} />
		{#if sent}<pre class="sent" data-testid="composer">{sent}</pre>{/if}
	{:else}
		<p class="empty">{error ?? 'Importazione dei prototipi…'}</p>
	{/if}
</main>

<style>
	.design-prova {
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
