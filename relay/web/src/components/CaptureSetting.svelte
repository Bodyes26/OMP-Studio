<script lang="ts">
	import type { HostSummary, RemoteCaptureResult } from '$remote-protocol';
	import { connection } from '../connection.svelte.ts';
	import { t } from '../i18n.ts';
	import { formatHHMM } from '../schedule.ts';

	let { host }: { host: HostSummary } = $props();
	let allowed = $state<boolean | null>(null);
	let busy = $state(false);
	let error = $state('');
	let image = $state<RemoteCaptureResult | null>(null);
	let modal: HTMLDialogElement;
	const hasPermissionCheck = $derived(host.features.includes('capture_permission'));

	$effect(() => {
		allowed = null;
		if (!host.online || !hasPermissionCheck || connection.status !== 'connected') return;
		let active = true;
		void connection.sendCommand(host.id, { kind: 'capture_permission' }).then(result => {
			if (active) allowed = (result as { allowed: boolean }).allowed;
		}, () => {
			// Se il permesso non si legge, la verifica nativa resta obbligatoria allo scatto.
			if (active) allowed = null;
		});
		return () => { active = false; };
	});

	async function capture() {
		busy = true;
		error = '';
		try {
			const shot = await connection.sendCommand(host.id, { kind: 'capture_studio_window' }) as RemoteCaptureResult;
			if (!modal?.isConnected) return;
			image = shot;
			if (!modal.open) modal.showModal();
		} catch (e) {
			error = (e as Error).message || t('chatCaptureFailed');
		} finally {
			busy = false;
		}
	}
</script>

{#snippet button()}
	<button type="button" class="ui-button ui-button-secondary" disabled={!host.online || busy} onclick={capture}>
		{busy ? t('refreshing') : t('captureNow')}
	</button>
{/snippet}
<div class="row">
	<div>{host.name}
		{#if !host.online}<small>{t('chatMachineOffline')}</small>
		{:else if allowed !== null}<small>{allowed ? t('captureAllowed') : t('captureDisabled')}</small>{/if}
	</div>
	{#if host.online && allowed !== false}{@render button()}{/if}
</div>
{#if error && !image}<p role="alert">{error}</p>{/if}
<dialog bind:this={modal} aria-label={t('chatMenuCapture')} onclose={() => image = null}>
	{#if image}
		<div class="row">{host.name} · {formatHHMM(image.capturedAt)}
			<button class="ui-button ui-button-ghost" onclick={() => modal.close()}>{t('close')}</button>
		</div>
		<img alt={t('chatMenuCapture')} src={`data:${image.mimeType};base64,${image.data}`} />
		{#if error}<p role="alert">{error}</p>{/if}
		{@render button()}
	{/if}
</dialog>

<style>
	.row { display:flex; align-items:center; justify-content:space-between; gap:12px; overflow-wrap:anywhere; }
	small { display:block; color:var(--ink-muted); }
	button { min-height:44px; }
	dialog { width:100%; max-height:90dvh; border:1px solid var(--line); border-radius:16px; background:var(--bg-overlay); color:var(--ink); }
	dialog::backdrop { background:var(--bg-sunken); }
	img { display:block; width:100%; margin:12px 0; }
</style>
