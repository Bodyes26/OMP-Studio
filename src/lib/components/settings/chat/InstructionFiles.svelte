<!--
	File di istruzioni (`contextFiles.extra` di omp): si salvano subito, con
	«Annulla», come le altre scelte della configurazione omp.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconClose, IconFileText } from '#lib/icons.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import {
		validateExtraContextFileName,
		type ExtraContextFileValidationResult
	} from '#lib/stores/modelSettingsHelpers.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';

	let draft = $state('');
	let error = $state<string | null>(null);
	let checked = $state(false);
	let input = $state<HTMLInputElement | null>(null);

	const files = $derived(modelSettingsStore.draftConfig?.extraContextFiles ?? []);
	const ready = $derived(modelSettingsStore.draftConfig !== null);

	$effect(() => {
		void modelSettingsStore.ensureLoaded().finally(() => (checked = true));
	});

	function errorText(result: Extract<ExtraContextFileValidationResult, { ok: false }>): string {
		switch (result.reason) {
			case 'empty':
				return m.roles_tab_extra_context_err_empty();
			case 'builtin':
				return m.roles_tab_extra_context_err_builtin({ name: result.value });
			case 'path':
				return m.roles_tab_extra_context_err_path({ name: result.value });
			case 'duplicate':
				return m.roles_tab_extra_context_err_duplicate({ name: result.value });
		}
	}

	async function add() {
		await modelSettingsStore.ensureLoaded();
		const result = validateExtraContextFileName(draft, files);
		if (!result.ok) {
			error = errorText(result);
			input?.focus();
			return;
		}
		error = null;
		const saved = await modelSettingsStore.applyNow(m.stg_chat_files_added({ name: result.name }), () => {
			modelSettingsStore.addExtraContextFile(result.name);
		});
		if (saved) draft = '';
		input?.focus();
	}

	async function remove(name: string) {
		error = null;
		await modelSettingsStore.ensureLoaded();
		await modelSettingsStore.applyNow(m.stg_chat_files_removed({ name }), () => {
			// L'indice si cerca dentro la coda: la lista puo' essere cambiata nel frattempo.
			const index = modelSettingsStore.draftConfig?.extraContextFiles?.indexOf(name) ?? -1;
			modelSettingsStore.removeExtraContextFile(index);
		});
		input?.focus();
	}
</script>

<SettingsBlock title={m.stg_chat_files()} icon={IconFileText} detail={m.stg_chat_files_detail()}>
	<div class="list">
		{#each files as name (name)}
			<span class="chip">
				<code>{name}</code>
				<button type="button" aria-label={m.roles_tab_extra_context_remove_aria({ name })} onclick={() => void remove(name)}>
					<IconClose />
				</button>
			</span>
		{/each}
		<input
			bind:this={input}
			bind:value={draft}
			class="ui-input"
			type="text"
			spellcheck="false"
			autocomplete="off"
			disabled={!ready}
			aria-label={m.stg_chat_files_name()}
			aria-invalid={error !== null}
			aria-describedby="chat-files-note"
			placeholder={m.stg_chat_files_name()}
			oninput={() => (error = null)}
			onkeydown={(event) => {
				if (event.key === 'Enter') void add();
			}}
		/>
		<button type="button" class="ui-button ui-button-secondary" disabled={!ready || modelSettingsStore.saving} onclick={() => void add()}>
			{m.stg_chat_files_add()}
		</button>
	</div>
	{#if error}
		<p id="chat-files-note" class="note error" role="alert">{error}</p>
	{:else}
		<p id="chat-files-note" class="note" role="status">
			{ready ? m.stg_chat_files_hint() : checked ? m.stg_chat_files_unavailable() : m.stg_chat_files_loading()}
		</p>
	{/if}
</SettingsBlock>

<style>
	.list { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: 10px; }
	.chip { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 4px 0 10px; border-radius: var(--radius-md); background: var(--bg-raised); }
	code { font-family: var(--font-mono); font-size: var(--text-mono); }
	.chip button { display: inline-flex; padding: 4px; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--ink-muted); cursor: pointer; --icon-size: 13px; }
	.chip button:hover { background: var(--bg-hover); color: var(--ink); }
	input { flex: 1 1 160px; max-width: 240px; min-width: 0; }
	.note { margin: 8px 0 0; color: var(--ink-muted); font-size: var(--text-label); }
	.note.error { color: var(--danger); }
</style>
