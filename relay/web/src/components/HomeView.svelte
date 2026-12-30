<!--
  HomeView.svelte — Schermata principale V3 (S-01…S-11, S-27).
  Un elenco solo con i progetti di tutte le macchine abbinate: testata con
  macchine a sinistra e quote dei provider in uso a destra, niente «+ Nuovo».
  In fondo un solo pulsante pieno «Nuova chat». Un progetto con un ramo al
  lavoro o in attesa si apre da solo una volta; gli altri si aprono e si
  chiudono a piacere, anche piu di uno insieme. Gli ingressi Coda, Design e
  Storico sono nell'espansione; lo storico resta il foglio esistente.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { t } from '../i18n.ts';
	import { connection } from '../connection.svelte.ts';
	import { navigation } from '../navigation.svelte.ts';
	import { workSheet } from '../work.svelte.ts';
	import { queue } from '../queue.svelte.ts';
	import { designs, isPendingDesign } from '../designs.svelte.ts';
	import {
		copyForMachine,
		groupProjects,
		machineOptions,
		mergedLanes,
		proposedMachine,
		quotaSections as quotaSectionsOf,
		reachableCopies,
		type MachineOption,
		type ProjectGroup
	} from '../multiMachine.ts';
	import QuotaStrip from './QuotaStrip.svelte';
	import ProjectRow from './ProjectRow.svelte';
	import MachinePickSheet from './MachinePickSheet.svelte';
	import MachinesSheet from './MachinesSheet.svelte';
	import QuotaSheet from './QuotaSheet.svelte';
	import ProjectHistorySheet from './ProjectHistorySheet.svelte';
	import ProjectSheet from './ProjectSheet.svelte';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import { IconFolder, IconPlus, IconRefresh } from '../icons.ts';
	import { listReorder } from '../motion.ts';

	let {
		onOpenSettings
	}: {
		onOpenSettings: () => void;
	} = $props();

	// Piu progetti possono restare aperti insieme; la chiave e' quella del gruppo.
	let openKeys = $state<Record<string, boolean>>({});
	// Scelta della macchina per la nuova chat, ricordata per progetto.
	let machineChoice = $state<Record<string, string>>({});
	let machinePickKey = $state<string | null>(null);

	let showMachinesSheet = $state(false);
	let showQuotaSheet = $state(false);
	let historyKey = $state<string | null>(null);
	let projectSheetHostId = $state<string | null>(null);
	let retrying = $state(false);
	let retryTimer: ReturnType<typeof setTimeout> | undefined;

	const groups = $derived(groupProjects(connection.hosts, connection.hostStates));
	const net = $derived(connection.status === 'connected');
	const offlineHosts = $derived(connection.hosts.filter((host) => !host.online));
	const machinesLabel = $derived(
		connection.hosts.length === 1
			? t('homeMachinesOne')
			: t('homeMachinesMany', { count: connection.hosts.length })
	);
	const offlineLabel = $derived(
		offlineHosts.length === 1
			? t('homeMachinesOffOne')
			: t('homeMachinesOffMany', { count: offlineHosts.length })
	);
	const quotaSections = $derived(quotaSectionsOf(connection.hosts, connection.hostStates));
	const historyGroup = $derived(groups.find((group) => group.key === historyKey) ?? null);
	const machinePickGroup = $derived(groups.find((group) => group.key === machinePickKey) ?? null);

	// Le tavole sono nell'archivio della macchina scelta, non nella coda replicata.
	function onlineCopy(group: ProjectGroup) {
		const selected = machineFor(group);
		return selected?.online ? selected.copy : reachableCopies(group)[0] ?? group.primary;
	}

	function machineFor(group: ProjectGroup): MachineOption | null {
		const options = machineOptions(group);
		const chosen = options.find((option) => option.id === machineChoice[group.key]);
		if (chosen?.online) return chosen;
		const proposed = proposedMachine(group);
		if (proposed) return proposed;
		return options.find((option) => option.online) ?? chosen ?? options[0] ?? null;
	}

	interface DesignInfo {
		count: number;
		choice: boolean;
	}

	// Conteggio dei design per gli ingressi in fondo a ogni progetto.
	const designInfo = $derived.by(() => {
		const map = new Map<string, DesignInfo>();
		for (const group of groups) {
			const copy = onlineCopy(group);
			const list = designs.list(copy.hostId, copy.project.id);
			map.set(group.key, { count: list.length, choice: list.some(isPendingDesign) });
		}
		return map;
	});

	// Un ramo che lavora o aspetta apre il progetto da solo, una volta sola:
	// poi comanda chi lo chiude (S-09).
	const seenActive = new Set<string>();
	$effect(() => {
		for (const group of groups) {
			for (const entry of mergedLanes(group)) {
				if (entry.status === 'idle') continue;
				const key = `${entry.copy.hostId}\0${entry.copy.project.id}\0${entry.lane.id}`;
				if (seenActive.has(key)) continue;
				seenActive.add(key);
				if (!openKeys[group.key]) openKeys = { ...openKeys, [group.key]: true };
			}
		}
	});

	// I conteggi dei design arrivano dalla macchina che possiede il progetto e
	// si caricano una volta per copia raggiungibile.
	const requestedDesigns = new Set<string>();
	$effect(() => {
		if (connection.status !== 'connected') {
			requestedDesigns.clear();
			return;
		}
		for (const group of groups) {
			const copy = onlineCopy(group);
			if (!copy.online || !connection.hosts.find(host => host.id === copy.hostId)?.features.includes('design')) continue;
			const key = `${copy.hostId}\0${copy.project.id}`;
			if (requestedDesigns.has(key)) continue;
			requestedDesigns.add(key);
			void designs.load(copy.hostId, copy.project.id).then(() => {
				// Un errore non blocca il conteggio: si riprova al prossimo stato.
				if (designs.projectState(copy.hostId, copy.project.id).error) requestedDesigns.delete(key);
			});
		}
	});

	function toggleGroup(key: string): void {
		openKeys = { ...openKeys, [key]: !openKeys[key] };
	}

	function handleOpenBranch(hostId: string, projectId: string, laneId: string): void {
		navigation.openChat({ hostId, projectId, laneId });
	}

	/** Nuova chat su un progetto: parte dalla macchina scelta o proposta. */
	function openNewChat(group: ProjectGroup, machineId: string | null): void {
		const option = machineId
			? machineOptions(group).find((candidate) => candidate.id === machineId)
			: null;
		const copy = option ? copyForMachine(group, option.id) : undefined;
		const target = copy ?? group.primary;
		workSheet.openNew({ hostId: target.hostId, projectId: target.project.id });
		if (option) workSheet.applyMachine(option.id);
	}

	/** Progetto solo su macchine spente: si apre il foglio per mettere in coda. */
	function enqueueWork(group: ProjectGroup): void {
		workSheet.openNew({ hostId: group.primary.hostId, projectId: group.primary.project.id });
	}

	function openQueue(group: ProjectGroup): void {
		const copy = onlineCopy(group);
		queue.open(copy.hostId, copy.project.id);
	}

	function openDesigns(group: ProjectGroup): void {
		const copy = onlineCopy(group);
		designs.open(copy.hostId, copy.project.id);
	}

	function openHistory(group: ProjectGroup): void {
		historyKey = group.key;
	}

	function openProjectFromEmpty(): void {
		if (!net) return;
		const host = connection.hosts.find((candidate) => candidate.online);
		if (host) projectSheetHostId = host.id;
	}

	function retry(): void {
		if (retrying) return;
		retrying = true;
		connection.reconnectImmediate();
		if (retryTimer) clearTimeout(retryTimer);
		retryTimer = setTimeout(() => {
			retrying = false;
		}, 1200);
	}

	$effect(() => {
		if (retrying && connection.status === 'connected') retrying = false;
	});

	onDestroy(() => {
		if (retryTimer) clearTimeout(retryTimer);
	});
</script>

<main class="home" aria-label={t('projects')}>
	<header class="hm-head">
		<div class="hm-top">
			<h1 class="hm-title">{t('projects')}</h1>
		</div>

		<div class="hm-sub">
			<button
				type="button"
				class="hm-mach"
				onclick={() => (showMachinesSheet = true)}
				data-testid="machines"
				aria-label={t('machinesTitle')}
			>
				<MachineGlyph kind={offlineHosts.length === 0 ? 'remote' : 'offline'} size={15} />
				<span class="trunc">{machinesLabel}</span>
				{#if offlineHosts.length > 0 && net}
					<b>{offlineLabel}</b>
				{/if}
			</button>

			<!-- Quote dei provider usati dai rami non fermi di tutte le macchine -->
			<QuotaStrip
				sections={quotaSections}
				offlineCount={offlineHosts.length}
				onOpenQuotaSheet={() => (showQuotaSheet = true)}
			/>
		</div>

		{#if !net}
			<div class="hm-off">
				<span>{t('homeOfflineNote')}</span>
				<button type="button" class="hm-link" onclick={retry}>
					{#if retrying}
						<span class="hm-spin" role="status" aria-label={t('refreshing')}></span>
					{:else}
						<IconRefresh />
					{/if}
					<span>{t('homeRetry')}</span>
				</button>
			</div>
		{/if}
	</header>

	<div class="hm-wrap">
		<div class="hm-scroll">
			{#if groups.length > 0}
				{#each groups as group (group.key)}
					{@const info = designInfo.get(group.key)}
					<div class="hm-list-item" animate:listReorder>
						<ProjectRow
							{group}
							isExpanded={Boolean(openKeys[group.key])}
							machine={machineFor(group)}
							designsCount={info?.count ?? 0}
							hasDesignChoice={info?.choice ?? false}
							onToggleExpand={() => toggleGroup(group.key)}
							onOpenBranch={handleOpenBranch}
							onNewChat={(machineId) => openNewChat(group, machineId)}
							onPickMachine={() => (machinePickKey = group.key)}
							onEnqueue={() => enqueueWork(group)}
							onOpenQueue={() => openQueue(group)}
							onOpenDesigns={() => openDesigns(group)}
							onOpenHistory={() => openHistory(group)}
						/>
					</div>
				{/each}
			{:else}
				<div class="hm-empty">
					<p>{t('homeEmptyProjects')}</p>
					<button
						type="button"
						class="ui-button ui-button-primary"
						disabled={!net || !connection.hosts.some((host) => host.online)}
						onclick={openProjectFromEmpty}
					>
						<IconFolder />
						<span>{t('homeOpenProject')}</span>
					</button>
				</div>
			{/if}
		</div>
	</div>

	{#if groups.length > 0}
		<footer class="hm-dock">
			<button
				type="button"
				class="ui-button ui-button-primary hm-dock-btn"
				onclick={() => workSheet.openNew({ hostId: '' })}
				data-testid="new-chat"
			>
				<IconPlus />
				<span>{t('homeNewChat')}</span>
			</button>
		</footer>
	{/if}
</main>

<!-- Fogli a comparsa gestiti dalla Home -->
{#if showMachinesSheet}
	<MachinesSheet
		onOpenProjectSheet={(host) => {
			projectSheetHostId = host.id;
		}}
		{onOpenSettings}
		onClose={() => (showMachinesSheet = false)}
	/>
{/if}

{#if showQuotaSheet}
	<QuotaSheet sections={quotaSections} onClose={() => (showQuotaSheet = false)} />
{/if}

{#if historyGroup}
	<ProjectHistorySheet group={historyGroup} onClose={() => (historyKey = null)} />
{/if}

{#if projectSheetHostId}
	{@const host = connection.hosts.find((candidate) => candidate.id === projectSheetHostId)}
	{#if host}
		<ProjectSheet {host} onClose={() => (projectSheetHostId = null)} />
	{/if}
{/if}

{#if machinePickGroup}
	{@const pickGroup = machinePickGroup}
	<MachinePickSheet
		group={pickGroup}
		value={machineFor(pickGroup)?.id ?? null}
		onPick={(machineId) => {
			machineChoice = { ...machineChoice, [pickGroup.key]: machineId };
		}}
		onClose={() => (machinePickKey = null)}
	/>
{/if}

<style>
	.home {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		color: var(--ink);
	}

	.hm-head {
		flex: none;
		padding: env(safe-area-inset-top, 0px) 8px 0;
		background: var(--bg-raised);
		border-bottom: 1px solid var(--line);
	}

	.hm-top {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 52px;
		padding-left: 8px;
	}

	.hm-title {
		flex: 1;
		margin: 0;
		font-size: 26px;
		line-height: 1.2;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.hm-sub {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 4px;
		min-height: 48px;
		min-width: 0;
	}

	.hm-mach {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-height: 44px;
		min-width: 0;
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		font-size: 13px;
		color: var(--ink-muted);
		white-space: nowrap;
	}

	.hm-mach:active {
		background: var(--bg-hover);
	}

	.hm-mach b {
		font-weight: 500;
		color: var(--warn);
	}

	.hm-off {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 0 0 0 8px;
		font-size: 13px;
		color: var(--ink-muted);
		border-top: 1px solid var(--line);
	}

	.hm-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: none;
		min-height: 44px;
		padding: 0 10px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		font-size: 14px;
		font-weight: 600;
		color: var(--brand-ink);
		--icon-size: 16px;
	}

	.hm-link:active {
		background: var(--bg-hover);
	}

	.hm-spin {
		width: 16px;
		height: 16px;
		flex: none;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: 50%;
		animation: hm-spin 1s linear infinite;
	}

	.hm-wrap {
		flex: 1;
		min-height: 0;
		position: relative;
		display: flex;
		flex-direction: column;
	}

	.hm-scroll {
		flex: 1;
		min-height: 0;
		overflow: hidden auto;
		overscroll-behavior: contain;
		scrollbar-width: none;
		touch-action: pan-y;
		-webkit-overflow-scrolling: touch;
		padding-bottom: 20px;
	}

	.hm-scroll::-webkit-scrollbar {
		display: none;
	}

	.hm-list-item {
		display: block;
	}

	.hm-empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 18px;
		padding: 40px 28px;
		text-align: center;
		color: var(--ink-muted);
	}

	.hm-empty p {
		margin: 0;
		line-height: 1.5;
	}

	.hm-empty :global(.ui-button) {
		min-height: 44px;
	}

	.hm-dock {
		flex: none;
		padding: 10px 16px calc(10px + var(--safe-bottom, env(safe-area-inset-bottom, 0px)));
		background: var(--bg-raised);
		border-top: 1px solid var(--line);
	}

	.hm-dock-btn {
		width: 100%;
		min-height: 50px;
		font-size: 16px;
		--icon-size: 20px;
	}

	.trunc {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	@keyframes hm-spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.hm-spin {
			animation-duration: 2s;
		}
	}
</style>
