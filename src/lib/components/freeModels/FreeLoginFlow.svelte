<!-- Login di un provider integrato in omp, dentro la sua riga: browser, codice o terminale (SET-040). -->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import KeyLoginTerminal from '../setup/KeyLoginTerminal.svelte';
	import { MIN_CODE_LENGTH, copyToClipboard, type SetupLoginStore } from '../setup/setupLogin.svelte.ts';

	let { login, providerId, providerName, onStart, onTerminalDone }: {
		login: SetupLoginStore;
		providerId: string;
		providerName: string;
		onStart: () => void;
		onTerminalDone: () => void;
	} = $props();

	let code = $state('');
	let copied = $state(false);
	let copyTimer: ReturnType<typeof setTimeout> | null = null;
	const flow = $derived(login.stateOf(providerId));

	onDestroy(() => {
		if (copyTimer) clearTimeout(copyTimer);
	});

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		if (code.trim().length < MIN_CODE_LENGTH) return;
		void login.submitCode(providerId, code.trim());
		code = '';
	}

	async function copy(value: string): Promise<void> {
		if (!(await copyToClipboard(value))) return;
		copied = true;
		if (copyTimer) clearTimeout(copyTimer);
		copyTimer = setTimeout(() => (copied = false), 1400);
	}
</script>

<div class="flow">
	{#if flow.status === 'terminal'}
		<KeyLoginTerminal {providerId} {providerName} onDone={onTerminalDone} />
	{:else if flow.status === 'error' || flow.status === 'cancelled'}
		<div class="line">
			<StatusMark status={flow.status === 'error' ? 'failed' : 'pending'} />
			<span>{flow.status === 'error' ? m.setup2_prov_error() : m.setup2_prov_cancelled()}</span>
			<button type="button" class="ui-button ui-button-secondary ui-button-sm" onclick={onStart}>{m.setup2_prov_retry()}</button>
		</div>
		{#if flow.status === 'error' && flow.error}
			<p class="error" role="alert">{flow.error}</p>
		{/if}
	{:else if flow.status === 'confirm'}
		<p>{flow.riskMessage ?? m.setup2_prov_risk_title()}</p>
		<div class="line">
			<button type="button" class="ui-button ui-button-primary ui-button-sm" onclick={() => void login.acceptRisk(providerId)}>{m.setup2_prov_risk_accept()}</button>
			<button type="button" class="ui-button ui-button-ghost ui-button-sm" onclick={() => login.cancel(providerId)}>{m.setup2_prov_cancel()}</button>
		</div>
	{:else}
		<div class="line" role="status">
			<StatusMark status="running" />
			<span>{flow.status === 'linking' ? m.setup2_prov_linking() : m.setup2_prov_waiting()}</span>
			{#if flow.url}
				<button type="button" class="ui-button ui-button-ghost ui-button-sm" onclick={() => void login.reopen(providerId)}>{m.setup2_prov_reopen()}</button>
			{/if}
			<button type="button" class="ui-button ui-button-ghost ui-button-sm" onclick={() => login.cancel(providerId)}>{m.setup2_prov_cancel()}</button>
		</div>
		{#if flow.deviceCode}
			{@const deviceCode = flow.deviceCode}
			<div class="line">
				<span>{m.setup2_prov_device_code()}</span>
				<code>{deviceCode}</code>
				<button type="button" class="ui-button ui-button-ghost ui-button-sm" onclick={() => void copy(deviceCode)}>
					{copied ? m.setup2_prov_copied() : m.setup2_prov_copy()}
				</button>
			</div>
		{/if}
		{#if flow.promptTitle}
			<form class="line" onsubmit={submit}>
				<input
					class="ui-input code"
					autocomplete="off"
					spellcheck="false"
					placeholder={flow.promptPlaceholder ?? m.setup2_prov_paste_code()}
					aria-label={flow.promptPlaceholder ?? m.setup2_prov_paste_code()}
					bind:value={code}
				/>
				<button type="submit" class="ui-button ui-button-primary ui-button-sm" disabled={code.trim().length < MIN_CODE_LENGTH}>{m.setup2_prov_confirm()}</button>
			</form>
		{/if}
	{/if}
</div>

<style>
	.flow { display: flex; flex-direction: column; gap: 8px; color: var(--ink-muted); font-size: var(--text-label); }
	p { margin: 0; line-height: 1.5; }
	.line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
	code { padding: 1px 6px; border-radius: var(--radius-sm); background: var(--bg-sunken); color: var(--ink); font-family: var(--font-mono); }
	.code { flex: 1; min-width: 160px; font-family: var(--font-mono); }
	.error { color: var(--danger); overflow-wrap: anywhere; }
</style>
