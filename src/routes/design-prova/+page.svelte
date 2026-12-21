<!--
  Pagina di prova di Studio Design (solo `npm run dev`).

  Mostra la superficie vera (DesignSurface) su un archivio in memoria costruito
  con i prototipi di test/fixtures/design: tre versioni di un design (la 5D
  come livelli, poi con la 5D interattiva, poi con due prototipi piccoli) e un
  secondo design. Serve a provare tela, versioni e confronto nel browser, dove
  i comandi Tauri non ci sono. Nella build di produzione le fixture non
  vengono incluse e la pagina lo dice.
-->
<script lang="ts">
	import DesignSurface from '#lib/design/DesignSurface.svelte';
	import { importPrototype, newDesign, pageRootId, writeHtml } from '#lib/design/document.ts';
	import { designFiles } from '#lib/design/folder.ts';
	import type { PaperDocument } from '#lib/design/core.ts';
	import type { DesignStorage, DesignVersion } from '#lib/design/archive.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { provideProjectBackendInstance, type ProjectBackend } from '#lib/backend/projectScope.ts';

	// In produzione `import.meta.env.DEV` e' falso: il glob diventa `{}` e le fixture non entrano nel bundle.
	const fixtures: Record<string, () => Promise<string>> = import.meta.env.DEV
		? import.meta.glob<string>('../../../test/fixtures/design/*.html', { query: '?raw', import: 'default' })
		: {};

	interface Entry {
		name: string;
		versions: Array<DesignVersion & { doc: PaperDocument }>;
	}

	const archive = new Map<string, Entry>();
	let storage: DesignStorage = { mode: 'studio' };
	let ready = $state(false);
	let error = $state<string | null>(null);

	function version(entry: Entry, subject: string, doc: PaperDocument, minutesAgo: number) {
		const hash = `${archive.size}${entry.versions.length}`.padEnd(40, 'a');
		entry.versions.unshift({
			hash,
			short: hash.slice(0, 7),
			subject,
			date: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
			tool: 'write_html',
			sessionId: 'prova',
			toolCallId: null,
			doc
		});
	}

	async function build() {
		const load = (name: string) => fixtures[`../../../test/fixtures/design/${name}`]!();
		const [questionario, raw, rings, buttons] = await Promise.all(
			['ask-studio-v5d.questionario.html', 'ask-studio-v5d.html', 'anelli-stato.html', 'button-variants.html'].map(load)
		);
		const ask: Entry = { name: 'Ask 5D', versions: [] };
		archive.set('ask-5d', ask);
		let doc = importPrototype(newDesign('Ask 5D'), questionario!, { name: '5D · tela (livelli)', width: 1365, height: 768 }).doc;
		version(ask, 'Wrote “5D · tela”', doc, 30);
		doc = writeHtml(doc, {
			targetNodeId: pageRootId(doc),
			mode: 'insert-children',
			html: `<x-embed layer-name="5D · prova (originale)" style="width:744px;height:768px">${raw}</x-embed>`
		}).doc;
		version(ask, 'Wrote “5D · prova”', doc, 12);
		doc = importPrototype(doc, rings!, { name: 'Anelli di stato', width: 520, height: 360 }).doc;
		doc = importPrototype(doc, buttons!, { name: 'Varianti pulsanti', width: 640, height: 420 }).doc;
		version(ask, 'Wrote “Anelli e pulsanti”', doc, 2);
		const solo: Entry = { name: 'Pulsanti', versions: [] };
		archive.set('pulsanti', solo);
		version(solo, 'Created “Pulsanti”', importPrototype(newDesign('Pulsanti'), buttons!, { name: 'Varianti', width: 640, height: 420 }).doc, 40);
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
						designs: [...archive].map(([id, e]) => ({ id, name: e.name, tip: e.versions[0]!.hash, updated: e.versions[0]!.date, subject: e.versions[0]!.subject }))
					} as T;
				case 'design_history':
					return (entry?.versions.map(({ doc: _doc, ...v }) => v) ?? []) as T;
				case 'design_files': {
					const picked = args.rev ? entry?.versions.find((v) => v.hash === args.rev) : entry?.versions[0];
					if (!picked) throw new Error('version not found');
					return Object.fromEntries(designFiles(picked.doc)) as T;
				}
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
		<DesignSurface projectPath="/prova" detached onClose={() => {}} />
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

	.empty {
		padding: var(--space-4);
		color: var(--ink-muted);
	}
</style>
