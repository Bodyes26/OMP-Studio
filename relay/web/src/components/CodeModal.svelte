<!--
  CodeModal.svelte — Mostra il codice di abbinamento generato per host o dispositivo.
  Linguaggio Studio: superficie bg-overlay, ombra overlay, codice in JetBrains Mono
  a spaziatura allargata, controlli .ui-* e icone Lucide.
-->
<script lang="ts">
	import type { CreateCodeResponse } from '../../../src/protocol.ts';
	import { formatPairingCode } from '../../../src/protocol.ts';
	import { t } from '../i18n.ts';
	import { IconCopy, IconCheck, IconClose } from '../icons.ts';
	import { scrim, responsiveDialog } from '../motion.ts';
	let {
		codeData,
		onClose
	} = $props<{
		codeData: CreateCodeResponse;
		onClose: () => void;
	}>();

	let copiedCode = $state(false);
	let copiedUrl = $state(false);

	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(timer);
	});

	const remainingSecs = $derived(
		Math.max(0, Math.floor((codeData.expiresAt - now) / 1000))
	);

	const formattedTime = $derived.by(() => {
		const m = Math.floor(remainingSecs / 60);
		const s = remainingSecs % 60;
		return `${m}:${String(s).padStart(2, '0')}`;
	});

	const formattedCode = $derived(formatPairingCode(codeData.code));
	const relayOrigin = $derived(typeof location !== 'undefined' ? location.origin : '');

	async function copyToClipboard(text: string, isUrl: boolean): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			if (isUrl) {
				copiedUrl = true;
				setTimeout(() => (copiedUrl = false), 2000);
			} else {
				copiedCode = true;
				setTimeout(() => (copiedCode = false), 2000);
			}
		} catch {
			// ignora errori di permessi appunti
		}
	}
</script>

<svelte:window
	onkeydowncapture={(e) => {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		onClose();
	}}
/>

<div
	class="sheet-backdrop"
	transition:scrim
	onclick={onClose}
	role="presentation"
>
	<div
		class="sheet-surface"
		transition:responsiveDialog
		onclick={(e) => e.stopPropagation()}
		onkeydown={(e) => e.stopPropagation()}
		role="dialog"
		aria-modal="true"
		tabindex="-1"
	>
		<div class="remote-grip" aria-hidden="true"></div>
		<div class="sheet-header">
			<div class="header-main">
				<h3 class="sheet-title">
					{codeData.kind === 'device' ? t('deviceCodeTitle') : t('hostCodeTitle')}
				</h3>
				<p class="sheet-desc">
					{codeData.kind === 'device' ? t('deviceCodeDesc') : t('hostCodeDesc')}
				</p>
			</div>
			<button
				type="button"
				class="ui-button ui-button-ghost close-icon-btn"
				onclick={onClose}
				aria-label={t('close')}
			>
				<IconClose />
			</button>
		</div>

		<div class="sheet-body">
			{#if codeData.kind === 'host'}
				<div class="relay-url-box">
					<span class="url-text">{relayOrigin}</span>
					<button
						type="button"
						class="ui-button ui-button-secondary copy-btn"
						onclick={() => copyToClipboard(relayOrigin, true)}
					>
						{#if copiedUrl}
							<IconCheck />
							<span>{t('copied')}</span>
						{:else}
							<IconCopy />
							<span>{t('copyUrl')}</span>
						{/if}
					</button>
				</div>
				<p class="step2-desc">{t('hostCodeStep2')}</p>
			{/if}

			<div class="code-box">
				<span class="code-text">{formattedCode}</span>
				<button
					type="button"
					class="ui-button ui-button-primary copy-code-btn"
					onclick={() => copyToClipboard(formattedCode, false)}
				>
					{#if copiedCode}
						<IconCheck />
						<span>{t('copied')}</span>
					{:else}
						<IconCopy />
						<span>{t('copyCode')}</span>
					{/if}
				</button>
			</div>

			<div class="countdown">
				{t('codeExpiresIn', { time: formattedTime })}
			</div>
		</div>

		<div class="sheet-footer">
			<button
				type="button"
				class="ui-button ui-button-secondary"
				onclick={onClose}
			>
				{t('close')}
			</button>
		</div>
	</div>
</div>

<style>
	.sheet-backdrop {
		position: fixed;
		top: var(--app-top, 0px);
		left: 0;
		right: 0;
		height: var(--app-height, 100dvh);
		background: var(--backdrop);
		z-index: 210;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		padding: 0;
	}

	.sheet-surface {
		width: 100%;
		padding-top: 6px;
		max-width: 440px;
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-bottom: 0;
		box-shadow: var(--shadow-overlay);
		border-radius: var(--radius-2xl) var(--radius-2xl) 0 0;
		display: flex;
		flex-direction: column;
		max-height: calc(var(--app-height, 100dvh) - 32px);
		padding-bottom: var(--safe-bottom, env(safe-area-inset-bottom, 0px));
		overflow: hidden;
	}

	/* Sul telefono sale dal fondo come gli altri pannelli (R-REM-31); sugli
	   schermi larghi e' il dialogo centrato di Studio. */
	@media (min-width: 640px) {
		.sheet-backdrop {
			align-items: center;
			padding: var(--space-4);
		}

		.sheet-surface {
			padding-top: 0;
			border-radius: var(--radius-lg);
			border-bottom: 1px solid var(--line-strong);
		}

		.sheet-surface > :global(.remote-grip) {
			display: none;
		}
	}

	.sheet-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		padding: var(--space-4);
		border-bottom: 1px solid var(--line);
		gap: var(--space-2);
	}

	.header-main {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}

	.sheet-title {
		font-size: 17px;
		font-weight: 600;
		color: var(--ink);
		margin: 0;
		letter-spacing: -0.01em;
	}

	.sheet-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		margin: 0;
		line-height: 1.45;
	}

	.close-icon-btn {
		width: 44px;
		height: 44px;
		margin: -6px -8px -6px 0;
		padding: 0;
		--icon-size: 16px;
		flex-shrink: 0;
	}

	.sheet-body {
		min-height: 0;
		overflow-y: auto;
		padding: var(--space-5) var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		align-items: center;
		text-align: center;
	}

	.relay-url-box {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 6px 10px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		gap: 8px;
		box-sizing: border-box;
	}

	.url-text {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.copy-btn {
		height: 28px;
		padding: 0 8px;
		font-size: var(--text-meta);
		gap: 4px;
		--icon-size: 12px;
		flex-shrink: 0;
	}

	.step2-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		margin: 0;
	}

	.code-box {
		width: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-5) var(--space-4);
		background: var(--bg-sunken);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-sizing: border-box;
	}

	.code-text {
		font-family: var(--font-mono);
		font-size: 26px;
		font-weight: 700;
		letter-spacing: 4px;
		color: var(--ink);
		user-select: all;
	}

	.copy-code-btn {
		height: 34px;
		padding: 0 var(--space-4);
		font-size: var(--text-caption);
		gap: 6px;
		--icon-size: 14px;
	}

	.countdown {
		font-size: var(--text-meta);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.sheet-footer {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		padding: var(--space-3) var(--space-4);
		border-top: 1px solid var(--line);
		background: var(--bg-base);
	}
</style>
