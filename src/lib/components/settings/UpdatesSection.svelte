<!--
	Aggiornamenti (AGG-001…016): la stessa vista della finestra, dentro la
	pagina, con canale e controllo automatico. Riusa `updateCenter` e gli
	store degli aggiornatori: qui non si decide nulla, si mostra.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconSparkles } from '#lib/icons.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import UpdateView from '../updates/UpdateView.svelte';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { studioUpdaterStore } from '#lib/stores/studioUpdater.svelte.ts';
	import { updateCenter } from '#lib/stores/updateCenter.svelte.ts';
	import { backgroundJobs } from '#lib/stores/backgroundJobs.svelte.ts';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsBlock from './parts/SettingsBlock.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';

	// La pagina e la finestra della barra in basso non si sovrappongono.
	// Dentro `untrack`: `embed` azzera e rilegge stati dello store, e un effetto
	// che li ascolta si riattiverebbe all'infinito.
	$effect(() => {
		untrack(() => updateCenter.embed(true));
		return () => untrack(() => updateCenter.embed(false));
	});

	const channel = $derived(studioUpdaterStore.channel);
	const channelLocked = $derived(studioUpdaterStore.channelChangeDisabled);
	const ahead = $derived(studioUpdaterStore.updateInfo?.ahead_of_channel === true);
	const job = $derived(settingsStore.backgroundJobs.jobs.updateCheck);
	const jobsOff = $derived(!settingsStore.backgroundJobs.enabled || backgroundJobs.allPaused);

	const channelDetail = $derived.by(() => {
		if (channelLocked) return m.stg_up_channel_locked();
		if (channel === 'nightly') return m.stg_up_channel_nightly();
		if (ahead) return m.stg_up_channel_ahead({ version: studioUpdaterStore.currentVersion ?? '' });
		return m.stg_up_channel_stable();
	});

	const autoDetail = $derived.by(() => {
		if (!job.enabled) return m.stg_up_auto_off();
		if (jobsOff) return m.stg_up_auto_jobs_off();
		return m.stg_up_auto_on();
	});

	function setAuto(value: boolean) {
		settingsStore.updateBackgroundJob('updateCheck', { enabled: value });
		// Accendendolo ora si controlla subito, senza aspettare l'avvio.
		if (value) backgroundJobs.runNow('updateCheck');
	}
</script>

<SettingsPage section="updates">
	{#snippet children()}
		<div class="upBox">
			<UpdateView inline />
		</div>
		<SettingsBlock title={m.stg_up_channel_title()}>
			<SettingsRow label={m.stg_up_channel_row()} detail={channelDetail}>
				{#snippet control({ labelId, detailId })}
					<Segmented
						boxed
						disabled={channelLocked}
						value={channel}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						options={[
							{ value: 'stable' as const, label: m.updates_channel_stable() },
							{ value: 'nightly' as const, label: 'Nightly' }
						]}
						onChange={(value) => void studioUpdaterStore.setChannel(value)}
					/>
				{/snippet}
			</SettingsRow>
			<SettingsRow label={m.stg_up_auto_title()} detail={autoDetail}>
				{#snippet control({ labelId, detailId })}
					<Switch
						checked={job.enabled}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={setAuto}
					/>
				{/snippet}
			</SettingsRow>
		</SettingsBlock>
		<button type="button" class="news" onclick={() => updateCenter.showNews()}>
			<span class="icon" aria-hidden="true"><IconSparkles /></span>
			<span class="copy">
				<strong>{m.updates_news()}</strong>
				<small>{updateCenter.unread > 0 ? m.stg_up_news_count({ count: updateCenter.unread }) : m.stg_up_news_all()}</small>
			</span>
		</button>
	{/snippet}
</SettingsPage>

<style>
	.upBox { border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-sunken); overflow: hidden; }
	.news { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid transparent; border-radius: var(--radius-lg); background: var(--bg-raised); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
	.news:hover { border-color: var(--line-strong); }
	.news:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.icon { display: inline-flex; color: var(--brand-ink); --icon-size: 15px; }
	.copy { display: flex; flex-direction: column; gap: 2px; }
	strong { font-size: var(--text-label); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
</style>
