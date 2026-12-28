<!--
  Controlli della colonna locale fissata (R-MI-96).

  Sobrio da fermo: da non fissata resta una piccola spina nel baule della
  testata. Da fissata mostra la linguetta dell'ultima anteprima con il
  conteggio; clic = apertura singola senza sbloccare, menu = precedenti,
  azione esplicita = riprendi automatico (sblocca e apre l'ultima).
  La preferenza è solo di questa finestra e di questa corsia.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { localViewPinStore, type PendingSurface } from '#lib/stores/localViewPin.svelte.ts';
	import { laneSurfaceStore } from '#lib/stores/laneSurfaces.svelte.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { escapeDismiss } from '#lib/ui/escapeDismiss.ts';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { provenance } from '#lib/stores/projectMachines.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { IconChevronDown, IconPin, IconPinned, IconViewPreview, IconLab, IconArrowRight } from '#lib/icons.ts';

	let { projectId, laneId }: { projectId: string; laneId: string } = $props();

	// Su un progetto che vive solo su questa macchina non arriva nulla
	// dall'altra: la spina sarebbe rumore, non un'azione.
	const canPin = $derived.by(() => {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project) return false;
		if (project.machineId && project.machineId !== LOCAL_MACHINE) return true;
		return provenance(project).copies.some((copy) => !copy.local);
	});
	const pin = $derived(localViewPinStore.state(projectId, laneId));
	const pending = $derived(pin.pending);
	const latest = $derived(pending.length > 0 ? pending[pending.length - 1] : null);
	const count = $derived(pending.length);

	let openList = $state(false);
	let root = $state<HTMLElement | null>(null);
	let moreEl = $state<HTMLButtonElement | null>(null);

	$effect(() => {
		if (!openList) return;
		function onPointerDown(event: PointerEvent) {
			if (root && event.target instanceof Node && !root.contains(event.target)) openList = false;
		}
		document.addEventListener('pointerdown', onPointerDown);
		return () => document.removeEventListener('pointerdown', onPointerDown);
	});

	$effect(() => {
		if (count === 0) openList = false;
	});

	function applyItem(item: PendingSurface): void {
		if (item.kind === 'diagram') {
			laneSurfaceStore.setLaneDiagram(
				projectId,
				laneId,
				{
					id: item.id,
					title: item.title,
					mermaid: item.mermaid ?? '',
					cwd: item.payload.cwd ?? '',
					session_id: item.payload.session_id ?? '',
					lane_id: item.payload.lane_id ?? laneId,
					project_id: item.payload.project_id ?? projectId
				},
				item.origin
			);
		} else if (item.payload.design_id) {
			// Stessa regola di routePreviewEvent: un evento di Studio Design apre
			// il design, non un'anteprima vuota (R-MI-96, R-MI-77).
			laneSurfaceStore.setLaneDesign(projectId, laneId, item.payload.design_id, item.title);
		} else {
			laneSurfaceStore.setLanePreview(projectId, laneId, item.filePath ?? '', {
				title: item.title,
				origin: item.origin
			});
		}
	}

	function openSingle(item: PendingSurface | null): void {
		if (!item) return;
		const opened = localViewPinStore.openOne(projectId, laneId, item.key);
		if (opened) applyItem(opened);
		openList = false;
	}

	function resumeAutomatic(): void {
		const opened = localViewPinStore.resume(projectId, laneId);
		if (opened) applyItem(opened);
		openList = false;
	}

	function unpin(): void {
		localViewPinStore.unpin(projectId, laneId);
		openList = false;
	}

	function pinColumn(): void {
		localViewPinStore.pin(projectId, laneId);
	}
</script>

<div class="local-pin" bind:this={root} use:escapeDismiss={() => (openList = false)}>
	{#if canPin}
	{#if !pin.pinned}
		<button
			type="button"
			class="pin-toggle"
			title={m.local_pin_pin()}
			aria-label={m.local_pin_pin()}
			aria-pressed="false"
			onclick={pinColumn}
		>
			<IconPin />
			<span class="pin-label">{m.local_pin_pin_short()}</span>
		</button>
	{:else}
		<div class="pinned-cluster">
			{#if latest}
				<button
					type="button"
					class="pending-tab"
					title={m.local_pin_tab_aria({ title: latest.title, count })}
					aria-label={m.local_pin_tab_aria({ title: latest.title, count })}
					onclick={() => openSingle(latest)}
				>
					<OriginSeal machine={latest.origin} size={11} />
					<span class="tab-kind" aria-hidden="true">
						{#if latest.kind === 'diagram'}<IconLab />{:else}<IconViewPreview />{/if}
					</span>
					<span class="tab-title">{latest.title}</span>
					<span class="tab-count" aria-hidden="true">{count}</span>
				</button>
				<button
					bind:this={moreEl}
					type="button"
					class="tab-more"
					title={m.local_pin_previous()}
					aria-label={m.local_pin_previous()}
					aria-haspopup="menu"
					aria-expanded={openList}
					onclick={() => (openList = !openList)}
				>
					<IconChevronDown />
				</button>
			{:else}
				<span class="pin-chip" title={m.local_pin_pinned()}>
					<IconPin />
					<span>{m.local_pin_pinned_short()}</span>
				</span>
			{/if}
			<button
				type="button"
				class="resume-btn"
				title={m.local_pin_resume()}
				aria-label={m.local_pin_resume()}
				onclick={resumeAutomatic}
			>
				<IconArrowRight />
				<span>{m.local_pin_resume_short()}</span>
			</button>
			<button
				type="button"
				class="unpin-btn"
				title={m.local_pin_unpin()}
				aria-label={m.local_pin_unpin()}
				onclick={unpin}
			>
				<IconPinned />
			</button>
		</div>
		{#if openList && pending.length > 0}
			<div
				class="menu rv-lift"
				role="menu"
				aria-label={m.local_pin_previous()}
				popover="manual"
				use:anchoredPopover={{
					anchor: moreEl,
					placement: 'bottom-end',
					offset: 6,
					constrainHeight: true,
					motion: true
				}}
			>
				{#each [...pending].reverse() as item (item.key)}
					<button type="button" role="menuitem" class="menu-row" onclick={() => openSingle(item)}>
						<span class="menu-kind" aria-hidden="true">
							{#if item.kind === 'diagram'}<IconLab />{:else}<IconViewPreview />{/if}
						</span>
						<OriginSeal machine={item.origin} size={11} />
						<span class="menu-title">{item.title}</span>
					</button>
				{/each}
			</div>
		{/if}
	{/if}
	{/if}
</div>

<style>
	.local-pin {
		position: relative;
		display: inline-flex;
		align-items: center;
		min-width: 0;
	}
	.pin-toggle,
	.pin-chip,
	.pending-tab,
	.tab-more,
	.resume-btn,
	.unpin-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 24px;
		padding: 0 6px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		--icon-size: 12px;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}
	.pin-toggle:hover,
	.pending-tab:hover,
	.tab-more:hover,
	.resume-btn:hover,
	.unpin-btn:hover,
	.pin-toggle:focus-visible,
	.pending-tab:focus-visible,
	.tab-more:focus-visible,
	.resume-btn:focus-visible,
	.unpin-btn:focus-visible {
		color: var(--ink);
		background: var(--bg-hover);
	}
	.pin-label,
	.resume-btn span,
	.pin-chip span {
		white-space: nowrap;
	}
	.pinned-cluster {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
		max-width: 100%;
	}
	.pending-tab {
		min-width: 0;
		max-width: 260px;
		color: var(--ink);
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-md) var(--radius-md) 0 0;
	}
	.pending-tab:hover {
		border-color: var(--line-strong);
		background: var(--bg-hover);
	}
	.tab-kind,
	.menu-kind {
		display: inline-flex;
		color: var(--ink-faint);
		flex: none;
	}
	.tab-title,
	.menu-title {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tab-count {
		flex: none;
		min-width: 16px;
		padding: 0 4px;
		border-radius: 999px;
		background: var(--bg-active);
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		text-align: center;
		line-height: 1.5;
	}
	.pin-chip {
		cursor: default;
		color: var(--ink-muted);
	}
	.tab-more,
	.unpin-btn {
		padding: 0 4px;
	}
	.resume-btn {
		color: var(--brand-ink);
	}
	.menu {
		--dur: var(--dur-menu, 150ms);
		--blur: 3px;
		position: fixed;
		inset: auto;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 200px;
		max-width: min(340px, calc(100vw - 24px));
		max-height: min(var(--anchored-space, calc(100vh - 24px)), 320px);
		overflow-x: hidden;
		overflow-y: auto;
		padding: 4px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-raised);
		box-shadow: var(--shadow-overlay);
		z-index: var(--z-overlay);
	}
	.menu-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		min-height: 28px;
		padding: 5px 8px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-caption);
		text-align: left;
		cursor: pointer;
	}
	.menu-row:hover,
	.menu-row:focus-visible {
		background: var(--bg-hover);
	}
	@media (prefers-reduced-motion: reduce) {
		.pin-toggle,
		.pin-chip,
		.pending-tab,
		.tab-more,
		.resume-btn,
		.unpin-btn {
			transition: none;
		}
	}
</style>
