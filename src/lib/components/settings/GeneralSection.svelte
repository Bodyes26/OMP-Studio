<script lang="ts">
	import {
		settingsStore,
		type DefaultSurface,
		type CloseWithQueuedTasks,
		type ChatWidth,
		type ChatReveal,
		type StreamingBehavior,
		type QueueMode,
		type InterruptMode,
		type CacheWarmingMode,
		type LanguagePreference
	} from '#lib/stores/settings.svelte.ts';
	import { invoke } from '#lib/backend/ipc.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { browseCompletions, browseParentPath, type BrowseEntry, type BrowseListing } from '#lib/stores/pathBrowser.ts';
	import { studioUpdaterStore } from '#lib/stores/studioUpdater.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Switch from '#lib/ui/Switch.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';

	/**
	 * Cartella dei progetti (COM-014): la riga mostra una bozza scrivibile con
	 * completamento, «Sfoglia» piega lo sfogliatore sotto la riga e il valore
	 * entra nello store solo con «Usa questa cartella». Nessun dialogo del
	 * sistema, e nessun salvataggio a ogni tasto.
	 */
	let rootDraft = $state(projectStore.projectRoot);
	let isRootBrowserOpen = $state(false);
	let completionBase = $state(projectStore.projectRoot);
	let completionEntries = $state<BrowseEntry[]>([]);
	let completionRequest = 0;

	// Il completamento guarda la cartella in cui si sta scrivendo, non solo la
	// radice salvata: chi cambia cartella scrive un percorso nuovo.
	const rootCompletions = $derived(
		browseCompletions(rootDraft, completionBase, completionEntries)
	);

	$effect(() => {
		const saved = projectStore.projectRoot;
		rootDraft = saved;
	});

	$effect(() => {
		const draft = rootDraft.trim();
		// Solo percorsi assoluti: un testo relativo non ha una cartella da leggere.
		if (!/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(draft)) return;
		const parent = browseParentPath(draft) ?? projectStore.projectRoot;
		if (!parent) return;
		const token = ++completionRequest;
		// Un tasto per volta non deve accodare una lettura per ogni carattere.
		const timer = window.setTimeout(() => {
			void loadCompletions(parent, token);
		}, 150);
		return () => window.clearTimeout(timer);
	});

	async function loadCompletions(path: string, token: number): Promise<void> {
		try {
			const listing = await invoke<BrowseListing>('fs_browse', { path, mode: 'folders' });
			if (token !== completionRequest) return;
			completionBase = listing.path;
			completionEntries = listing.entries;
		} catch {
			if (token !== completionRequest) return;
			completionBase = path;
			completionEntries = [];
		}
	}

	function useRoot(path: string): void {
		const next = path.trim();
		if (!next) return;
		projectStore.setProjectRoot(next);
		isRootBrowserOpen = false;
	}
</script>

<div class="settings-section">
	<div class="section-header">
		<h4>{m.settings_nav_general()}</h4>
		<button type="button" class="ui-button ui-button-secondary" onclick={() => settingsStore.reset('general')}>{m.settings_section_reset()}</button>
	</div>

	<div class="section-group">
		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-language" id="settings-language-label" class="form-row-label">{m.settings_language_title()}</label>
				<span id="settings-language-desc" class="form-row-desc">{m.settings_language_description()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-language"
					class="ui-select"
					value={settingsStore.general.language}
					aria-labelledby="settings-language-label"
					aria-describedby="settings-language-desc"
					onchange={(e) => settingsStore.patchGeneral({ language: (e.currentTarget as HTMLSelectElement).value as LanguagePreference })}
				>
					<option value="system">{m.settings_language_system()}</option>
					<option value="it">{m.settings_language_italian()}</option>
					<option value="en">{m.settings_language_english()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-default-surface" id="settings-default-surface-label" class="form-row-label">{m.settings_general_start_surface_title()}</label>
				<span id="settings-default-surface-desc" class="form-row-desc">{m.settings_general_start_surface_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-default-surface"
					class="ui-select"
					value={settingsStore.general.defaultSurface}
					aria-labelledby="settings-default-surface-label"
					aria-describedby="settings-default-surface-desc"
					onchange={(e) => settingsStore.patchGeneral({ defaultSurface: (e.currentTarget as HTMLSelectElement).value as DefaultSurface })}
				>
					<option value="terminal">{m.settings_general_terminal()}</option>
					<option value="gui">{m.settings_general_editor_gui()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-close-queue" id="settings-close-queue-label" class="form-row-label">{m.settings_general_close_queue_title()}</label>
				<span id="settings-close-queue-desc" class="form-row-desc">{m.settings_general_close_queue_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-close-queue"
					class="ui-select"
					value={settingsStore.general.closeWithQueuedTasks}
					aria-labelledby="settings-close-queue-label"
					aria-describedby="settings-close-queue-desc"
					onchange={(e) => settingsStore.patchGeneral({ closeWithQueuedTasks: (e.currentTarget as HTMLSelectElement).value as CloseWithQueuedTasks })}
				>
					<option value="ask">{m.settings_general_ask_confirmation()}</option>
					<option value="keep">{m.settings_general_keep_queue()}</option>
					<option value="discard">{m.settings_general_discard_queue()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-chat-width" id="settings-chat-width-label" class="form-row-label">{m.settings_general_chat_width_title()}</label>
				<span id="settings-chat-width-desc" class="form-row-desc">{m.settings_general_chat_width_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-chat-width"
					class="ui-select"
					value={settingsStore.general.chatWidth}
					aria-labelledby="settings-chat-width-label"
					aria-describedby="settings-chat-width-desc"
					onchange={(e) => settingsStore.patchGeneral({ chatWidth: (e.currentTarget as HTMLSelectElement).value as ChatWidth })}
				>
					<option value="readable">{m.settings_general_chat_readable()}</option>
					<option value="full">{m.settings_general_chat_full()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-chat-reveal" id="settings-chat-reveal-label" class="form-row-label">{m.settings_general_chat_reveal_title()}</label>
				<span id="settings-chat-reveal-desc" class="form-row-desc">{m.settings_general_chat_reveal_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-chat-reveal"
					class="ui-select"
					value={settingsStore.general.chatReveal}
					aria-labelledby="settings-chat-reveal-label"
					aria-describedby="settings-chat-reveal-desc"
					onchange={(e) => settingsStore.patchGeneral({ chatReveal: (e.currentTarget as HTMLSelectElement).value as ChatReveal })}
				>
					<option value="blur">{m.settings_general_chat_reveal_blur()}</option>
					<option value="stream">{m.settings_general_chat_reveal_stream()}</option>
					<option value="final">{m.settings_general_chat_reveal_final()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<span id="settings-browser-path-label" class="form-row-label">{m.bpath_design_setting()}</span>
				<span id="settings-browser-path-desc" class="form-row-desc">{m.bpath_design_desc()}</span>
			</div>
			<div class="form-row-control">
				<Switch
					id="settings-browser-path"
					checked={settingsStore.general.browserPathInDesign}
					ariaLabelledBy="settings-browser-path-label"
					ariaDescribedBy="settings-browser-path-desc"
					onChange={(browserPathInDesign) => settingsStore.patchGeneral({ browserPathInDesign })}
				/>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<span id="settings-internal-messages-label" class="form-row-label">{m.settings_general_internal_messages_title()}</span>
				<span id="settings-internal-messages-desc" class="form-row-desc">{m.settings_general_internal_messages_desc()}</span>
			</div>
			<div class="form-row-control">
				<Switch
					id="settings-internal-messages"
					checked={settingsStore.general.showInternalAgentMessages}
					ariaLabelledBy="settings-internal-messages-label"
					ariaDescribedBy="settings-internal-messages-desc"
					onChange={(checked) => settingsStore.patchGeneral({ showInternalAgentMessages: checked })}
				/>
			</div>
		</div>
	</div>

	<div class="section-group">
		<div class="form-row">
			<div class="form-row-copy">
				<span id="settings-sidebar-collapsed-label" class="form-row-label">{m.settings_general_sidebar_title()}</span>
				<span id="settings-sidebar-collapsed-desc" class="form-row-desc">{m.settings_general_sidebar_desc()}</span>
			</div>
			<div class="form-row-control">
				<Switch
					id="settings-sidebar-collapsed"
					checked={!settingsStore.general.sidebarCollapsed}
					ariaLabelledBy="settings-sidebar-collapsed-label"
					ariaDescribedBy="settings-sidebar-collapsed-desc"
					onChange={(checked) => settingsStore.patchGeneral({ sidebarCollapsed: !checked })}
				/>
			</div>
		</div>
	</div>

	<div class="section-group">
		<div class="form-row">
			<div class="form-row-copy">
				<span class="form-row-label">{m.settings_general_project_folder_title()}</span>
				<span class="form-row-desc">{m.settings_general_project_folder_desc()}</span>
			</div>
			<div class="form-row-control root-control">
				<input
					class="ui-input root-input"
					type="text"
					spellcheck="false"
					autocomplete="off"
					aria-label={m.settings_general_project_folder_title()}
					bind:value={rootDraft}
				/>
				<button
					type="button"
					class="ui-button ui-button-secondary"
					aria-expanded={isRootBrowserOpen}
					onclick={() => (isRootBrowserOpen = !isRootBrowserOpen)}
				>
					{m.settings_general_browse_folder()}
				</button>
			</div>
		</div>

		{#if rootCompletions.length > 0 || rootDraft.trim() !== projectStore.projectRoot}
			<div class="root-assist">
				{#each rootCompletions as completion (completion)}
					<button
						type="button"
						class="root-completion"
						onclick={() => (rootDraft = `${completion}/`)}
					>
						{completion}
					</button>
				{/each}
				{#if rootDraft.trim() !== projectStore.projectRoot}
					<div class="root-actions">
						<button
							type="button"
							class="ui-button ui-button-primary"
							disabled={!rootDraft.trim()}
							onclick={() => useRoot(rootDraft)}
						>
							{m.settings_general_use_folder()}
						</button>
						<button
							type="button"
							class="ui-button ui-button-ghost"
							onclick={() => (rootDraft = projectStore.projectRoot)}
						>
							{m.common_cancel()}
						</button>
					</div>
				{/if}
			</div>
		{/if}

		{#if isRootBrowserOpen}
			<div class="tray-in">
				<div class="tray-fold-inner">
					<div class="root-browser">
						<PathBrowser
							mode="folders"
							showMachine={false}
							startPath={projectStore.projectRoot}
							actionLabel={m.settings_general_use_folder()}
							height={240}
							onSelect={(selection) => {
								const path = selection.paths[0];
								if (path) useRoot(path);
							}}
							onCancel={() => (isRootBrowserOpen = false)}
						/>
					</div>
				</div>
			</div>
		{/if}
	</div>

	<div class="section-group">
		<div class="form-row">
			<div class="form-row-copy">
				<span id="settings-update-channel-label" class="form-row-label">{m.settings_general_update_channel_title()}</span>
				<span id="settings-update-channel-desc" class="form-row-desc">{m.settings_general_update_channel_desc()}</span>
			</div>
			<div class="form-row-control">
				<Segmented
					mode="radiogroup"
					disabled={studioUpdaterStore.channelChangeDisabled}
					value={studioUpdaterStore.channel}
					ariaLabelledBy="settings-update-channel-label"
					ariaDescribedBy="settings-update-channel-desc"
					options={[
						{ value: 'stable', label: m.settings_general_stable() },
						{ value: 'nightly', label: 'Nightly' }
					]}
					onChange={(val) => void studioUpdaterStore.setChannel(val as 'stable' | 'nightly')}
				/>
			</div>
		</div>
	</div>

	<div class="section-group">
		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-submit-behavior" id="settings-submit-behavior-label" class="form-row-label">{m.settings_general_submit_behavior_title()}</label>
				<span id="settings-submit-behavior-desc" class="form-row-desc">{m.settings_general_submit_behavior_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-submit-behavior"
					class="ui-select"
					value={settingsStore.general.defaultStreamingBehavior}
					aria-labelledby="settings-submit-behavior-label"
					aria-describedby="settings-submit-behavior-desc"
					onchange={(e) => settingsStore.patchGeneral({ defaultStreamingBehavior: (e.currentTarget as HTMLSelectElement).value as StreamingBehavior })}
				>
					<option value="steer">{m.settings_general_steer_option()}</option>
					<option value="followUp">{m.settings_general_follow_up_option()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-steer-dequeue" id="settings-steer-dequeue-label" class="form-row-label">{m.settings_general_steer_dequeue_title()}</label>
				<span id="settings-steer-dequeue-desc" class="form-row-desc">{m.settings_general_steer_dequeue_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-steer-dequeue"
					class="ui-select"
					value={settingsStore.general.steeringMode}
					aria-labelledby="settings-steer-dequeue-label"
					aria-describedby="settings-steer-dequeue-desc"
					onchange={(e) => settingsStore.patchGeneral({ steeringMode: (e.currentTarget as HTMLSelectElement).value as QueueMode })}
				>
					<option value="one-at-a-time">{m.settings_general_one_per_turn()}</option>
					<option value="all">{m.settings_general_all_together()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-follow-up-dequeue" id="settings-follow-up-dequeue-label" class="form-row-label">{m.settings_general_follow_up_dequeue_title()}</label>
				<span id="settings-follow-up-dequeue-desc" class="form-row-desc">{m.settings_general_follow_up_dequeue_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-follow-up-dequeue"
					class="ui-select"
					value={settingsStore.general.followUpMode}
					aria-labelledby="settings-follow-up-dequeue-label"
					aria-describedby="settings-follow-up-dequeue-desc"
					onchange={(e) => settingsStore.patchGeneral({ followUpMode: (e.currentTarget as HTMLSelectElement).value as QueueMode })}
				>
					<option value="one-at-a-time">{m.settings_general_one_per_turn()}</option>
					<option value="all">{m.settings_general_all_together()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-tool-interrupt" id="settings-tool-interrupt-label" class="form-row-label">{m.settings_general_tool_interrupt_title()}</label>
				<span id="settings-tool-interrupt-desc" class="form-row-desc">{m.settings_general_tool_interrupt_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-tool-interrupt"
					class="ui-select"
					value={settingsStore.general.interruptMode}
					aria-labelledby="settings-tool-interrupt-label"
					aria-describedby="settings-tool-interrupt-desc"
					onchange={(e) => settingsStore.patchGeneral({ interruptMode: (e.currentTarget as HTMLSelectElement).value as InterruptMode })}
				>
					<option value="immediate">{m.settings_general_immediate()}</option>
					<option value="wait">{m.settings_general_wait_turn_end()}</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<label for="settings-cache-warming" id="settings-cache-warming-label" class="form-row-label">{m.settings_general_cache_warming_title()}</label>
				<span id="settings-cache-warming-desc" class="form-row-desc">{m.settings_general_cache_warming_desc()}</span>
			</div>
			<div class="form-row-control">
				<select
					id="settings-cache-warming"
					class="ui-select"
					value={settingsStore.general.cacheWarming}
					aria-labelledby="settings-cache-warming-label"
					aria-describedby="settings-cache-warming-desc"
					onchange={(e) => void settingsStore.setCacheWarming((e.currentTarget as HTMLSelectElement).value as CacheWarmingMode)}
				>
					<option value="off">{m.settings_general_cache_warming_off()}</option>
					<option value="streaming">{m.settings_general_cache_warming_streaming()}</option>
					<option value="idle">{m.settings_general_cache_warming_idle()}</option>
				</select>
			</div>
		</div>
	</div>
</div>

<style>
	.settings-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-4);
	}

	.section-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--line);
	}

	.section-header h4 {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--ink);
	}

	.section-group {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.form-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-3);
		border-bottom: 1px solid var(--line);
	}

	.form-row:last-child {
		border-bottom: none;
	}

	.form-row-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.form-row-label {
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink);
	}

	.form-row-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.root-control {
		flex: 0 1 400px;
		min-width: 0;
		justify-content: flex-end;
	}

	.root-input {
		flex: 1 1 auto;
		min-width: 140px;
		width: auto;
		height: 28px;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}

	.root-assist {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 0 var(--space-3) var(--space-3);
	}

	.root-completion {
		align-self: flex-start;
		max-width: 100%;
		padding: 4px 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		text-align: left;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}

	.root-completion:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.root-actions {
		display: flex;
		gap: var(--space-2);
		margin-top: 2px;
	}

	.root-browser {
		padding: 0 var(--space-3) var(--space-3);
	}

	.form-row-control {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.form-row-control.root-control {
		flex-shrink: 1;
	}

	.form-row-control select {
		min-width: 180px;
	}


</style>
