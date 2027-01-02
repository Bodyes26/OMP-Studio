<!-- Companion dentro Generale: scorciatoia per aprirla e a cosa serve (CPN-013, CPN-014). -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconWorkspaceLayout } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import CompanionAbout from './CompanionAbout.svelte';
	import ShortcutRow from './ShortcutRow.svelte';
	import { companionShortcut } from './companionShortcut.svelte.ts';
	import { shortcutText } from './shortcutText.ts';

	let error = $state<string | null>(null);

	onMount(() => void companionShortcut.load());

	async function change(accelerator: string | null): Promise<void> {
		error = null;
		const current = companionShortcut.active ? shortcutText(companionShortcut.active) : m.stg_shortcut_none();
		if (accelerator && settingsStore.capture.enabled && accelerator === settingsStore.capture.shortcut) {
			error = m.stg_shortcut_used_by({ owner: m.settings_nav_capture(), current });
		} else if (!(await companionShortcut.set(accelerator))) {
			error = m.stg_shortcut_taken({ combo: shortcutText(accelerator ?? 'alt+Space'), current });
		}
	}
</script>

<SettingsBlock title={m.stg_companion_title()} icon={IconWorkspaceLayout}>
	<ShortcutRow
		label={m.stg_companion_shortcut()}
		detail={m.stg_companion_shortcut_detail()}
		value={companionShortcut.active}
		custom={companionShortcut.custom}
		{error}
		onRecord={(accelerator) => void change(accelerator)}
		onDefault={() => void change(null)}
	/>
	<CompanionAbout />
</SettingsBlock>
