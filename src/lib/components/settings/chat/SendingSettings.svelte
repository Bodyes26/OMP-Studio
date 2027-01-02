<!-- Invio e coda: cosa fa Invio durante un turno, code, strumenti e cache. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconSend } from '#lib/icons.ts';
	import { settingsStore, type CacheWarmingMode, type QueueMode } from '#lib/stores/settings.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsFold from './SettingsFold.svelte';

	const general = $derived(settingsStore.general);
	const queueOptions = $derived<{ value: QueueMode; label: string }[]>([
		{ value: 'one-at-a-time', label: m.stg_chat_one_per_turn() },
		{ value: 'all', label: m.stg_chat_all_together() }
	]);
	const cacheOptions = $derived<{ value: CacheWarmingMode; label: string }[]>([
		{ value: 'off', label: m.stg_chat_cache_off() },
		{ value: 'streaming', label: m.stg_chat_cache_streaming() },
		{ value: 'idle', label: m.stg_chat_cache_idle() }
	]);
</script>

<SettingsBlock title={m.stg_chat_sending()} icon={IconSend}>
	<div class="fields">
		<div class="field">
			<span>{m.stg_chat_enter()}</span>
			<Segmented
				boxed
				fill
				ariaLabel={m.stg_chat_enter()}
				value={general.defaultStreamingBehavior}
				options={[
					{ value: 'steer', label: m.stg_chat_enter_steer() },
					{ value: 'followUp', label: m.stg_chat_enter_follow() }
				]}
				onChange={(defaultStreamingBehavior) => settingsStore.patchGeneral({ defaultStreamingBehavior })}
			/>
		</div>
		<div class="field">
			<span>{m.stg_chat_interrupt()}</span>
			<Segmented
				boxed
				fill
				ariaLabel={m.stg_chat_interrupt()}
				value={general.interruptMode}
				options={[
					{ value: 'immediate', label: m.stg_chat_interrupt_now() },
					{ value: 'wait', label: m.stg_chat_interrupt_wait() }
				]}
				onChange={(interruptMode) => settingsStore.patchGeneral({ interruptMode })}
			/>
		</div>
	</div>
	<p class="hint">
		<kbd>Alt</kbd>+<kbd>{m.stg_chat_enter_key()}</kbd>
		{general.defaultStreamingBehavior === 'followUp' ? m.stg_chat_alt_steer() : m.stg_chat_alt_follow()}
	</p>
	<SettingsFold title={m.stg_chat_advanced()} summary={m.stg_chat_advanced_detail()}>
		<div class="fields">
			<div class="field">
				<span>{m.stg_chat_steer_messages()}</span>
				<Segmented
					boxed
					fill
					ariaLabel={m.stg_chat_steer_messages()}
					value={general.steeringMode}
					options={queueOptions}
					onChange={(steeringMode) => settingsStore.patchGeneral({ steeringMode })}
				/>
			</div>
			<div class="field">
				<span>{m.stg_chat_follow_messages()}</span>
				<Segmented
					boxed
					fill
					ariaLabel={m.stg_chat_follow_messages()}
					value={general.followUpMode}
					options={queueOptions}
					onChange={(followUpMode) => settingsStore.patchGeneral({ followUpMode })}
				/>
			</div>
			<div class="field wide">
				<span>{m.stg_chat_cache()}</span>
				<Segmented
					boxed
					fill
					ariaLabel={m.stg_chat_cache()}
					value={general.cacheWarming}
					options={cacheOptions}
					onChange={(mode) => void settingsStore.setCacheWarming(mode)}
				/>
			</div>
		</div>
		<p class="hint">{general.cacheWarming === 'off' ? m.stg_chat_cache_help_off() : m.stg_chat_cache_help_on()}</p>
	</SettingsFold>
</SettingsBlock>

<style>
	.fields { display: flex; flex-wrap: wrap; gap: 12px 18px; margin-top: 10px; }
	.field { display: flex; flex-direction: column; gap: 6px; flex: 1 1 200px; min-width: 0; }
	.field.wide { flex: 1.4 1 260px; }
	.field > span { color: var(--ink-muted); font-size: var(--text-label); }
	.hint { margin: 8px 0 10px; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	kbd { padding: 1px 5px; border: 1px solid var(--line-strong); border-radius: var(--radius-sm); font-family: var(--font-mono); font-size: var(--text-meta); }
</style>
