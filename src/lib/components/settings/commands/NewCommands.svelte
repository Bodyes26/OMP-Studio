<!-- Builtin di omp arrivati dopo il catalogo: si usano scrivendoli, non si fissano. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { AvailableCommand } from '#lib/agent/wire.ts';
	import { IconSparkles } from '#lib/icons.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import CopyButton from './CopyButton.svelte';

	let { commands }: { commands: AvailableCommand[] } = $props();
</script>

<SettingsBlock title={m.settings_commands_section_new()} icon={IconSparkles} detail={m.stg_cmd_new_desc()}>
	<ul>
		{#each commands as command (command.name)}
			<li>
				<code>/{command.name}</code>
				<span>{command.description || m.l10n_cmp_commands_no_description()}</span>
				<CopyButton text={`/${command.name}`} />
			</li>
		{/each}
	</ul>
</SettingsBlock>

<style>
	ul { margin: 4px 0 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; gap: var(--space-3); min-height: 38px; border-bottom: 1px solid var(--line); font-size: var(--text-label); }
	code { flex: none; width: 120px; overflow: hidden; font-family: var(--font-mono); text-overflow: ellipsis; }
	span { flex: 1; min-width: 0; color: var(--ink-muted); }
</style>
