<!--
	Testi fissi proposti a partire dai messaggi dell'utente: parte solo su richiesta
	e nulla entra nell'elenco senza la sua scelta.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { composeSuggestionChips, normalizeSuggestionText } from '#lib/stores/promptSuggestions.ts';
	import { IconSparkles } from '#lib/icons.ts';
	import { trayFold } from '#lib/agent/motion.ts';
	import { LABEL_MAX, newSuggestionId } from './draft.ts';

	let { onClose, onAdded }: { onClose: () => void; onAdded: (count: number) => void } = $props();

	interface Proposal { label: string; prompt: string; checked: boolean }

	let loading = $state(false);
	let error = $state<string | null>(null);
	let proposals = $state<Proposal[] | null>(null);
	let analyzed = $state(0);

	/** Anche i testi di fabbrica nella lingua attiva: non vanno riproposti. */
	function existingPrompts(): string[] {
		return composeSuggestionChips(settingsStore.promptSuggestions, []).map((chip) => chip.prompt);
	}

	async function analyze() {
		loading = true;
		error = null;
		try {
			const result = await invoke<{ proposals: { label: string; prompt: string }[]; analyzed: number }>(
				'generate_fixed_suggestions',
				{ modelSelector: settingsStore.suggestions.modelSelector.trim() || null, existing: existingPrompts() }
			);
			analyzed = result.analyzed;
			proposals = result.proposals.map((p) => ({ ...p, checked: true }));
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			loading = false;
		}
	}

	function add() {
		const chosen = (proposals ?? []).filter((p) => p.checked);
		const seen = new Set(existingPrompts().map(normalizeSuggestionText));
		for (const p of chosen) {
			const key = normalizeSuggestionText(p.prompt);
			if (!p.label.trim() || !key) return void (error = m.stg_sug_gen_incomplete());
			if (seen.has(key)) return void (error = m.stg_sug_gen_duplicate());
			seen.add(key);
		}
		let order = Math.max(0, ...settingsStore.promptSuggestions.map((s) => s.order));
		for (const p of chosen) {
			order += 10;
			settingsStore.upsertPromptSuggestion({ id: newSuggestionId(), factoryKey: null, label: p.label, prompt: p.prompt, order, hidden: false });
		}
		onAdded(chosen.length);
	}
</script>

<section class="gen" aria-label={m.stg_sug_generate()} transition:trayFold>
	<div class="head">
		<h4><IconSparkles />{m.stg_sug_generate()}</h4>
		<button type="button" class="ui-button ui-button-ghost" onclick={onClose}>{m.common_close()}</button>
	</div>
	<p>{m.stg_sug_gen_desc()}</p>

	{#if error}<p class="error" role="alert">{error}</p>{/if}

	{#if proposals}
		{#if proposals.length === 0}
			<p role="status">{analyzed === 0 ? m.stg_sug_gen_no_messages() : m.stg_sug_gen_none({ count: analyzed })}</p>
		{:else}
			<p role="status">{m.stg_sug_gen_review({ count: analyzed })}</p>
			{#each proposals as p, i (i)}
				<div class="proposal">
					<input type="checkbox" bind:checked={p.checked} aria-label={m.stg_sug_gen_select({ label: p.label })} />
					<input type="text" class="ui-input label" maxlength={LABEL_MAX} bind:value={p.label} aria-label={m.settings_suggestions_label_field()} />
					<input type="text" class="ui-input prompt" bind:value={p.prompt} aria-label={m.settings_suggestions_prompt_field()} />
				</div>
			{/each}
		{/if}
	{/if}

	<div class="foot">
		{#if proposals?.length}
			<button type="button" class="ui-button ui-button-primary" disabled={!proposals.some((p) => p.checked)} onclick={add}>{m.stg_sug_gen_add()}</button>
		{/if}
		<button type="button" class={['ui-button', proposals ? 'ui-button-ghost' : 'ui-button-primary']} disabled={loading} onclick={analyze}>
			{loading ? m.stg_sug_gen_loading() : proposals || error ? m.stg_sug_gen_again() : m.stg_sug_gen_start()}
		</button>
	</div>
</section>

<style>
	.gen { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--line-strong); border-radius: var(--radius-lg); background: var(--bg-raised); }
	.head { display: flex; align-items: center; justify-content: space-between; }
	h4 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: var(--text-body); font-weight: 600; --icon-size: 14px; }
	h4 :global(svg) { color: var(--brand-ink); }
	p { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.error { color: var(--danger); }
	.proposal { display: flex; align-items: center; gap: var(--space-2); }
	.label { width: 200px; flex: none; }
	.prompt { flex: 1; min-width: 0; }
	.foot { display: flex; gap: var(--space-2); }
</style>
