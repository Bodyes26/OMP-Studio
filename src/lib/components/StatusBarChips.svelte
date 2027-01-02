<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { companionStore } from '#lib/stores/companion.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { remoteJobs } from '#lib/backend/remoteJobs.svelte.ts';
	import { copySyncStore } from '#lib/stores/copySync.svelte.ts';
	import { projectGroup } from '#lib/stores/projectMachines.svelte.ts';
	import { machinesChipSummary } from '#lib/stores/machineStatus.ts';
	import { pendingCalls, pendingCommandLabel, pendingSeconds, PENDING_STILL_RUNNING_MS } from '#lib/backend/pendingCalls.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { pace, type PaceJob } from '#lib/stores/pace.svelte.ts';
	import { contextMenu } from '#lib/contextMenu.svelte.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import { badgeReveal } from '#lib/agent/motion.ts';
	import MachinesPopover from './machines/MachinesPopover.svelte';
	import PacePopover from './pace/PacePopover.svelte';
	import { stateLabel } from './machines/machineStateLabel.ts';
	import FileToolsHost from './FileToolsHost.svelte';
	import { IconPin, IconRemote, IconMonitor, IconTerminal, IconRefresh } from '#lib/icons.ts';

	// Companion, coda globale e macchine riguardano tutta l'app, non il
	// progetto attivo: stanno nella barra di stato cosi' la barra superiore
	// resta alle tessere dei progetti.
	let {
		onQueueClick,
		onOpenPaceJob
	}: {
		onQueueClick?: (anchor: HTMLElement) => void;
		onOpenPaceJob?: (job: PaceJob) => void | Promise<void>;
	} = $props();

	const totalQueued = $derived(projectOrder.totalQueued);
	// Comandi pesanti in attesa (PERF-034): l'indicatore esiste solo mentre
	// qualcuno aspetta il proprio turno; a coda vuota sparisce.
	const paceWaiting = $derived(pace.jobs.filter((job) => job.startedAt === null).length);
	const paceVisible = $derived(pace.ready && paceWaiting > 0);
	let paceOpen = $state(false);
	let paceAnchor = $state<HTMLElement | null>(null);
	$effect(() => { if (!paceVisible && paceOpen) paceOpen = false; });
	function togglePace(event: MouseEvent): void {
		event.stopPropagation();
		paceAnchor = event.currentTarget as HTMLElement;
		paceOpen = !paceOpen;
	}
	const controlledMachine = $derived(linkStore.machineFor(projectStore.activeProject?.machineId));
	// Un'altra macchina sta eseguendo un comando qui (R-MI-36): deve restare
	// visibile cosa gira e chi l'ha chiesto, anche senza aprire le impostazioni.
	const incomingJob = $derived(remoteJobs.incomingActive[0] ?? null);
	$effect(() => { remoteJobs.start(); });

	// Chip «Macchine» (R-MI-49): c'e' con almeno una macchina abbinata, con un
	// punto per macchina e l'indicatore animato durante un giro di copie.
	const summary = $derived(machinesChipSummary(linkStore.status.peers.map((peer) => ({
		id: peer.id,
		name: peer.name,
		online: peer.online,
		compatible: peer.compatible,
		responded: linkStore.hasResponded(peer.id),
		offlineReason: linkStore.offlineReason(peer.id)
	}))));
	const projectMachine = $derived.by(() => {
		const project = projectStore.activeProject;
		if (!project) return null;
		const group = projectGroup(project);
		if (group.length < 2) return null;
		const ids = new Set(group.flatMap((copy) => copy.machineId ? [copy.machineId] : []));
		if (ids.size !== 1) return null;
		return summary.dots.find((dot) => ids.has(dot.id)) ?? null;
	});
	const syncing = $derived(copySyncStore.anyRunning);

	// TM-3 (D-TM3): i gesti che aspettano un'altra macchina da oltre 400 ms.
	// Il registro li fa avanzare da solo, cosi' eta' e frase lunga si aggiornano.
	const waits = $derived(pendingCalls.waitingMachines().map((wait) => ({
		...wait,
		name: summary.dots.find((dot) => dot.id === wait.machine)?.name ?? wait.machine
	})));
	const oldestWait = $derived(waits[0] ?? null);
	const waitTitle = $derived.by(() => {
		const wait = oldestWait;
		if (!wait || wait.oldestStartedAt === null) return null;
		const args = {
			machine: wait.name,
			command: pendingCommandLabel(wait.oldestCommand ?? ''),
			seconds: pendingSeconds(wait)
		};
		// D-TM1: oltre 5 s un'azione lunga non e' un guasto, ma va detto che sta
		// ancora girando sull'altra macchina.
		return Date.now() - wait.oldestStartedAt >= PENDING_STILL_RUNNING_MS
			? m.tm_pending_still_running(args)
			: m.tm_pending_chip_title(args);
	});
	const machinesTitle = $derived(waitTitle ?? m.machines_chip_title());

	let machinesOpen = $state(false);
	let machinesAnchor = $state<HTMLElement | null>(null);

	// L'etichetta accessibile dice nome e stato di ogni macchina, piu' il giro
	// in corso: i punti colorati da soli non bastano a chi non li vede.
	const machinesAria = $derived(m.machines_chip_aria({
		devices: summary.dots.map((dot) => `${dot.name} (${stateLabel(dot.state)})`).join(', ')
	}) + (syncing ? ` · ${m.machines_chip_syncing()}` : '') + (waitTitle ? ` · ${waitTitle}` : ''));

	function toggleMachines(event: MouseEvent): void {
		event.stopPropagation();
		machinesAnchor = event.currentTarget as HTMLElement;
		machinesOpen = !machinesOpen;
	}
</script>

<Tooltip text={m.statusbar_companion_chip_title()} placement="top">
	<button
		type="button"
		class="statusbar-chip companion-chip"
		class:active={companionStore.isPinned}
		aria-pressed={companionStore.isPinned}
		onclick={(e) => { e.stopPropagation(); void companionStore.toggleCompanion(); }}
		aria-label={m.statusbar_companion_chip_aria()}
	>
		{#if companionStore.isPinned}
			<span class="pin" transition:badgeReveal><IconPin size={12} /></span>
		{/if}
		Companion
	</button>
</Tooltip>

{#if totalQueued > 0}
	<span class="slot" transition:badgeReveal|global>
	<Tooltip text={m.statusbar_queue_chip_title()} placement="top">
		<button
			type="button"
			class="statusbar-chip queue-chip"
			onclick={(e) => { e.stopPropagation(); onQueueClick?.(e.currentTarget); }}
			aria-label={m.statusbar_queue_chip_aria({ count: totalQueued })}
		>
			{m.statusbar_queue_chip_label()} <b class="count">{totalQueued}</b>
		</button>
	</Tooltip>
	</span>
{/if}

{#if paceVisible}
	<span class="slot" transition:badgeReveal|global>
		<Tooltip text={m.pace_chip_title()} placement="top">
			<button
				type="button"
				class="statusbar-chip pace-chip"
				aria-expanded={paceOpen}
				aria-haspopup="dialog"
				onclick={togglePace}
				aria-label={m.pace_chip_aria({ count: paceWaiting, running: pace.jobs.length - paceWaiting })}
			>
				<span class="pace-dot" aria-hidden="true"></span>
				{m.stg_perf_counts({ running: pace.jobs.length - paceWaiting, waiting: paceWaiting })}
			</button>
		</Tooltip>
	</span>
{/if}
<PacePopover
	open={paceOpen && paceVisible}
	anchor={paceAnchor}
	onClose={() => (paceOpen = false)}
	onOpenJob={onOpenPaceJob}
/>

{#if summary.visible}
	<span class="slot" transition:badgeReveal|global>
	<Tooltip text={machinesTitle} placement="top">
		<button
			type="button"
			class="statusbar-chip machines-chip"
			class:all-off={!summary.anyOnline}
			aria-expanded={machinesOpen}
			aria-haspopup="dialog"
			onclick={toggleMachines}
			aria-label={machinesAria}
		>
			{#if syncing}
				<span class="sync-mark" aria-hidden="true"><IconRefresh size={12} /></span>
			{/if}
			{#if oldestWait}
				<span class="pending-dot" aria-hidden="true"></span>
			{/if}
			<span class="dots" aria-hidden="true">
				{#each summary.dots as dot (dot.id)}
					<span
						class="dot"
						class:online={dot.state === 'online'}
						class:waiting={dot.state === 'waiting'}
						class:relay={dot.state === 'relay'}
						class:incompatible={dot.state === 'incompatible'}
					></span>
				{/each}
			</span>
			<span class="chip-label">{projectMachine ? projectMachine.name : m.machines_chip_label()}</span>
			{#if projectMachine}
				<!-- Lo stato e' un dato della macchina, non il suo nome: resta
				     piu' tenue, cosi' l'occhio legge prima dove gira il lavoro. -->
				<span class="chip-state">· {stateLabel(projectMachine.state)}</span>
			{/if}
		</button>
	</Tooltip>
	</span>
	<MachinesPopover open={machinesOpen} anchor={machinesAnchor} onClose={() => (machinesOpen = false)} />
{/if}

<!-- Vassoio temporaneo e confronto fra copie (S72): montati una volta sola,
     accanto al chip delle macchine. -->
<FileToolsHost />

{#if controlledMachine && projectMachine?.id !== controlledMachine.id}
	<span class="slot" transition:badgeReveal|global>
	<Tooltip text={m.statusbar_machine_chip_title({ name: controlledMachine.name })} placement="top">
		<button
			type="button"
			class="statusbar-chip"
			class:offline={!controlledMachine.online}
			onclick={(e) => { e.stopPropagation(); settingsStore.openDevice('computer', controlledMachine.id); }}
			oncontextmenu={(e) => {
				e.preventDefault();
				e.stopPropagation();
				contextMenu.open(e, {
					label: controlledMachine.name,
					items: [
						{
							kind: 'item',
							label: m.statusbar_machine_chip_open_device({ name: controlledMachine.name }),
							run: () => settingsStore.openDevice('computer', controlledMachine.id)
						}
					]
				});
			}}
			aria-label={m.statusbar_machine_chip_aria({ name: controlledMachine.name })}
		>
			{#if controlledMachine.online}
				<IconMonitor size={13} />
			{:else}
				<MachineGlyph kind="offline" size={13} />
			{/if}
			<span class="chip-label">{controlledMachine.name}</span>
		</button>
	</Tooltip>
	</span>
{/if}

{#if incomingJob}
	<span class="slot" transition:badgeReveal|global>
	<Tooltip text={m.statusbar_exec_chip_title({ name: incomingJob.machineName, command: incomingJob.command })} placement="top">
		<button
			type="button"
			class="statusbar-chip"
			onclick={(e) => { e.stopPropagation(); settingsStore.openDevice('computer', incomingJob.machineId); }}
			aria-label={m.statusbar_exec_chip_aria({ name: incomingJob.machineName })}
		>
			<IconTerminal size={13} />
			<span class="chip-label">{incomingJob.machineName}</span>
		</button>
	</Tooltip>
	</span>
{/if}

{#if remoteStore.status.connection === 'connected' && remoteStore.status.clients.length > 0}
	{@const remoteLabel = m.statusbar_remote_chip_aria({
		count: remoteStore.status.clients.length,
		devices: remoteStore.status.clients.map((c) => c.name).join(', ')
	})}
	<span class="slot" transition:badgeReveal|global>
	<Tooltip text={remoteLabel} placement="top">
		<button
			type="button"
			class="statusbar-chip"
			onclick={(e) => { e.stopPropagation(); settingsStore.openSection('devices'); }}
			oncontextmenu={(e) => {
				e.preventDefault();
				e.stopPropagation();
				contextMenu.open(e, {
					label: m.settings_remote_machines_title(),
					items: [
						{
							kind: 'item',
							label: m.statusbar_remote_chip_open_machines(),
							run: () => void remoteStore.openMachinesWindow()
						},
						{
							kind: 'item',
							label: m.statusbar_remote_chip_settings(),
							run: () => settingsStore.openSection('devices')
						}
					]
				});
			}}
			aria-label={remoteLabel}
		>
			<IconRemote size={13} />
			<span class="chip-label">{m.statusbar_remote_chip_label({ count: remoteStore.status.clients.length })}</span>
		</button>
	</Tooltip>
	</span>
{/if}

<style>
	.slot {
		display: inline-flex;
	}

	/* Testo senza riquadri (GRA-018): sono comandi, non numeri da confrontare. */
	.statusbar-chip {
		background: transparent;
		border: 0;
		color: var(--ink-muted);
		height: 20px;
		max-width: 240px;
		padding: 0 6px;
		font-size: var(--text-caption);
		/* I contatori non devono far ballare la barra quando cambiano. */
		font-variant-numeric: tabular-nums;
		border-radius: var(--radius-md);
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		white-space: nowrap;
		transition: var(--transition-control);
	}

	/* Nomi di macchine e dispositivi possono essere lunghi: il chip resta
	   nella sua misura e il testo si accorcia, senza allargare la barra. */
	.statusbar-chip .chip-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.statusbar-chip:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.statusbar-chip:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.count {
		font-family: var(--font-mono);
		font-weight: 600;
		color: var(--ink);
	}

	/* Lo stato della macchina e' metadato: sta sotto il nome per contrasto,
	   non per dimensione, cosi' la riga da 20 px non cambia altezza. */
	.statusbar-chip .chip-state {
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	/* Il progetto attivo vive su un'altra macchina: il chip resta visibile
	   anche a collegamento caduto, con il glifo barrato. */
	.statusbar-chip.offline {
		color: var(--ink-faint);
	}

	/* Fissata: peso e puntina, non solo colore. */
	.companion-chip.active {
		color: var(--ink);
		font-weight: 600;
	}
	.pin {
		display: inline-flex;
		color: var(--brand-ink);
	}

	/* Punti delle macchine: 5 px, in fila. Il colore e' l'unico segnale del
	   chip; l'etichetta accessibile dice nome e stato di ognuna. */
	.machines-chip .dots {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		flex: none;
	}
	/* La forma dice lo stato, il colore lo ripete: pieno in linea, rombo in
	   attesa o da aggiornare, anello spento. */
	.machines-chip .dot {
		box-sizing: border-box;
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		border: 1px solid var(--ink-faint);
	}
	.machines-chip .dot.online { border: 0; background: var(--success); }
	/* Collegata ma non ancora risposta (D8): ambra, non verde. */
	.machines-chip .dot.waiting,
	.machines-chip .dot.relay,
	.machines-chip .dot.incompatible {
		border: 0;
		border-radius: 0;
		background: var(--warn);
		transform: rotate(45deg);
	}
	.machines-chip.all-off { color: var(--ink-faint); }

	/* Giro di sincronizzazione in corso: una freccia che gira piano. Con il
	   movimento ridotto resta ferma e il testo accessibile dice lo stesso. */
	.sync-mark {
		display: inline-flex;
		align-items: center;
		color: var(--brand-ink);
		animation: machines-spin 1400ms linear infinite;
	}
	@keyframes machines-spin {
		to { transform: rotate(360deg); }
	}
	/* Comandi pesanti in attesa (PERF-034): un punto che dice «sto aspettando»,
	   non una rotella; il testo accanto porta lo stesso conto. */
	.pace-chip .pace-dot {
		flex: none;
		width: 5px;
		height: 5px;
		border-radius: var(--radius-full);
		background: var(--brand);
		animation: machines-pulse 1100ms ease-in-out infinite;
	}
	/* Un gesto aspetta un'altra macchina (D-TM3): punto che pulsa, non una
	   rotella: la rotella dice «sto lavorando», il punto dice «sto aspettando». */
	.machines-chip .pending-dot {
		width: 5px;
		height: 5px;
		border-radius: var(--radius-full);
		background: var(--brand);
		animation: machines-pulse 1100ms ease-in-out infinite;
	}
	@keyframes machines-pulse {
		0%, 100% { opacity: 0.35; }
		50% { opacity: 1; }
	}
	@media (prefers-reduced-motion: reduce) {
		.sync-mark { animation: none; }
		.machines-chip .pending-dot { animation: none; opacity: 1; }
		.pace-chip .pace-dot { animation: none; }
	}
	:global(:root[data-animations="false"]) .machines-chip .pending-dot {
		animation: none;
		opacity: 1;
	}
	:global(:root[data-animations="false"]) .pace-chip .pace-dot {
		animation: none;
	}
</style>
