<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconClose } from '#lib/icons.ts';
	import { matchBands } from '#lib/matchBands.ts';
	import { phraseHits } from '#lib/textHits.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { ompChangelogStore } from '#lib/stores/ompChangelog.svelte.ts';
	import { ompVersionStore } from '#lib/stores/ompVersion.svelte.ts';
	import { settingsStore, type SettingsSection } from '#lib/stores/settings.svelte.ts';
	import { studioUpdaterStore, formatVersion } from '#lib/stores/studioUpdater.svelte.ts';
	import { updateCenter, type UpdateProduct } from '#lib/stores/updateCenter.svelte.ts';
	import { updateNews } from '#lib/stores/updateNews.svelte.ts';
	import type { ChangeKind, ChangelogEntry, ShowTarget } from '#lib/updates/changelog.ts';
	import StoneCanvas from './StoneCanvas.svelte';

	/** Le non lette al momento dell'apertura: segnarle come lette non svuota l'elenco. */
	const unread = untrack(() => updateNews.studioUnread);
	const product = $derived(updateCenter.newsProduct);

	/** Novita' di una versione ancora da installare: le sue funzioni qui non ci sono. */
	const upcoming = $derived(product === 'studio'
		? updateCenter.studioChange !== null && updateNews.studioNext.length > 0
		: !updateCenter.ompFull && updateCenter.ompChange !== null && updateNews.ompNext.length > 0);
	const entries = $derived.by<ChangelogEntry[]>(() => {
		if (product === 'omp') return upcoming ? updateNews.ompNext : updateNews.ompInstalled(updateCenter.ompFull);
		if (upcoming) return updateNews.studioNext;
		return unread.length > 0 ? unread : updateNews.studioCurrent;
	});
	const version = $derived(product === 'studio'
		? (upcoming ? updateCenter.studioChange?.to : studioUpdaterStore.currentVersion)
		: (upcoming ? updateCenter.ompChange?.to : ompVersionStore.current));
	const digits = $derived(/^[\d.]+/.exec(formatVersion(version, { compact: true }))?.[0] ?? '');

	// Aprire l'elenco vale come lettura, ma solo di cio' che e' installato.
	$effect(() => {
		if (upcoming) return;
		const current = product;
		untrack(() => {
			if (current === 'studio') void updateNews.markRead();
			else if (ompChangelogStore.hasUnseenUpdate) void ompChangelogStore.markSeen();
		});
	});

	const kindLabel: Record<ChangeKind, () => string> = {
		added: () => m.updates_kind_added(),
		changed: () => m.updates_kind_changed(),
		fixed: () => m.updates_kind_fixed(),
		removed: () => m.updates_kind_removed(),
		breaking: () => m.updates_kind_breaking(),
		other: () => m.updates_kind_other()
	};
	const areaOf = (entry: ChangelogEntry) => entry.area ?? kindLabel[entry.kind]();

	let area = $state<string | null>(null);
	let query = $state('');
	const areas = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const entry of entries) counts.set(areaOf(entry), (counts.get(areaOf(entry)) ?? 0) + 1);
		return [...counts];
	});
	const visible = $derived.by(() => {
		const needle = query.trim().toLocaleLowerCase();
		return entries.filter((entry) =>
			(area === null || areaOf(entry) === area) &&
			(!needle || `${entry.title ?? ''} ${entry.text}`.toLocaleLowerCase().includes(needle)));
	});

	function select(next: UpdateProduct): void {
		area = null;
		updateCenter.showNews(next, next === 'omp' && updateCenter.ompFull);
	}

	function reveal(target: ShowTarget): void {
		updateCenter.close();
		if (target.section === 'models') modelSettingsStore.openModal((target.tab ?? 'roles') as Parameters<typeof modelSettingsStore.openModal>[0]);
		else settingsStore.openSection(target.section as SettingsSection);
	}

	/** Le immagini accompagnano solo le versioni stabili (AGG-005). */
	const imageBase = $derived(version && !version.includes('-') ? `https://raw.githubusercontent.com/Bodyes26/OMP-Studio/v${version}/` : null);
	let failedImages = $state<Record<string, true>>({});
</script>

<div class="layout">
	<div class="side">
		<!-- Oltre sette aree l'elenco passa sopra la pietra, che si fa da parte. -->
		<StoneCanvas state={{ layout: 'news', text: digits, from: digits, accent: true, fill: 0, dim: areas.length > 7 }} />
		<div class="tabs" role="tablist" aria-label={m.updates_news()}>
			{#each ['studio', 'omp'] as const as id (id)}
				<button type="button" role="tab" aria-selected={product === id} onclick={() => select(id)}>{id === 'studio' ? 'Studio' : 'omp'}</button>
			{/each}
		</div>
		<span class="sr-only">{product === 'studio' ? 'Studio' : 'omp'} {formatVersion(version, { compact: true })}</span>
		<div class="areas" role="group" aria-label={m.updates_areas()}>
			<button type="button" aria-pressed={area === null} onclick={() => (area = null)}>{m.updates_area_all()}<small>{entries.length}</small></button>
			{#each areas as [name, count] (name)}
				<button type="button" aria-pressed={area === name} onclick={() => (area = name)}>{name}<small>{count}</small></button>
			{/each}
		</div>
	</div>
	<div class="main">
		<input type="search" data-update-primary placeholder={m.updates_search()} aria-label={m.updates_search()} bind:value={query} />
		<button type="button" class="close ui-press" aria-label={m.common_close()} onclick={() => updateCenter.close()}><IconClose /></button>
		<div class="list">
			{#each visible as entry, index (`${entry.key}-${index}`)}
				<article>
					<div class="copy">
						{#if entry.title}<h3 use:matchBands={phraseHits(query, entry.title)}>{entry.title}</h3>{/if}
						<p>
							{#each entry.text.split('`') as part, partIndex (partIndex)}
								{#if partIndex % 2}<code use:matchBands={phraseHits(query, part)}>{part}</code>{:else}<span use:matchBands={phraseHits(query, part)}>{part}</span>{/if}
							{/each}
						</p>
					</div>
					{#if entry.show && !upcoming}
						{@const target = entry.show}
						<button type="button" class="show" onclick={() => reveal(target)}>{m.updates_show()} →</button>
					{/if}
					{#if entry.image && imageBase && !failedImages[entry.image]}
						{@const image = entry.image}
						<img src={imageBase + image} alt={entry.title ?? ''} loading="lazy" onerror={() => (failedImages[image] = true)} />
					{/if}
				</article>
			{:else}
				<p class="empty">{query ? m.updates_no_results() : m.updates_no_news()}</p>
			{/each}
		</div>
	</div>
</div>

<style>
	button { border: 0; background: none; padding: 0; font: inherit; color: inherit; cursor: pointer; }
	button:focus-visible { box-shadow: var(--focus-wash); }
	.layout { display: grid; grid-template-columns: 272px minmax(0, 1fr); height: 560px; min-height: 0; }
	.side { position: relative; border-right: 1px solid var(--line-strong); overflow: hidden; min-height: 0; }
	.tabs { position: absolute; left: 24px; top: 24px; display: flex; gap: 18px; }
	.tabs button { position: relative; padding: 6px 0; font: 500 12px/1.4 var(--font-mono); color: var(--ink-faint); }
	.tabs button:hover, .tabs button[aria-selected='true'] { color: var(--ink); }
	.tabs button[aria-selected='true']::after { content: ''; position: absolute; inset: auto 0 0; height: 2px; background: var(--brand-ink); }
	.areas { position: absolute; inset: 156px 0 0 24px; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; overflow-y: auto; padding: 2px 12px 20px 2px; scrollbar-width: thin; }
	.areas button { flex: none; padding: 3px 0; font-size: 14px; color: var(--ink-muted); }
	.areas button:hover { color: var(--ink); }
	.areas button[aria-pressed='true'] { color: var(--ink); font-weight: 600; }
	.areas small { margin-left: 8px; font: 450 11.5px/1 var(--font-mono); color: var(--ink-faint); }
	.main { position: relative; display: flex; flex-direction: column; min-height: 0; min-width: 0; }
	input { flex: none; height: 52px; padding: 0 56px 0 28px; border: 0; border-bottom: 1px solid var(--line); background: none; font: 450 14px/1 var(--font-ui); color: var(--ink); transition: border-color var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
	/* Il fuoco arriva da solo all'apertura: basta la riga sotto, come per le schede. */
	input:focus, input:focus-visible { outline: none; border-bottom-color: var(--brand-ink); box-shadow: inset 0 -1px 0 var(--brand-ink); }
	input::placeholder { color: var(--ink-faint); }
	.close { position: absolute; top: 12px; right: 12px; display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--radius-md); color: var(--ink-muted); --icon-size: 14px; }
	.close:hover { background: var(--bg-hover); color: var(--ink); }
	.list { overflow-y: auto; padding: 8px 28px 28px; overscroll-behavior: contain; }
	/* La storia completa di omp ha migliaia di voci: fuori vista non si dispongono. */
	article { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 24px; align-items: center; padding: 16px 0; border-bottom: 1px solid var(--line); content-visibility: auto; contain-intrinsic-size: auto 84px; }
	article:last-child { border: 0; }
	h3 { margin: 0 0 4px; font-size: 15px; font-weight: 600; line-height: 1.35; color: var(--ink); }
	p { margin: 0; max-width: 58ch; font-size: 13px; line-height: 1.5; color: var(--ink-muted); text-wrap: pretty; overflow-wrap: anywhere; }
	code { font-family: var(--font-mono); font-size: 0.92em; color: var(--ink); }
	.show { padding: 8px 0; font: 500 12px/1 var(--font-mono); color: var(--brand-ink); white-space: nowrap; }
	.show:hover { text-decoration: underline; text-underline-offset: 4px; }
	img { grid-column: 1 / -1; max-width: 100%; margin-top: 10px; border: 1px solid var(--line-strong); border-radius: var(--radius-sm); }
	.empty { padding: 24px 0; }
	.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

	@media (max-width: 700px) {
		.layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: 200px minmax(0, 1fr); }
		.side { border-right: 0; border-bottom: 1px solid var(--line-strong); }
		.areas { inset: auto 0 0 16px; flex-direction: row; gap: 14px; overflow: auto hidden; padding: 8px 12px; }
		.tabs { left: 16px; }
	}
</style>
