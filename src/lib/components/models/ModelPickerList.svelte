<script lang="ts" generics="T extends SharedModelItem = SharedModelItem">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconRoleSlow, IconRoleVision, IconSearch, IconClose, IconHistory } from '#lib/icons.ts';
	import ProviderLogo from './ProviderLogo.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { rowFold } from '#lib/agent/motion.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { matchBands } from '#lib/matchBands.ts';
	import { looseHits } from '#lib/textHits.ts';
	import {
		type SharedModelItem,
		getEffectiveProvider,
		getEffectiveSelector,
		isSameModel,
		modelSupportsVision,
		modelSupportsReasoning,
		thinkingTitle,
		formatContextTokens,
		filterAndGroupModels
	} from './modelPicker';
	import { isFreeModel, priceLabel, selectableModels, type ModelFilters } from './picker/pickerModels.ts';
	import { recentModelsStore, resolveRecentModels } from './recentModels.svelte';

	/**
	 * L'unico elenco in cui si sceglie un modello (GRA-023): provider a sinistra,
	 * modelli a destra. Senza ricerca mostra un gruppo per volta, con la ricerca
	 * tutti quelli che hanno risultati. L'altezza resta ferma mentre si scrive;
	 * chi lo ospita in uno spazio suo la cambia con `--picker-height`.
	 */
	let {
		catalog = [],
		value = '',
		placeholder = m.models_picker_search_placeholder(),
		autoFocus = true,
		loading = false,
		hidden = [],
		exhausted,
		filters = false,
		onSelect,
		onClose
	} = $props<{
		catalog: T[];
		value?: string;
		placeholder?: string;
		autoFocus?: boolean;
		/** L'elenco e' stato chiesto e non e' ancora arrivato (TM-6). */
		loading?: boolean;
		/** Modelli nascosti dalle Impostazioni: restano solo se in uso. */
		hidden?: readonly string[];
		/** Provider con la quota finita. */
		exhausted?: ReadonlySet<string>;
		/** Filtri e prezzi: nei selettori grandi, non in quelli della barra. */
		filters?: boolean;
		onSelect?: (selector: string, model: T) => void;
		onClose?: () => void;
	}>();

	interface Section {
		key: string;
		label: string;
		/** `null` per i Recenti, che non sono un provider. */
		provider: string | null;
		models: T[];
	}
	type Entry =
		| { id: string; section: Section; model?: undefined }
		| { id: string; section: Section; model: T };

	const RECENT = ':recent';
	/** Oltre questa soglia le righe compaiono subito: animarne centinaia farebbe scattare la digitazione. */
	const ANIMATED_ROWS = 80;
	/** Righe montate per volta: un catalogo ne ha centinaia e ogni lettera le ripasserebbe tutte. */
	const PAGE = 100;

	const uid = $props.id();
	let searchQuery = $state('');
	let chosenTab = $state<string | null>(null);
	let tabEpoch = $state(0);
	let activeId = $state<string | null>(null);
	let mounted = $state(PAGE);
	let searchInputEl = $state<HTMLInputElement | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);
	let railEl = $state<HTMLDivElement | null>(null);

	// L'ordine dei Recenti e' quello di quando il selettore si apre: sul telefono
	// resta aperto dopo la scelta e la riga toccata non deve scappare in cima.
	let recentSelectors = $state.raw(recentModelsStore.selectors);
	$effect(() => {
		if (value && recentSelectors.length === 0) {
			recentModelsStore.record(value);
			recentSelectors = recentModelsStore.selectors;
		}
	});

	$effect(() => {
		if (autoFocus) {
			const timer = setTimeout(() => searchInputEl?.focus(), 40);
			return () => clearTimeout(timer);
		}
		// Sul telefono il fuoco va all'elenco: `MenuButton` lo darebbe al primo
		// campo, aprendo la tastiera sopra il pannello.
		const frame = requestAnimationFrame(() => listEl?.focus({ preventScroll: true }));
		return () => cancelAnimationFrame(frame);
	});

	const q = $derived(searchQuery.trim());

	let filter = $state<ModelFilters>({ free: false, vision: false, reasoning: false });
	const FILTERS: { id: keyof ModelFilters; label: () => string }[] = [
		{ id: 'free', label: () => m.catalog_tab_filter_free() },
		{ id: 'vision', label: () => m.catalog_tab_filter_vision() },
		{ id: 'reasoning', label: () => m.catalog_tab_filter_reasoning() }
	];
	const items = $derived.by(() => {
		const usable = selectableModels<T>(catalog, hidden, value);
		if (!filter.free && !filter.vision && !filter.reasoning) return usable;
		return usable.filter((model) =>
			(!filter.free || isFreeModel(model)) &&
			(!filter.vision || modelSupportsVision(model)) &&
			(!filter.reasoning || modelSupportsReasoning(model)));
	});

	function toggleFilter(id: keyof ModelFilters) {
		filter[id] = !filter[id];
		queryChanged();
	}

	function toSections(recent: T[], groups: Array<[string, T[]]>): Section[] {
		const providers = groups.map(([provider, models]) => ({ key: provider, label: provider, provider, models }));
		return recent.length === 0
			? providers
			: [{ key: RECENT, label: m.chat_v2_composer_model_recent(), provider: null, models: recent }, ...providers];
	}

	const recentModels = $derived(resolveRecentModels<T>(items, recentSelectors));
	const sections = $derived(toSections(recentModels, filterAndGroupModels<T>(items, '').groupedModels));

	// Un modello recente che corrisponde compare solo fra i Recenti, non anche sotto il suo provider.
	const matches = $derived.by(() => {
		if (!q) return [];
		const recent = filterAndGroupModels<T>(recentModels, q).visibleModels;
		const ordered = recentModels.filter((model) => recent.includes(model));
		const others = items.filter((model: T) => !ordered.some((seen) => isSameModel(seen, model)));
		return toSections(ordered, filterAndGroupModels<T>(others, q).groupedModels);
	});

	const currentModel = $derived(items.find(isSelected));
	const currentProvider = $derived(currentModel ? getEffectiveProvider(currentModel) : null);
	const activeTab = $derived(
		(sections.find((section) => section.key === chosenTab) ??
			(sections[0]?.key === RECENT
				? sections[0]
				: sections.find((section) => section.key === currentProvider) ?? sections[0]))?.key
	);
	const activeTabIndex = $derived(sections.findIndex((section) => section.key === activeTab));

	const shown = $derived(q ? matches : sections.filter((section) => section.key === activeTab));
	const matchedKeys = $derived(new Set(matches.map((section) => section.key)));
	const allEntries = $derived(
		shown.flatMap((section): Entry[] => [
			{ id: `head:${section.key}`, section },
			...section.models.map((model) => ({ id: `${section.key}/${getEffectiveSelector(model)}`, section, model }))
		])
	);
	const resultCount = $derived(shown.reduce((total, section) => total + section.models.length, 0));
	const entries = $derived.by(() => {
		// Il gruppo si apre sulla riga in uso: deve esserci anche se sta oltre la prima pagina.
		const current = q ? -1 : allEntries.findIndex((entry) => entry.model !== undefined && isSelected(entry.model));
		return allEntries.slice(0, Math.max(mounted, current + PAGE / 2));
	});
	const options = $derived(entries.filter((entry) => entry.model !== undefined));
	const activeIndex = $derived.by(() => {
		const chosen = options.findIndex((entry) => entry.id === activeId);
		if (chosen !== -1) return chosen;
		// All'apertura si parte dal modello in uso, durante la ricerca dal primo risultato.
		return q ? 0 : Math.max(0, options.findIndex((entry) => isSelected(entry.model!)));
	});
	const activeOption = $derived(options[activeIndex]);
	const animated = $derived(entries.length <= ANIMATED_ROWS);

	const optionIndexes = $derived(new Map(options.map((entry, index) => [entry.id, index])));
	const optionDomId = (id: string) => `${uid}-${optionIndexes.get(id)}`;

	function revealActive() {
		void tick().then(() => {
			listEl?.querySelector<HTMLElement>('.model-option.active')?.scrollIntoView({ block: 'nearest' });
		});
	}

	// Ogni gruppo si apre sulla propria riga in uso, anche se sta in fondo.
	$effect(() => {
		void activeTab;
		void tabEpoch;
		revealActive();
	});

	function openTab(key: string) {
		if (q) {
			mounted = Infinity;
			void tick().then(() => {
				listEl
					?.querySelector(`[data-section="${CSS.escape(key)}"]`)
					?.scrollIntoView({ block: 'start', behavior: motionReduced() ? 'auto' : 'smooth' });
			});
			return;
		}
		if (key === activeTab) return;
		chosenTab = key;
		mounted = PAGE;
		activeId = null;
		tabEpoch++;
		if (listEl) listEl.scrollTop = 0;
		void tick().then(() => {
			railEl?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
		});
	}

	function mountMore() {
		if (!listEl || entries.length === allEntries.length) return;
		if (listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < listEl.clientHeight) mounted = entries.length + PAGE;
	}

	function queryChanged() {
		activeId = null;
		mounted = PAGE;
		if (listEl) listEl.scrollTop = 0;
	}

	function clearSearch() {
		searchQuery = '';
		queryChanged();
		searchInputEl?.focus();
	}

	function cleanSelectorValue(raw: string): string {
		if (!raw) return '';
		const lastColon = raw.lastIndexOf(':');
		if (lastColon !== -1) {
			const candidate = raw.slice(lastColon + 1);
			if (['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'].includes(candidate)) {
				return raw.slice(0, lastColon);
			}
		}
		return raw;
	}

	function isSelected(model: T): boolean {
		if (!value) return false;
		const clean = cleanSelectorValue(value);
		const sel = model.selector || '';
		const id = model.id || '';
		const combined = model.provider && id ? `${model.provider}/${id}` : '';

		// Se il valore include il provider (es. "openai/gpt-6.1"), rispetta l'identità del provider
		if (clean.includes('/')) {
			return sel === clean || combined === clean || sel === value || combined === value;
		}

		return Boolean((sel && (sel === value || sel === clean)) || (id && (id === value || id === clean)));
	}

	function chooseModel(model: T) {
		const selector = getEffectiveSelector(model);
		recentModelsStore.record(model);
		onSelect?.(selector, model);
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			onClose?.();
			return;
		}

		if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !searchQuery && sections.length > 0) {
			e.preventDefault();
			e.stopPropagation();
			const step = e.key === 'ArrowRight' ? 1 : -1;
			openTab(sections[(activeTabIndex + step + sections.length) % sections.length].key);
			return;
		}

		if (options.length === 0) return;

		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			e.stopPropagation();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			// Dai bordi si passa all'altro capo dell'elenco intero, non a quello montato.
			if (options[activeIndex + step] === undefined) mounted = Infinity;
			activeId = options[(activeIndex + step + options.length) % options.length].id;
			revealActive();
			return;
		}

		if (e.key === 'Enter') {
			e.preventDefault();
			e.stopPropagation();
			if (activeOption?.model) chooseModel(activeOption.model);
		}
	}
</script>

<div class="model-picker-list" data-testid="model-picker-list">
	<div class="search-box">
		<span class="search-icon" aria-hidden="true">
			<IconSearch />
		</span>
		<input
			bind:this={searchInputEl}
			type="text"
			bind:value={searchQuery}
			{placeholder}
			aria-label={placeholder}
			role="combobox"
			aria-expanded="true"
			aria-controls="{uid}-listbox"
			aria-activedescendant={activeOption ? optionDomId(activeOption.id) : undefined}
			autocomplete="off"
			spellcheck="false"
			class="search-input"
			onclick={(e) => e.stopPropagation()}
			oninput={queryChanged}
			onkeydown={handleKeydown}
		/>
		{#if searchQuery}
			<span class="result-count" role="status">{m.model_picker_list_results({ count: resultCount })}</span>
			<button
				type="button"
				class="clear-btn"
				aria-label={m.model_picker_list_clear_search()}
				onclick={clearSearch}
			>
				<IconClose />
			</button>
		{/if}
	</div>

	{#if filters}
		<div class="filter-row" role="group" aria-label={m.stg_picker_filters()}>
			{#each FILTERS as item (item.id)}
				<button
					type="button"
					class="ui-chip"
					aria-pressed={filter[item.id]}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => toggleFilter(item.id)}
				>{item.label()}</button>
			{/each}
		</div>
	{/if}

	<div class="picker-body">
		{#if sections.length > 0}
			<!-- Il fuoco resta nella ricerca: cambiare provider con il mouse non interrompe la scrittura. -->
			<div class="provider-rail" class:searching={q} role="group" aria-label={m.model_picker_list_providers()} bind:this={railEl}>
				<span class="rail-pill" style="--i: {activeTabIndex}" aria-hidden="true"></span>
				{#each sections as section (section.key)}
					<Tooltip text="{section.label} · {section.models.length}" placement="right-start">
						<button
							type="button"
							class="rail-btn"
							aria-pressed={!q && section.key === activeTab}
							aria-label={section.label}
							disabled={Boolean(q) && !matchedKeys.has(section.key)}
							onmousedown={(e) => e.preventDefault()}
							onclick={() => openTab(section.key)}
						>
							{#if section.provider === null}
								<IconHistory />
							{:else}
								<ProviderLogo provider={section.provider} />
								{#if section.provider === currentProvider}
									<span class="rail-dot" aria-hidden="true"></span>
								{/if}
							{/if}
						</button>
					</Tooltip>
				{/each}
			</div>
		{/if}

		<div
			class="results-list"
			role="listbox"
			id="{uid}-listbox"
			tabindex="-1"
			aria-label={m.model_picker_list_available_models()}
			bind:this={listEl}
			onscroll={mountMore}
		>
			{#if options.length === 0 && loading}
				<!-- TM-6: finche' `get_available_models` non risponde non si dice
				     «Nessun modello trovato»: si vedono righe in lettura. -->
				<div class="loading-results" role="status">
					<div class="loading-row">
						<span class="loading-dot" aria-hidden="true"></span>
						<span>{m.tm_models_loading()}</span>
					</div>
					<div class="loading-skeleton" aria-hidden="true"></div>
					<div class="loading-skeleton" aria-hidden="true"></div>
					<div class="loading-skeleton" aria-hidden="true"></div>
				</div>
			{:else}
				{#key tabEpoch}
					<div class="rows" class:sw-dissolve={tabEpoch > 0} role="presentation">
						{#each entries as entry (entry.id)}
							{#if entry.model === undefined}
								<div class="section-header" role="presentation" data-section={entry.section.key} transition:rowFold={{ enabled: animated }}>
									{#if entry.section.provider === null}
										<IconHistory />
										<span>{entry.section.label}</span>
									{:else}
										<ProviderLogo provider={entry.section.provider} size={13} />
										<span class="section-name" use:matchBands={looseHits(q, entry.section.label)}>{entry.section.label}</span>
									{/if}
									{#if entry.section.provider && exhausted?.has(entry.section.provider)}
										<span class="quota-done">{m.stg_picker_quota_done()}</span>
									{/if}
									<span class="section-count">{entry.section.models.length}</span>
								</div>
							{:else}
								{@render modelOption(entry.id, entry.model, entry.section.provider === null)}
							{/if}
						{/each}
					</div>
				{/key}
				{#if options.length === 0}
					<div class="empty-results">
						<p>{q ? m.model_picker_list_no_match({ query: q }) : m.chat_v2_composer_model_empty()}</p>
						{#if q}
							<button type="button" class="ui-button ui-button-ghost" onclick={clearSearch}>
								{m.model_picker_list_clear_search()}
							</button>
						{/if}
					</div>
				{/if}
			{/if}
		</div>
	</div>
</div>

{#snippet modelOption(id: string, model: T, isRecent: boolean)}
	{@const selected = isSelected(model)}
	{@const name = model.name || model.id || ''}
	{@const detail = model.id && model.id !== name ? model.id : model.selector && model.selector !== name ? model.selector : ''}
	<button
		type="button"
		role="option"
		tabindex="-1"
		id={optionDomId(id)}
		aria-selected={selected}
		class="model-option"
		class:selected
		class:active={activeOption?.id === id}
		transition:rowFold={{ enabled: animated }}
		onclick={() => chooseModel(model)}
		onpointermove={() => (activeId = id)}
	>
		<span class="option-main">
			<span class="option-title">
				{#if isRecent && model.provider}
					<ProviderLogo provider={model.provider} size="var(--option-logo)" />
				{/if}
				<span class="option-name" use:matchBands={looseHits(q, name)}>{name}</span>
			</span>
			{#if detail}
				<span class="option-id" use:matchBands={looseHits(q, detail)}>{detail}</span>
			{/if}
		</span>

		{#if filters}
			{@const price = priceLabel(model, m.catalog_tab_cost_free())}
			{#if price}
				<Tooltip text={m.stg_picker_price()} placement="top">
					<span class="option-context">{price}</span>
				</Tooltip>
			{/if}
		{/if}
		{#if model.isCustom}
			<span class="custom-chip">{m.model_picker_list_custom_badge()}</span>
		{/if}
		{#if model.contextWindow}
			<Tooltip text={m.model_picker_list_context_tooltip({ tokens: formatContextTokens(model.contextWindow) })} placement="top">
				<span
					class="option-context"
					role="img"
					aria-label={m.model_picker_list_context_aria({ tokens: formatContextTokens(model.contextWindow) })}
				>{formatContextTokens(model.contextWindow)}</span>
			</Tooltip>
		{/if}
		<!-- Colonne fisse: una capacita' che manca lascia il suo posto vuoto, cosi' le icone restano incolonnate. -->
		<span class="option-caps">
			<span class="cap">
				{#if modelSupportsVision(model)}
					<Tooltip text={m.chat_v2_composer_model_vision()} placement="top">
						<span class="cap-icon" role="img" aria-label={m.chat_v2_composer_model_vision()}><IconRoleVision /></span>
					</Tooltip>
				{/if}
			</span>
			<span class="cap">
				{#if modelSupportsReasoning(model)}
					<Tooltip text={thinkingTitle(model)} placement="top">
						<span class="cap-icon" role="img" aria-label={thinkingTitle(model)}><IconRoleSlow /></span>
					</Tooltip>
				{/if}
			</span>
		</span>
	</button>
{/snippet}

<style>
	/* La colonna dei provider arriva al bordo: via il margine che il browser da' ai popover. */
	:global(.menu-popover:has(.model-picker-list)) {
		padding: 0;
	}

	.model-picker-list {
		/* Il bordo del popover (2 px) resta fuori dalla misura: scorre l'elenco, non il popover. */
		--picker-fit: min(424px, calc(var(--anchored-space, 100vh) - 2px));
		--rail-btn: 33px;
		--rail-gap: 2px;
		--rail-pad: 6px;
		--option-height: 42px;
		--option-logo: 13px;
		display: flex;
		flex-direction: column;
		width: 100%;
		height: var(--picker-height, var(--picker-fit));
		min-width: 0;
		color: var(--ink);
	}

	.filter-row { display: flex; flex-shrink: 0; gap: 6px; padding: 7px 10px; border-bottom: 1px solid var(--line); }
	.quota-done { color: var(--warn); font-size: var(--text-caption); }

	.search-box {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: 9px;
		height: 40px;
		padding: 0 10px 0 12px;
		border-bottom: 1px solid var(--line);
	}

	.search-icon {
		display: inline-flex;
		color: var(--ink-faint);
		transition: color var(--dur-fast) var(--ease-out);
		--icon-size: 13px;
	}

	.search-box:focus-within .search-icon {
		color: var(--ink);
	}

	.search-input {
		flex: 1;
		min-width: 0;
		height: 100%;
		padding: 0;
		background: transparent;
		border: none;
		font-family: inherit;
		font-size: var(--text-body);
		color: var(--ink);
		caret-color: var(--brand-ink);
	}

	.search-input::placeholder {
		color: var(--ink-faint);
	}

	.result-count {
		flex-shrink: 0;
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}

	.clear-btn {
		flex-shrink: 0;
		display: inline-grid;
		place-items: center;
		width: 20px;
		height: 20px;
		padding: 0;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 12px;
	}

	.clear-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.picker-body {
		flex: 1;
		min-height: 0;
		display: flex;
	}

	.provider-rail {
		position: relative;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		gap: var(--rail-gap);
		padding: var(--rail-pad);
		overflow-y: auto;
		scrollbar-width: none;
		overscroll-behavior: contain;
		border-right: 1px solid var(--line);
		background: var(--bg-base);
	}

	.provider-rail::-webkit-scrollbar {
		display: none;
	}

	.rail-pill {
		position: absolute;
		top: var(--rail-pad);
		left: var(--rail-pad);
		width: var(--rail-btn);
		height: var(--rail-btn);
		border-radius: var(--radius-md);
		background: var(--bg-active);
		transform: translateY(calc(var(--i) * (var(--rail-btn) + var(--rail-gap))));
		transition: transform var(--dur-move) var(--ease-reveal), opacity var(--dur-gesture) var(--ease-out);
	}

	.provider-rail.searching .rail-pill {
		opacity: 0;
	}

	.rail-btn {
		position: relative;
		display: grid;
		place-items: center;
		width: var(--rail-btn);
		height: var(--rail-btn);
		padding: 0;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		cursor: pointer;
		transition: opacity var(--dur-row) var(--ease-reveal), color var(--dur-fast) var(--ease-out);
		--icon-size: 16px;
	}

	.rail-btn:hover:not(:disabled),
	.rail-btn[aria-pressed='true'] {
		color: var(--ink);
	}

	.rail-btn:disabled {
		opacity: 0.28;
		cursor: default;
	}

	/* Il provider del modello in uso, riconoscibile anche quando si guarda altrove. */
	.rail-dot {
		position: absolute;
		right: 3px;
		bottom: 3px;
		width: 5px;
		height: 5px;
		border-radius: var(--radius-full);
		background: var(--brand-ink);
		box-shadow: 0 0 0 2px var(--bg-base);
	}

	.results-list {
		flex: 1;
		min-width: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 4px 6px 6px;
	}

	.section-header {
		display: flex;
		align-items: center;
		gap: 7px;
		box-sizing: border-box;
		height: 28px;
		padding: 0 8px;
		overflow: hidden;
		font-size: var(--text-group-label);
		font-weight: 600;
		color: var(--ink-muted);
		--icon-size: 13px;
	}

	.section-count {
		margin-left: auto;
		font-family: var(--font-mono);
		font-weight: 450;
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}

	.model-option {
		display: flex;
		align-items: center;
		gap: 6px;
		box-sizing: border-box;
		width: 100%;
		height: var(--option-height);
		padding: 0 8px;
		overflow: hidden;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-ui);
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.model-option.active {
		background: var(--bg-hover);
	}

	/* In uso: tinta del tema, distinta dal grigio della riga attiva. */
	.model-option.selected {
		background: color-mix(in oklab, var(--brand) 15%, transparent);
		transition-duration: var(--dur-row);
	}

	.model-option.selected.active {
		background: color-mix(in oklab, var(--brand) 23%, transparent);
	}

	.option-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.option-title {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.option-name {
		font-size: var(--text-trace);
		font-weight: 500;
	}

	.selected .option-name {
		font-weight: 600;
	}

	.option-id {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.option-name,
	.option-id {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.option-context {
		min-width: 4ch;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		text-align: right;
		color: var(--ink-faint);
	}

	.option-caps {
		flex-shrink: 0;
		display: flex;
		color: var(--ink-faint);
		--icon-size: 13px;
	}

	.cap {
		display: grid;
		place-items: center;
		width: 20px;
	}

	.cap-icon {
		display: inline-flex;
	}

	.selected :is(.option-id, .option-context, .option-caps),
	.active :is(.option-context, .option-caps) {
		color: var(--ink-muted);
	}

	.custom-chip {
		flex-shrink: 0;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.empty-results {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-5) var(--space-4);
		text-align: center;
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	.empty-results p {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.loading-results {
		padding: var(--space-2) var(--space-2) var(--space-3);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.loading-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--ink-muted);
		font-size: var(--text-xs);
	}

	.loading-dot {
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--brand);
		animation: model-loading-pulse 900ms ease-in-out infinite alternate;
	}

	.loading-skeleton {
		height: 14px;
		border-radius: var(--radius-sm);
		background: var(--bg-hover);
		opacity: 0.7;
		animation: model-loading-pulse 900ms ease-in-out infinite alternate;
	}

	.loading-skeleton:nth-child(3) { width: 82%; }
	.loading-skeleton:nth-child(4) { width: 64%; }

	@keyframes model-loading-pulse {
		from { opacity: 0.35; }
		to { opacity: 0.8; }
	}
</style>
