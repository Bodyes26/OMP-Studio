<!-- Lettura: larghezza, comparsa della risposta e messaggi interni, con l'anteprima. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconComment, IconWidthCenter, IconWidthFull } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import ChatPreview from './ChatPreview.svelte';

	const general = $derived(settingsStore.general);
</script>

<SettingsBlock title={m.stg_chat_reading()} icon={IconComment}>
	<div class="fields">
		<div class="field">
			<span>{m.stg_chat_width()}</span>
			<Segmented
				boxed
				fill
				ariaLabel={m.stg_chat_width()}
				value={general.chatWidth}
				options={[
					{ value: 'readable', label: m.stg_chat_width_centered(), leading: IconWidthCenter },
					{ value: 'full', label: m.stg_chat_width_full(), leading: IconWidthFull }
				]}
				onChange={(chatWidth) => settingsStore.patchGeneral({ chatWidth })}
			/>
		</div>
		<div class="field">
			<span>{m.stg_chat_reveal()}</span>
			<Segmented
				boxed
				fill
				ariaLabel={m.stg_chat_reveal()}
				value={general.chatReveal}
				options={[
					{ value: 'blur', label: m.stg_chat_reveal_blur() },
					{ value: 'stream', label: m.stg_chat_reveal_stream() },
					{ value: 'final', label: m.stg_chat_reveal_final() }
				]}
				onChange={(chatReveal) => settingsStore.patchGeneral({ chatReveal })}
			/>
		</div>
		<div class="field">
			<span>{m.stg_chat_visibility()}</span>
			<div class="inline">
				<span id="chat-internal-label">{m.stg_chat_internal()}</span>
				<Switch
					id="chat-internal"
					checked={general.showInternalAgentMessages}
					ariaLabelledBy="chat-internal-label"
					onChange={(showInternalAgentMessages) => settingsStore.patchGeneral({ showInternalAgentMessages })}
				/>
			</div>
		</div>
	</div>
	<ChatPreview width={general.chatWidth} reveal={general.chatReveal} internal={general.showInternalAgentMessages} />
</SettingsBlock>

<style>
	.fields { display: flex; flex-wrap: wrap; gap: 12px 22px; margin-top: 10px; }
	.field { display: flex; flex-direction: column; gap: 6px; flex: 1 1 180px; min-width: 0; }
	.field:nth-child(2) { flex: 1.35 1 260px; }
	.field > span { color: var(--ink-muted); font-size: var(--text-label); }
	.inline { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 34px; font-size: var(--text-body); font-weight: 500; }
</style>
