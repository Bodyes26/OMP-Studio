<!--
  Un prototipo solo, dentro un palco (PERF-030): il Laboratorio lo disegna in
  una WebView sua. Qui c'e' l'iframe isolato e basta; codice, note e stato
  restano nella pagina di Studio, con cui ci si parla per messaggi.
-->
<script lang="ts">
	import { invoke } from '#lib/backend/ipc.ts';
	import { onStage, sendStage, shareInput } from '#lib/stage/bridge.ts';
	import type { StageFrameProps } from '#lib/stage/frame.ts';
	import { previewShortcuts } from '#lib/shortcuts/previewShortcuts.ts';
	import PreviewFrameStatus from '#lib/components/PreviewFrameStatus.svelte';
	import { windowLabel } from '#lib/stores/windowBridge.ts';

	const label = windowLabel ?? '';
	let props = $state.raw<StageFrameProps | null>(null);
	let frame = $state<HTMLIFrameElement | null>(null);

	$effect(() => {
		const stops = [
			onStage<StageFrameProps>(label, 'props', (next) => (props = next)),
			onStage<unknown>(label, 'post', (data) => frame?.contentWindow?.postMessage(data, '*')),
			shareInput(label)
		];
		void invoke<{ props: StageFrameProps } | null>('stage_args').then((value) => {
			if (value) props = value.props;
			sendStage(label, 'ready');
		});
		return () => stops.forEach((stop) => stop());
	});

	function relay(event: MessageEvent) {
		// Invariante di sicurezza: passa solo cio' che arriva dal nostro iframe.
		if (!frame || event.source !== frame.contentWindow) return;
		sendStage(label, 'message', event.data);
	}
</script>

<svelte:window onmessage={relay} />

<main>
	{#if props}
		<div class="device" style:width={props.width}>
			{#key props.url}
				<iframe
					use:previewShortcuts
					bind:this={frame}
					src={props.src}
					sandbox={props.sandbox}
					title={props.title}
					class:loading={props.loading}
					onload={() => sendStage(label, 'load', props?.seq)}
				></iframe>
			{/key}
			{#if props.hint}<div class="hint" role="status">{props.hint}</div>{/if}
			<PreviewFrameStatus rendering={props.loading} busyLabel={props.busyLabel} updatedSeq={props.updatedSeq} />
		</div>
	{/if}
</main>

<style>
	main {
		display: flex;
		width: 100vw;
		height: 100vh;
		overflow: auto hidden;
		background: var(--bg-sunken);
	}

	/* La larghezza del dispositivo e' un dato: la tela la scorre. */
	.device {
		position: relative;
		flex: none;
		height: 100%;
		margin-inline: auto;
		overflow: hidden;
		background: var(--bg-base);
	}

	iframe {
		display: block;
		width: 100%;
		height: 100%;
		border: none;
		background: var(--bg-base);
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.loading {
		opacity: 0;
	}

	.hint {
		position: absolute;
		left: 50%;
		bottom: var(--space-3);
		transform: translateX(-50%);
		padding: 5px 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-full);
		background: color-mix(in oklch, var(--bg-overlay, var(--bg-raised)) 94%, transparent);
		box-shadow: var(--shadow-raise);
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		white-space: nowrap;
		pointer-events: none;
	}
</style>
