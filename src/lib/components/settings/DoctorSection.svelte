<!--
	Studio Doctor: i controlli raggruppati con il loro rimedio, i permessi di
	macOS letti dal sistema, il registro di Studio, il rapporto da copiare.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { restartStudio } from '#lib/backend/ompPeerUpdate.svelte.ts';
	import { currentWaitReasons } from '#lib/backend/peerUpdate.svelte.ts';
	import { doctorStore, type DoctorCategory, type DoctorItem } from '#lib/stores/doctor.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { setupFlow, SETUP_STEPS } from '#lib/stores/setupFlow.svelte.ts';
	import { noticeDeck } from '#lib/ui/notices.svelte.ts';
	import {
		IconAgent, IconChevronDown, IconChevronUp, IconDatabase, IconGitBranch,
		IconLockKeyhole, IconPlug, IconRefresh, IconTerminal, IconWarning
	} from '#lib/icons.ts';
	import { revealItemInDir } from '@tauri-apps/plugin-opener';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import PermissionsPanel from './doctor/PermissionsPanel.svelte';
	import PermissionGuide from './doctor/PermissionGuide.svelte';
	import DoctorChecks from './doctor/DoctorChecks.svelte';
	import DoctorTop from './doctor/DoctorTop.svelte';
	import DoctorHelp from './doctor/DoctorHelp.svelte';
	import { PERMISSIONS } from './doctor/permissions.ts';

	type GroupId = 'agents' | 'permissions' | 'projects' | 'terminal' | 'data' | 'providers';
	type Tone = 'ok' | 'warn' | 'bad' | 'run';

	interface Group {
		id: GroupId;
		title: string;
		icon: typeof IconAgent;
		tone: Tone;
		summary: string;
		items: DoctorItem[];
	}

	const activePath = $derived(
		projectStore.activeProject?.lane.workspacePath ||
		projectStore.activeProject?.canonicalProjectPath ||
		undefined
	);

	let expanded = $state<GroupId | null>(null);
	let ranAt = $state<number | null>(null);
	let busy = $state(false);
	let guide = $state<{ ids: string[]; step: number; opened: boolean } | null>(null);
	let known: Record<string, string> = {};
	let focused = false;

	onMount(() => void refresh());

	// Tornando da Impostazioni di Sistema i permessi si rileggono da soli.
	function onFocus() {
		if (focused) void recheckPermissions();
		focused = true;
	}
	$effect(() => {
		window.addEventListener('focus', onFocus);
		return () => window.removeEventListener('focus', onFocus);
	});

	async function refresh() {
		void doctorStore.runDoctor(activePath);
		await Promise.all([recheckPermissions(), checkBusy()]);
		ranAt = Date.now();
		if (!doctorStore.report) void doctorStore.runDoctor(activePath);
	}

	async function recheckPermissions() {
		const before = { ...known };
		await doctorStore.loadPermissions();
		// Un permesso diventato attivo mentre eri in Impostazioni di Sistema
		// arriva al prossimo riavvio di Studio, non subito.
		const granted = doctorStore.permissions
			.filter((item) => item.state === 'granted' && before[item.id] && before[item.id] !== 'granted')
			.map((item) => item.id);
		if (granted.length > 0) {
			doctorStore.restartNeeded = [...new Set([...doctorStore.restartNeeded, ...granted])];
		}
		known = Object.fromEntries(doctorStore.permissions.map((item) => [item.id, item.state]));
	}

	async function checkBusy() {
		try {
			busy = (await currentWaitReasons()).length > 0;
		} catch {
			busy = false;
		}
	}

	async function restart() {
		try {
			await restartStudio();
		} catch (error) {
			noticeDeck.show({ text: String(error), tone: 'error' });
		}
	}

	function installOmp() {
		settingsStore.close();
		const done = SETUP_STEPS.filter((id) => id !== 'engine' && id !== 'summary');
		setupFlow.openAt('return', 'engine', done);
		void setupFlow.runEngineJob('install');
	}

	/** Il rapporto va in una chat nuova, come citazione, senza inviarlo. */
	function askAgent() {
		const text = doctorStore.report?.markdownReport;
		if (!text) return;
		settingsStore.close();
		window.dispatchEvent(new CustomEvent('studio-quote', { detail: { text } }));
	}

	async function openLog() {
		try {
			await revealItemInDir(await invoke<string>('studio_log_path'));
		} catch (error) {
			noticeDeck.show({ text: String(error), tone: 'error' });
		}
	}

	function startGuide(ids: string[]) {
		if (ids.length === 0) return;
		guide = { ids, step: 0, opened: false };
	}

	async function guideNext() {
		if (!guide) return;
		if (!guide.opened) {
			// Prima si apre il pannello del permesso, poi si spiega il resto.
			const meta = PERMISSIONS.find((item) => item.id === guide!.ids[guide!.step]);
			if (meta) await doctorStore.openPermissionPane(meta.id);
			guide = { ...guide, opened: true };
			return;
		}
		guide = { ...guide, step: guide.step + 1, opened: false };
	}

	function guideBack() {
		if (!guide) return;
		if (guide.step > 0 && guide.step < guide.ids.length) guide = { ...guide, step: guide.step - 1, opened: false };
		else guide = null;
	}

	const items = $derived(doctorStore.report?.items ?? []);
	const of = (category: DoctorCategory) => items.filter((item) => item.category === category);
	const worst = (list: DoctorItem[]): Tone =>
		list.some((item) => item.status === 'error') ? 'bad' : list.some((item) => item.status === 'warn') ? 'warn' : 'ok';

	const ompMissing = $derived(items.find((item) => item.id === 'omp_binary')?.status === 'error');
	const failingProvider = $derived(items.find((item) => item.category === 'providers' && item.status === 'error'));
	const missing = $derived(
		PERMISSIONS.filter((meta) => meta.recommended && !doctorStore.skipped.includes(meta.id) &&
			doctorStore.permissions.find((item) => item.id === meta.id)?.state === 'denied')
	);
	const hasPermissions = $derived(doctorStore.permissions.length > 0);
	const restartIds = $derived(doctorStore.restartNeeded.filter((id) =>
		PERMISSIONS.some((meta) => meta.id === id && meta.restart)));

	const run = $derived(doctorStore.loading);
	const tone = (value: Tone): Tone => (run ? 'run' : value);
	const groupItems = $derived({
		agents: of('omp'),
		projects: of('shell_git'),
		terminal: of('pty'),
		data: of('sqlite'),
		providers: of('providers')
	});
	// Il problema piu' urgente si apre da solo.
	const defaultOpen = $derived<GroupId | null>(
		ompMissing ? 'agents'
			: failingProvider ? 'providers'
				: missing.length > 0 || restartIds.length > 0 ? 'permissions'
					: (['agents', 'projects', 'terminal', 'data', 'providers'] as const)
						.find((id) => worst(groupItems[id]) !== 'ok') ?? null
	);
	const openGroup = $derived(expanded ?? defaultOpen);

	const summary = (category: DoctorCategory, ok: string, loading: string): string => {
		if (run) return m.stg_dr_g_run();
		const list = of(category);
		if (category === 'providers' && failingProvider) return m.stg_dr_g_warn_providers();
		if (category === 'omp' && ompMissing) return m.stg_dr_g_bad_omp();
		const bad = list.find((item) => item.status !== 'ok');
		return bad ? (bad.recommendation ?? bad.name) : ok;
	};

	const groups = $derived<Group[]>(([
		{ id: 'agents', title: m.stg_dr_g_agents(), icon: IconAgent, tone: tone(worst(groupItems.agents)), summary: summary('omp', m.stg_dr_g_ok_agents(), ''), items: groupItems.agents },
		{
			id: 'permissions', title: m.stg_dr_g_perms(), icon: IconLockKeyhole,
			tone: tone(restartIds.length > 0 || missing.length > 0 ? 'warn' : 'ok'),
			summary: restartIds.length > 0 ? m.stg_dr_pm_restart_only()
				: missing.length === 2 ? m.stg_dr_pm_missing_two()
					: missing.length === 1 ? m.stg_dr_pm_missing_one({ name: missing[0].label().toLocaleLowerCase() })
						: m.stg_dr_pm_ok_desc(),
			items: []
		},
		{ id: 'projects', title: m.stg_dr_g_projects(), icon: IconGitBranch, tone: tone(worst(groupItems.projects)), summary: summary('shell_git', m.stg_dr_g_ok_projects(), ''), items: groupItems.projects },
		{ id: 'terminal', title: m.stg_dr_g_term(), icon: IconTerminal, tone: tone(worst(groupItems.terminal)), summary: summary('pty', m.stg_dr_g_ok_term(), ''), items: groupItems.terminal },
		{ id: 'data', title: m.stg_dr_g_data(), icon: IconDatabase, tone: tone(worst(groupItems.data)), summary: summary('sqlite', m.stg_dr_g_ok_data(), ''), items: groupItems.data },
		{ id: 'providers', title: m.stg_dr_g_providers(), icon: IconPlug, tone: tone(worst(groupItems.providers)), summary: summary('providers', m.stg_dr_g_ok_providers(), ''), items: groupItems.providers }
	] as Group[]).filter((group) => group.id !== 'permissions' || hasPermissions));

	const topTone = $derived<'ok' | 'warn' | 'bad' | 'run'>(
		run || !doctorStore.report ? 'run'
			: ompMissing ? 'bad'
				: failingProvider ? 'bad'
					: missing.length > 0 || restartIds.length > 0 || doctorStore.report.overallStatus !== 'ok' ? 'warn'
						: 'ok'
	);
	const when = $derived(ranAt ? new Date(ranAt).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' }) : m.stg_dr_now());
	const system = $derived(doctorStore.report?.system ?? null);
</script>

<SettingsPage section="doctor">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary recheck" disabled={run} onclick={refresh}>
			{#if run}<StatusMark status="running" />{:else}<IconRefresh />{/if}
			<span>{run ? m.stg_dr_checking() : m.stg_dr_recheck()}</span>
		</button>
	{/snippet}
	{#snippet children()}
		<DoctorTop
			tone={topTone}
			{ompMissing}
			failingProvider={failingProvider}
			missingNames={missing.map((meta) => meta.label())}
			restarting={restartIds.length > 0}
			{busy}
			{when}
			onRun={refresh}
			onInstall={installOmp}
			onFix={() => startGuide(missing.map((meta) => meta.id))}
			onSkip={() => (doctorStore.skipped = [...doctorStore.skipped, ...missing.map((meta) => meta.id)])}
			onProviders={() => settingsStore.openSection('providers')}
			onAsk={askAgent}
			onRestart={restart}
		/>

		{#if doctorStore.error && !doctorStore.report}
			<div class="error">
				<IconWarning />
				<span><strong>{m.settings_doctor_run_error()}</strong>{doctorStore.error}</span>
				<button type="button" class="ui-button ui-button-secondary" onclick={refresh}>{m.git_btn_retry()}</button>
			</div>
		{/if}

		{#if guide}
			<PermissionGuide
				items={guide.ids.flatMap((id) => PERMISSIONS.filter((meta) => meta.id === id))}
				step={guide.step}
				opened={guide.opened}
				{busy}
				onStep={guideNext}
				onBack={guideBack}
				onClose={() => (guide = null)}
				onRestart={restart}
			/>
		{:else}
			<ul class="groups">
				{#each groups as group (group.id)}
					{@const Icon = group.icon}
					{@const open = openGroup === group.id}
					<li class={group.tone} class:open>
						<button type="button" class="head" aria-expanded={open} aria-controls={`doctor-${group.id}`} onclick={() => (expanded = open ? null : group.id)}>
							<span class="mark">
								{#if group.tone === 'run'}<StatusMark status="running" />
								{:else if group.tone === 'ok'}<StatusMark status="completed" />
								{:else if group.tone === 'warn'}<StatusMark status="attention" active={false} />
								{:else}<StatusMark status="failed" />{/if}
							</span>
							<span class="icon"><Icon /></span>
							<span class="copy"><strong>{group.title}</strong><small>{group.summary}</small></span>
							{#if open}<IconChevronUp />{:else}<IconChevronDown />{/if}
						</button>
						{#if open}
							<div class="body" id={`doctor-${group.id}`}>
								{#if group.id === 'permissions'}
									<PermissionsPanel
										items={doctorStore.permissions}
										restartNeeded={doctorStore.restartNeeded}
										skipped={doctorStore.skipped}
										onOpenPane={(id) => void doctorStore.openPermissionPane(id)}
										onGuide={startGuide}
									/>
								{:else}
									<DoctorChecks items={group.items} />
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		<DoctorHelp {ompMissing} onAsk={askAgent} onOpenLog={openLog} />

		{#if system}
			<p class="version">{m.stg_dr_version({ studio: system.studioVersion, system: system.productVersion ?? system.osVersion, arch: system.arch })}</p>
		{/if}
	{/snippet}
</SettingsPage>

<style>
	.recheck { display: inline-flex; align-items: center; gap: 6px; --icon-size: 14px; }
	.error { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--danger); border-radius: var(--radius-lg); color: var(--danger); font-size: var(--text-label); --icon-size: 16px; }
	.error span { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
	.groups { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised); overflow: hidden; }
	.groups li { border-bottom: 1px solid var(--line); }
	.groups li:last-child { border-bottom: 0; }
	.head { display: flex; align-items: center; gap: 10px; width: 100%; padding: 11px 14px; border: 0; background: none; color: var(--ink-muted); font: inherit; text-align: left; cursor: pointer; --icon-size: 16px; }
	.head:hover { background: var(--bg-hover); }
	.head:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.mark { display: inline-flex; flex: none; }
	.icon { display: inline-flex; flex: none; color: var(--ink-muted); }
	.copy { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
	.copy strong { font-size: var(--text-label); font-weight: 600; color: var(--ink); }
	.copy small { color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.4; }
	.body { padding: 0 14px 12px 44px; }
	.version { margin: 0; color: var(--ink-faint); font-size: var(--text-caption); font-variant-numeric: tabular-nums; }
	@media (max-width: 620px) { .body { padding-left: 14px; } }
</style>
