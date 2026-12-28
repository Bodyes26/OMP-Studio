<script module lang="ts">
	export interface RoleDefinition {
		id: string;
		label: string;
		description: string;
		hue?: number;
	}

	export interface RoleAssignment {
		model?: string;
		provider?: string;
		thinking?: string;
	}
</script>

<script lang="ts">
	/**
	 * Menu di selezione del ruolo attivo per l'agente.
	 * Mostra per ciascun ruolo il modello e il livello di thinking associati.
	 */
	import { IconCheck } from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ROLE_HUES } from '#lib/agent/roleHues.ts';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	let {
		activeRole = 'default',
		assignments = {},
		onPick
	} = $props<{
		activeRole?: string;
		assignments?: Record<string, RoleAssignment>;
		onPick: (roleId: string) => void;
	}>();

	// Le descrizioni sono testi utente: vanno lette a ogni render, non congelate
	// alla creazione del modulo, altrimenti il cambio lingua non le aggiorna.
	const ROLES = $derived.by((): RoleDefinition[] => [
		{ id: 'default', label: 'default', description: m.l10n_agentcmp_role_desc_default() },
		{ id: 'plan', label: 'plan', description: m.l10n_agentcmp_role_desc_plan(), hue: ROLE_HUES.plan },
		{ id: 'smol', label: 'smol', description: m.l10n_agentcmp_role_desc_smol(), hue: ROLE_HUES.smol },
		{ id: 'slow', label: 'slow', description: m.l10n_agentcmp_role_desc_slow(), hue: ROLE_HUES.slow },
		{ id: 'vision', label: 'vision', description: m.l10n_agentcmp_role_desc_vision(), hue: ROLE_HUES.vision },
		{ id: 'task', label: 'task', description: m.l10n_agentcmp_role_desc_task(), hue: ROLE_HUES.task },
		{ id: 'commit', label: 'commit', description: m.l10n_agentcmp_role_desc_commit(), hue: ROLE_HUES.commit },
		{ id: 'advisor', label: 'advisor', description: m.l10n_agentcmp_role_desc_advisor(), hue: ROLE_HUES.advisor }
	]);

	function getProvider(assign?: RoleAssignment): string {
		if (assign?.provider) return assign.provider;
		const modelRef = assign?.model;
		if (!modelRef || modelRef === 'default') return '';
		const slash = modelRef.indexOf('/');
		if (slash !== -1) return modelRef.slice(0, slash);
		return '';
	}
</script>

<div class="role-menu-container">
	<div class="menu-header">
		<span>{m.chat_v2_composer_role_title()}</span>
	</div>

	<div class="role-list" role="listbox" aria-label={m.chat_v2_composer_role_title()}>
		{#each ROLES as role}
			{@const active = role.id === activeRole}
			{@const assign = assignments[role.id]}
			{@const modelName = assign?.model || 'default'}
			{@const thinkingLevel = assign?.thinking || 'auto'}
			{@const provider = getProvider(assign)}
			<button
				type="button"
				role="option"
				aria-selected={active}
				class="role-item"
				class:active
				onclick={() => onPick(role.id)}
			>
				<span
					class="role-dot"
					class:has-hue={role.hue !== undefined}
					style={role.hue !== undefined ? `--role-h: ${role.hue}` : undefined}
				></span>

				<span class="role-main">
					<span class="role-head">
						<span class="role-name">{role.id}</span>
						<!-- Il modello e il thinking stanno sulla riga del nome: a 420 px la
						     descrizione recupera tutta la larghezza e il titolo mostra il testo
						     completo quando il nome e' comunque tagliato. -->
						<span class="role-assignment" title={`${modelName} · ${thinkingLevel}`}>
							{#if provider}
								<ProviderLogo {provider} size={12} />
							{/if}
							<span class="role-meta-text">{modelName} · {thinkingLevel}</span>
						</span>
					</span>
					<span class="role-desc">{role.description}</span>
				</span>

				<!-- Lo spazio della spunta e' riservato: i modelli restano incolonnati. -->
				<span class="check-icon">{#if active}<IconCheck />{/if}</span>
			</button>
		{/each}
	</div>
</div>

<style>
	/* La larghezza la decide MenuButton (prop width): un valore fisso qui sforava il popover. */
	.role-menu-container {
		display: flex;
		flex-direction: column;
		padding: var(--space-1);
	}

	.menu-header {
		padding: 7px 8px;
		font-size: var(--text-caption);
		font-weight: 550;
		letter-spacing: 0.025em;
		color: var(--ink-faint);
	}

	/* Scorre solo il popover: due contenitori scorrevoli tagliavano l'ultima riga. */
	.role-list {
		display: flex;
		flex-direction: column;
	}

	.role-item {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 45px;
		padding: 7px 8px;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-base);
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.role-item:hover {
		background: var(--bg-hover);
	}

	.role-item.active {
		background: color-mix(in oklab, var(--brand) 13%, transparent);
	}

	.role-item.active:hover {
		background: color-mix(in oklab, var(--brand) 16%, transparent);
	}

	.role-item:focus-visible {
		outline: 2px solid var(--brand-ink);
		outline-offset: -2px;
	}

	.role-dot {
		width: 9px;
		height: 9px;
		border-radius: var(--radius-full);
		flex: none;
		background: var(--brand-ink);
		box-shadow: 0 0 0 3px color-mix(in oklab, var(--brand) 13%, transparent);
	}

	.role-dot.has-hue {
		background-color: oklch(var(--proj-l-ink) var(--proj-c-ink) var(--role-h));
	}

	.role-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.role-head {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.role-name {
		flex: none;
		font-weight: 600;
		line-height: 1.25;
		color: var(--ink);
	}

	.role-desc {
		font-size: var(--text-caption);
		font-weight: 420;
		line-height: 1.3;
		color: var(--ink-muted);
	}

	.role-assignment {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: 0 1 auto;
		margin-inline-start: auto;
		min-width: 0;
		max-width: calc(100% - 8ch);
		font-size: var(--text-caption);
		color: var(--ink-faint);
		white-space: nowrap;
	}

	.role-meta-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.check-icon {
		color: var(--brand-ink);
		flex: none;
		width: 14px;
		display: inline-flex;
		align-items: center;
		--icon-size: 14px;
	}
</style>
