<!--
	Server proprio (Ollama, LM Studio o altro): cerca i modelli all'indirizzo,
	li fa scegliere e regolare, e salva subito in `models.yml`.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { modelSettingsStore, type CustomModelDef } from '#lib/stores/modelSettings.svelte.ts';
	import ProviderLogo from '../ProviderLogo.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { IconClose, IconPlus, IconRefresh } from '#lib/icons.ts';
	import {
		SERVER_PRESETS,
		isHttpUrl,
		looksLikeEmbedding,
		serverDefinition,
		slugifyProviderName,
		type ServerApi
	} from './providerData.ts';

	let {
		editId = null,
		taken,
		onSaved,
		onClose
	}: {
		/** Provider esistente da modificare; senza, se ne crea uno. */
		editId?: string | null;
		/** Nomi gia' usati da altri provider. */
		taken: ReadonlySet<string>;
		onSaved: (id: string) => void;
		onClose: () => void;
	} = $props();

	type Row = CustomModelDef & { on: boolean };

	// svelte-ignore state_referenced_locally
	const existing = editId ? modelSettingsStore.draftCustomProviders[editId] : undefined;
	// svelte-ignore state_referenced_locally
	let name = $state(editId ?? '');
	let url = $state(existing?.baseUrl ?? '');
	let apiKey = $state(existing?.apiKey ?? '');
	let api = $state<ServerApi>((existing?.api as ServerApi) ?? 'openai-completions');
	let rows = $state<Row[]>(existing?.models.map((model) => ({ ...model, on: true })) ?? []);
	let openRow = $state<number | null>(null);
	let manual = $state('');
	let searching = $state(false);
	let searched = $state(false);
	let error = $state<string | null>(null);
	let saving = $state(false);

	const uid = $props.id();
	const id = $derived(editId ?? slugifyProviderName(name));
	const duplicate = $derived(!editId && id.length > 0 && taken.has(id));
	const chosen = $derived(rows.filter((row) => row.on && row.id.trim()));
	// Un provider che elenca i modelli da solo (discovery) resta salvabile senza modelli a mano.
	const canSave = $derived(
		id.length >= 2 && !duplicate && isHttpUrl(url) && (chosen.length > 0 || (!!editId && rows.length === 0)) && !saving
	);
	const redacted = !!existing?.hasApiKey && existing.apiKey === undefined;

	function newRow(modelId: string, on: boolean): Row {
		return { id: modelId, name: modelId, contextWindow: 128000, maxTokens: 8192, reasoning: false, on };
	}

	async function search() {
		if (!isHttpUrl(url)) {
			error = m.stg_pv_server_bad_url();
			return;
		}
		searching = true;
		error = null;
		try {
			const found = await invoke<string[]>('probe_model_server', {
				baseUrl: url,
				api,
				apiKey: apiKey.trim() || null
			});
			const known = new Set(rows.map((row) => row.id));
			// In modifica i modelli nuovi non si aggiungono da soli.
			rows = [
				...rows,
				...found.filter((model) => !known.has(model)).map((model) => newRow(model, !editId && !looksLikeEmbedding(model)))
			];
			searched = true;
		} catch (e) {
			error = String(e);
		} finally {
			searching = false;
		}
	}

	function usePreset(preset: (typeof SERVER_PRESETS)[number]) {
		name = preset.name;
		url = preset.url;
		rows = [];
		void search();
	}

	function addManual() {
		const model = manual.trim();
		if (!model) return;
		if (rows.some((row) => row.id === model)) {
			error = m.stg_pv_server_dup_model();
			return;
		}
		rows = [...rows, newRow(model, true)];
		manual = '';
		error = null;
	}

	const imageChoice = (input: string[] | undefined) => (!input?.length ? 'auto' : input.includes('image') ? 'image' : 'text');

	async function save() {
		if (!canSave) return;
		saving = true;
		const models = chosen.map(({ on: _on, ...model }) => model);
		const def = serverDefinition({ baseUrl: url, api, apiKey, models }, existing);
		const providerId = id;
		const ok = await modelSettingsStore.applyNow(
			editId ? m.stg_pv_server_saved({ name: providerId }) : m.stg_pv_server_added({ name: providerId }),
			() => modelSettingsStore.setDraftCustomProvider(providerId, def)
		);
		saving = false;
		if (ok) onSaved(providerId);
	}
</script>

<section class="form" aria-label={editId ? m.stg_pv_server_edit_title({ name: editId }) : m.stg_pv_server()}>
	<div class="head">
		<h3>{editId ? m.stg_pv_server_edit_title({ name: editId }) : m.stg_pv_server()}</h3>
		<button type="button" class="ui-button ui-button-ghost" aria-label={m.common_close()} onclick={onClose}><IconClose /></button>
	</div>

	{#if !editId}
		<div class="presets">
			<small>{m.stg_pv_server_from()}</small>
			{#each SERVER_PRESETS as preset (preset.id)}
				<button type="button" class="ui-button ui-button-secondary" aria-pressed={url === preset.url} class:on={url === preset.url} onclick={() => usePreset(preset)}>
					<ProviderLogo provider={preset.id} size={15} />{preset.name}
				</button>
			{/each}
		</div>
	{/if}

	<div class="fields">
		<label>
			<span>{m.stg_pv_server_name()}</span>
			<input class="ui-input" bind:value={name} disabled={!!editId} placeholder={m.stg_pv_server_name_placeholder()} />
			{#if editId}<small>{m.stg_pv_server_name_fixed()}</small>
			{:else if id && id !== name}<small>{id}</small>{/if}
		</label>
		<label>
			<span>{m.stg_pv_server_url()}</span>
			<input class="ui-input" bind:value={url} placeholder="http://192.168.1.20:8000/v1" spellcheck="false" />
		</label>
		<label>
			<span>{m.stg_pv_server_key()}</span>
			<input class="ui-input" type="password" autocomplete="off" bind:value={apiKey} />
			{#if redacted}<small>{m.stg_pv_server_key_redacted()}</small>{/if}
		</label>
		<div>
			<span id="{uid}-format">{m.stg_pv_server_format()}</span>
			<Segmented
				boxed
				ariaLabelledBy="{uid}-format"
				value={api}
				options={[
					{ value: 'openai-completions', label: 'OpenAI' },
					{ value: 'openai-responses', label: 'OpenAI Responses' },
					{ value: 'anthropic-messages', label: 'Anthropic' }
				]}
				onChange={(value) => (api = value as ServerApi)}
			/>
		</div>
	</div>

	<div class="search-row">
		<button type="button" class="ui-button ui-button-secondary" disabled={searching} onclick={() => void search()}>
			<IconRefresh />{m.stg_pv_server_search()}
		</button>
		{#if searching}<span role="status">{m.stg_pv_server_searching()}</span>
		{:else if searched}<span>{m.stg_pv_server_found({ count: rows.length })}</span>{/if}
	</div>
	{#if error}<p class="bad" role="alert">{error}</p>{/if}
	{#if duplicate}<p class="bad" role="alert">{m.stg_pv_server_name_taken()}</p>{/if}

	{#if rows.length > 0}
		<small class="list-title">{m.stg_pv_server_models()}</small>
		<ul>
			{#each rows as row, i (i)}
				<li>
					<div class="model-line">
						<label class="check">
							<input type="checkbox" class="ui-checkbox" bind:checked={row.on} />
							<code>{row.id}</code>
						</label>
						{#if row.on}
							<button type="button" class="ui-button ui-button-ghost ui-button-sm" aria-expanded={openRow === i} onclick={() => (openRow = openRow === i ? null : i)}>
								{m.stg_pv_server_details()}
							</button>
						{:else if looksLikeEmbedding(row.id)}
							<small>{m.stg_pv_server_not_chat()}</small>
						{/if}
					</div>
					{#if openRow === i && row.on}
						<div class="details">
							<label><span>{m.stg_pv_server_model_name()}</span>
								<input class="ui-input" bind:value={row.name} placeholder={m.stg_pv_server_model_name_placeholder()} />
							</label>
							<label><span>{m.stg_pv_server_model_id()}</span>
								<input class="ui-input" bind:value={row.id} spellcheck="false" />
							</label>
							<label><span>{m.stg_pv_server_context()}</span>
								<input class="ui-input" type="number" min="1" value={row.contextWindow ?? ''} oninput={(e) => (row.contextWindow = e.currentTarget.value ? Number(e.currentTarget.value) : undefined)} />
							</label>
							<label><span>{m.stg_pv_server_max()}</span>
								<input class="ui-input" type="number" min="1" value={row.maxTokens ?? ''} oninput={(e) => (row.maxTokens = e.currentTarget.value ? Number(e.currentTarget.value) : undefined)} />
							</label>
							<div><span id="{uid}-images-{i}">{m.stg_pv_server_images()}</span>
								<Segmented
									boxed
									ariaLabelledBy="{uid}-images-{i}"
									value={imageChoice(row.input)}
									options={[
										{ value: 'auto', label: m.stg_pv_server_images_auto() },
										{ value: 'image', label: m.stg_pv_server_images_yes() },
										{ value: 'text', label: m.stg_pv_server_images_no() }
									]}
									onChange={(value) => (row.input = value === 'image' ? ['text', 'image'] : value === 'text' ? ['text'] : [])}
								/>
							</div>
							<div class="switch-line">
								<span>{m.stg_pv_server_reasoning()}</span>
								<Switch checked={!!row.reasoning} ariaLabel={m.stg_pv_server_reasoning()} onChange={(value) => (row.reasoning = value)} />
							</div>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	<form class="manual" onsubmit={(e) => { e.preventDefault(); addManual(); }}>
		<small>{rows.length > 0 ? m.stg_pv_server_manual_missing() : m.stg_pv_server_manual_empty()}</small>
		<input class="ui-input" bind:value={manual} aria-label={m.stg_pv_server_manual_field()} placeholder={m.stg_pv_server_manual_field()} spellcheck="false" />
		<button type="submit" class="ui-button ui-button-secondary" disabled={!manual.trim()}><IconPlus />{m.stg_pv_server_manual_add()}</button>
	</form>

	<div class="actions">
		{#if !chosen.length && rows.length > 0}<small>{m.stg_pv_server_need_model()}</small>{/if}
		<span class="grow"></span>
		<button type="button" class="ui-button ui-button-ghost" onclick={onClose}>{m.common_cancel()}</button>
		<button type="button" class="ui-button ui-button-primary" disabled={!canSave} onclick={() => void save()}>
			{editId ? m.stg_pv_server_save() : m.stg_pv_server_add()}
		</button>
	</div>
</section>

<style>
	.form { display: flex; flex-direction: column; gap: 12px; padding: 16px 18px; border-radius: var(--radius-lg); background: var(--bg-sunken); }
	.head, .presets, .search-row, .actions, .manual, .model-line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	h3 { flex: 1; margin: 0; font-size: var(--text-md); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
	.on { border-color: var(--brand); }
	.fields, .details { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 18px; }
	.fields label, .fields > div, .details label, .details > div { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; font-size: var(--text-label); }
	.fields .ui-input, .details .ui-input { width: 100%; }
	.search-row span { color: var(--ink-muted); font-size: var(--text-label); }
	.bad { margin: 0; color: var(--danger); font-size: var(--text-label); overflow-wrap: anywhere; }
	ul { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
	li { padding: 3px 0; }
	.check { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; cursor: pointer; }
	code { overflow: hidden; font-family: var(--font-mono); font-size: var(--text-mono); text-overflow: ellipsis; white-space: nowrap; }
	.details { padding: 8px 0 10px 26px; }
	.details .switch-line { flex-direction: row; align-items: center; justify-content: space-between; }
	.manual .ui-input { flex: 1; min-width: 160px; }
	.manual small { flex-basis: 100%; }
	.grow { flex: 1; }
</style>
