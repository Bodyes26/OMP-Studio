<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import SettingsPage from './parts/SettingsPage.svelte';
	import InstructionFiles from './chat/InstructionFiles.svelte';
	import ReadingSettings from './chat/ReadingSettings.svelte';
	import SendingSettings from './chat/SendingSettings.svelte';
</script>

<SettingsPage section="chat" intro={false}>
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => settingsStore.reset('chat')}>
			{m.stg_reset()}
		</button>
	{/snippet}
	{#snippet children()}
		<ReadingSettings />
		<SendingSettings />
		<InstructionFiles />
	{/snippet}
</SettingsPage>
