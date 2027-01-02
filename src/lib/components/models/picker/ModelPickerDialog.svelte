<!--
	Selettore dei modelli della chat (`/model`, quota finita, Ctrl+Alt+M, scelta
	dalla sessione): si apre sopra il lavoro, senza le Impostazioni. Con un
	`onPick` il modello va al chiamante, altrimenti alla chat attiva.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { AgentSession } from '#lib/agent/session.svelte.ts';
	import type { ModelInfo, ThinkingLevel } from '#lib/agent/wire.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { quotaStoreFor } from '#lib/stores/quota.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { supportedThinkingLevels } from '#lib/stores/modelSettingsHelpers.ts';
	import { trackUsage } from '#lib/usage/track.ts';
	import ModelPickerList from '../ModelPickerList.svelte';
	import ReasoningSlider from '../ReasoningSlider.svelte';
	import { exhaustedProviders } from './pickerModels.ts';
	import type { SharedModelItem } from '../modelPicker.ts';

	let { session }: { session?: AgentSession | null } = $props();

	const request = $derived(modelSettingsStore.picker);
	/** La chat riceve la scelta solo se nessuno l'ha chiesta per se'. */
	const chat = $derived(request && !request.onPick ? (session ?? null) : null);

	let sessionModels = $state.raw<ModelInfo[]>([]);
	let loading = $state(false);

	// L'elenco della chat e' quello del suo omp (un'altra macchina ha i suoi).
	$effect(() => {
		const target = chat;
		sessionModels = [];
		if (!target?.isReady) return;
		loading = true;
		untrack(() => {
			void target.client
				.send({ type: 'get_available_models' })
				.then((res) => {
					if (target !== chat) return;
					const list = Array.isArray(res) ? res : (res as { models?: unknown })?.models;
					if (Array.isArray(list)) sessionModels = list as ModelInfo[];
				})
				.catch((error: unknown) => console.warn('Available models:', error))
				.finally(() => {
					if (target === chat) loading = false;
				});
		});
	});

	const catalog = $derived<SharedModelItem[]>(
		sessionModels.length > 0 ? sessionModels : modelSettingsStore.assignableCatalog
	);
	const value = $derived(
		chat?.model?.provider && chat.model.id ? `${chat.model.provider}/${chat.model.id}` : ''
	);
	const exhausted = $derived(
		exhaustedProviders(
			catalog.map((model) => model.provider ?? ''),
			quotaStoreFor(chat?.machineId).reports
		)
	);
	const levels = $derived(supportedThinkingLevels(chat?.model));
	const reasoning = $derived(Boolean(chat?.model && levels && levels.length > 1));

	function fail(target: AgentSession, error: unknown) {
		target.flashNotice('error', error instanceof Error ? error.message : String(error));
	}

	function choose(selector: string, model: SharedModelItem) {
		const onPick = request?.onPick;
		const target = chat;
		modelSettingsStore.closePicker();
		if (onPick) return onPick(selector);
		const slash = selector.indexOf('/');
		const provider = model.provider || selector.slice(0, slash);
		const modelId = model.id || selector.slice(slash + 1);
		if (!target || !provider || !modelId) return;
		void target.client
			.send({ type: 'set_model', provider, modelId })
			.then(() => {
				trackUsage('chat_model');
				return target.refreshState();
			})
			.catch((error: unknown) => fail(target, error));
	}

	function setThinking(level: string) {
		const target = chat;
		if (!target) return;
		void target.client
			.send({ type: 'set_thinking_level', level: level as ThinkingLevel })
			.then(() => target.refreshState())
			.catch((error: unknown) => fail(target, error));
	}
</script>

<Dialog
	open={request !== null}
	ariaLabel={m.stg_picker_dialog_title()}
	onClose={() => modelSettingsStore.closePicker()}
	flush
	class="model-picker-dialog"
>
	{#if request}
		{#if !request.onPick && !chat}
			<p class="no-chat">{m.stg_picker_no_chat()}</p>
		{:else}
			<div class="body">
				<ModelPickerList
					{catalog}
					{value}
					filters
					loading={loading || modelSettingsStore.loading}
					hidden={settingsStore.hiddenModels}
					{exhausted}
					onSelect={choose}
					onClose={() => modelSettingsStore.closePicker()}
				/>
				{#if reasoning}
					<div class="thinking">
						<ReasoningSlider
							value={chat?.thinkingLevel || 'off'}
							levels={levels ?? undefined}
							onChange={setThinking}
						/>
					</div>
				{/if}
			</div>
		{/if}
	{/if}
</Dialog>

<style>
	:global(.model-picker-dialog) { width: min(520px, 94vw); }
	.body { --picker-height: min(460px, 66vh); }
	.thinking { padding: 10px 14px 12px; border-top: 1px solid var(--line); }
	.no-chat { margin: 0; padding: var(--space-4); color: var(--ink-muted); font-size: var(--text-body); }
</style>
