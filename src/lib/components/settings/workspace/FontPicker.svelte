<!-- Carattere di editor o terminale: elenco ricercabile dei font a larghezza fissa installati. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconSearch, IconSelect, IconType } from '#lib/icons.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { loadMonoFonts, monoFonts } from './monoFonts.svelte.ts';

	let { label, value, onChange, onPreview }: {
		/** Nome accessibile, es. «Carattere dell'editor». */
		label: string;
		value: string;
		onChange: (name: string) => void;
		/** Carattere evidenziato nell'elenco; `null` torna a quello scelto. */
		onPreview: (name: string | null) => void;
	} = $props();

	const listId = $props.id();
	let open = $state(false);
	let query = $state('');
	let active = $state(0);
	let manual = $state('');
	let listEl = $state<HTMLDivElement | null>(null);

	const normalize = (text: string) => text.toLocaleLowerCase().replace(/[\s-]/g, '');
	// Il valore salvato resta in elenco anche se il font non c'e' piu': non si perde
	// solo per aver aperto la pagina su un altro computer. Gli elenchi scritti a mano
	// («A, B») non si possono verificare e non vengono segnalati.
	const missing = $derived.by(() => {
		if (monoFonts.status !== 'ready' || !value.trim() || value.includes(',')) return false;
		const wanted = value.trim().replace(/^"|"$/g, '').toLocaleLowerCase();
		return !monoFonts.names.some((name) => name.toLocaleLowerCase() === wanted);
	});
	const options = $derived.by(() => {
		const key = normalize(query);
		const saved = value && !monoFonts.names.includes(value) ? [value] : [];
		return ['', ...saved, ...monoFonts.names].filter((name) =>
			normalize(name || m.stg_ws_default()).includes(key)
		);
	});

	function highlight(index: number, scroll = false): void {
		if (index < 0 || index >= options.length) return;
		active = index;
		onPreview(options[index]);
		if (scroll) listEl?.children[index]?.scrollIntoView({ block: 'nearest' });
	}

	function close(): void {
		open = false;
		onPreview(null);
	}

	function toggle(): void {
		if (open) {
			close();
			return;
		}
		query = '';
		active = Math.max(0, options.indexOf(value));
		manual = value;
		open = true;
	}

	function choose(name: string): void {
		close();
		if (name !== value) onChange(name);
	}

	function handleSearchKey(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			highlight(active + (event.key === 'ArrowDown' ? 1 : -1), true);
		} else if (event.key === 'Enter' && options[active] !== undefined) {
			event.preventDefault();
			choose(options[active]);
		}
	}
</script>

<div class="picker">
	<MenuButton
		{open}
		dropdown
		align="right"
		hasPopup="dialog"
		width="330px"
		maxHeight="360px"
		ariaLabel={`${label}: ${value || m.stg_ws_default()}`}
		className="font-trigger"
		onToggle={toggle}
		onClose={close}
	>
		{#snippet trigger()}
			<IconType />
			<span class="value">{value || m.stg_ws_default()}</span>
			<IconSelect />
		{/snippet}
		<div class="pop">
			<div class="find">
				<IconSearch />
				<input
					type="text"
					role="combobox"
					aria-expanded="true"
					aria-controls={listId}
					aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
					aria-label={m.stg_ws_font_search()}
					placeholder={m.stg_ws_font_search()}
					autocomplete="off"
					spellcheck="false"
					bind:value={query}
					oninput={() => highlight(0, true)}
					onkeydown={handleSearchKey}
				/>
				{#if monoFonts.status === 'ready'}<small class="count">{options.filter(Boolean).length}</small>{/if}
			</div>
			{#if monoFonts.status === 'error'}
				<div class="fail" role="alert">
					<p>{m.stg_ws_font_error()}</p>
					<button type="button" class="ui-button ui-button-secondary" onclick={() => void loadMonoFonts()}>{m.stg_ws_retry()}</button>
					<form onsubmit={(event) => { event.preventDefault(); choose(manual.trim()); }}>
						<input class="ui-input" type="text" bind:value={manual} aria-label={m.stg_ws_font_manual()} placeholder={m.stg_ws_font_manual()} />
						<button type="submit" class="ui-button ui-button-secondary">{m.stg_ws_font_use()}</button>
					</form>
				</div>
			{/if}
			<div class="list" id={listId} role="listbox" aria-label={m.stg_ws_font_list()} bind:this={listEl}>
				{#each options as name, index (name)}
					<button
						type="button"
						id={`${listId}-${index}`}
						role="option"
						tabindex="-1"
						aria-selected={name === value}
						class:hot={index === active}
						onpointermove={() => { if (index !== active) highlight(index); }}
						onclick={() => choose(name)}
					>
						<span class="name">{name || m.stg_ws_default()}</span>
						{#if name === value && missing}
							<small>{m.stg_ws_font_missing()}</small>
						{:else if name}
							<small style:font-family={`"${name}", monospace`}>Aa 0O 1l</small>
						{:else}
							<small>{m.stg_ws_default_detail()}</small>
						{/if}
						{#if name === value}<span class="check"><IconCheck /></span>{/if}
					</button>
				{/each}
			</div>
			{#if monoFonts.status === 'loading' && monoFonts.names.length === 0}
				<div class="note"><StatusMark status="running" /><span>{m.stg_ws_font_loading()}</span></div>
			{:else if options.length === 0}
				<div class="note">{m.stg_ws_font_none()}</div>
			{/if}
		</div>
	</MenuButton>
</div>

<style>
	.picker { width: 220px; max-width: 100%; }
	.picker :global(.menu-button-container), .picker :global(.tooltip-wrapper) { display: flex; width: 100%; }
	.picker :global(.font-trigger) { width: 100%; height: 32px; gap: 8px; padding: 0 10px; border-color: var(--line-strong); background: var(--bg-base); color: var(--ink); font-size: var(--text-body); }
	.value { flex: 1; min-width: 0; overflow: hidden; text-align: left; text-overflow: ellipsis; }
	.pop { display: flex; flex-direction: column; padding: 6px; }
	.find { position: sticky; top: 0; display: flex; align-items: center; gap: 8px; padding: 4px 6px 8px; border-bottom: 1px solid var(--line); background: var(--bg-raised); color: var(--ink-muted); }
	.find input { flex: 1; min-width: 0; padding: 4px 0; border: 0; outline: none; background: none; color: var(--ink); font: inherit; font-size: var(--text-body); }
	.count { font-variant-numeric: tabular-nums; }
	.list { display: flex; flex-direction: column; gap: 1px; padding-top: 4px; }
	.list button { display: flex; align-items: center; gap: 8px; min-height: 32px; padding: 5px 8px; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--ink); font: inherit; font-size: var(--text-body); text-align: left; cursor: pointer; }
	.list button.hot { background: var(--bg-hover); }
	.list button[aria-selected='true'] { color: var(--brand-ink); }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	small { color: var(--ink-muted); font-size: var(--text-label); }
	.check { display: inline-flex; }
	.note { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 22px 12px; color: var(--ink-muted); font-size: var(--text-label); text-align: center; }
	.fail { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px 6px; font-size: var(--text-label); }
	.fail p { margin: 0; color: var(--danger); line-height: 1.5; }
	.fail form { display: flex; gap: 6px; width: 100%; }
	.fail input { flex: 1; min-width: 0; }
</style>
