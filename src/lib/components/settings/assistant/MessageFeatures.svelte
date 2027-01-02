<!-- Cosa fa l'assistente ai messaggi: ordine, riscrittura e intensita', con l'esempio. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconClear, IconComment, IconPenLine, IconSkill } from '#lib/icons.ts';
	import { assistantSettings } from '#lib/stores/composerAssistant.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import MessageSample from './MessageSample.svelte';

	const config = $derived(assistantSettings.config);
	const off = $derived(config.rewrite === 'off');
</script>

<SettingsBlock title={m.stg_assistant_messages()} icon={IconComment}>
	<div class="duo">
		<div>
			<SettingsRow label={m.stg_assistant_order()} detail={m.stg_assistant_order_detail()}>
				{#snippet control({ labelId, detailId })}
					<Switch
						id="assistant-classify"
						checked={config.classify}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(classify) => assistantSettings.patchGlobal({ classify })}
					/>
				{/snippet}
			</SettingsRow>
			<div class="field">
				<span>{m.stg_assistant_rewrite()}</span>
				<Segmented
					boxed
					fill
					ariaLabel={m.stg_assistant_rewrite()}
					ariaDescribedBy="assistant-rewrite-hint"
					value={config.rewrite}
					options={[
						{ value: 'off', label: m.stg_assistant_rewrite_never() },
						{ value: 'manual', label: m.stg_assistant_rewrite_manual() },
						{ value: 'complex', label: m.stg_assistant_rewrite_long() },
						{ value: 'always', label: m.stg_assistant_rewrite_always() }
					]}
					onChange={(rewrite) => assistantSettings.patchGlobal({ rewrite })}
				/>
				<small id="assistant-rewrite-hint">
					{off
						? m.stg_assistant_rewrite_never_hint()
						: config.rewrite === 'manual'
							? m.stg_assistant_rewrite_manual_hint()
							: m.stg_assistant_rewrite_auto_hint()}
				</small>
			</div>
			<div class="field">
				<span>{m.stg_assistant_level()}</span>
				<Segmented
					boxed
					fill
					disabled={off}
					ariaLabel={m.stg_assistant_level()}
					ariaDescribedBy="assistant-level-hint"
					value={config.level}
					options={[
						{ value: 'A', label: m.stg_assistant_level_clean(), leading: IconClear },
						{ value: 'B', label: m.stg_assistant_level_improve(), leading: IconPenLine },
						{ value: 'C', label: m.stg_assistant_level_boost(), leading: IconSkill }
					]}
					onChange={(level) => assistantSettings.patchGlobal({ level })}
				/>
				<small id="assistant-level-hint">
					{config.level === 'A'
						? m.stg_assistant_level_clean_hint()
						: config.level === 'B'
							? m.stg_assistant_level_improve_hint()
							: m.stg_assistant_level_boost_hint()}
				</small>
			</div>
		</div>
		<MessageSample order={config.classify} rewrite={config.rewrite} level={config.level} />
	</div>
</SettingsBlock>

<style>
	.duo { container-type: inline-size; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: 14px 28px; align-items: start; margin-top: 6px; }
	.duo > :global(:last-child) { margin-top: 8px; }
	.field { display: flex; flex-direction: column; gap: 7px; padding-top: 12px; }
	.field > span { font-size: var(--text-body); font-weight: 500; }
	small { color: var(--ink-muted); font-size: var(--text-label); }
</style>
