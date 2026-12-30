<!--
  ProjectRow.svelte — Una riga per progetto, anche su piu macchine (R-REM-17…R-REM-22).
  Home V3: chiuso mostra stato, lavori in coda, design da scegliere e il pulsante
  nuova chat senza espandere; aperto mette in cima «Nuova chat» (con la scelta
  della macchina se il progetto vive su piu macchine), poi i rami che aspettano,
  quelli al lavoro, i rami fermi raccolti, i lavori in attesa e i tre ingressi
  Coda, Design e Storico.
-->
<script lang="ts">
	import type { CommandError, RemoteAttention, RemoteLane } from '../../../src/protocol.ts';
	import { t } from '../i18n.ts';
	import { connection } from '../connection.svelte.ts';
	import { formatCommandError } from '../errors.ts';
	import {
		getWorstQuotaWindow,
		normalizeProvider,
		providerDisplayName
	} from '../projectHelpers.ts';
	import {
		decideGroupOpenTarget,
		deferredForGroup,
		mergedLanes,
		mergedTasks,
		type DeferredEntry,
		type LaneEntry,
		type MachineOption,
		type ProjectGroup
	} from '../multiMachine.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import {
		IconChevronDown,
		IconChevronRight,
		IconDesign,
		IconGitBranch,
		IconOffline,
		IconPlus,
		IconQueue,
		IconSchedule,
		IconSubagents,
		IconTerminal,
		IconWarning
	} from '../icons.ts';
	import { accordionFold } from '../motion.ts';

	let {
		group,
		isExpanded = false,
		machine = null,
		designsCount = 0,
		hasDesignChoice = false,
		onToggleExpand,
		onOpenBranch,
		onNewChat,
		onPickMachine,
		onEnqueue,
		onOpenQueue,
		onOpenDesigns,
		onOpenHistory
	}: {
		group: ProjectGroup;
		isExpanded?: boolean;
		machine?: MachineOption | null;
		designsCount?: number;
		hasDesignChoice?: boolean;
		onToggleExpand: () => void;
		onOpenBranch: (hostId: string, projectId: string, laneId: string) => void;
		onNewChat: (machineId: string | null) => void;
		onPickMachine: () => void;
		onEnqueue: () => void;
		onOpenQueue: () => void;
		onOpenDesigns: () => void;
		onOpenHistory: () => void;
	} = $props();

	const net = $derived(connection.status === 'connected');
	const lanes = $derived(mergedLanes(group));
	const tasks = $derived(mergedTasks(group));
	const deferred = $derived(deferredForGroup(group, connection.hosts));
	const status = $derived(group.status);
	const stranded = $derived(net && !group.reachable);
	const names = $derived(group.copies.map((copy) => copy.hostName).join(t('homeAnd')));
	const goneNames = $derived(
		group.copies
			.filter((copy) => !copy.online)
			.map((copy) => copy.hostName)
			.join(t('homeAnd'))
	);

	// I rami attivi: prima chi aspetta, poi chi lavora; fra pari resta l'ordine pubblicato.
	const activeLanes = $derived(
		lanes
			.filter((entry) => entry.status !== 'idle')
			.sort((a, b) => statusRank(a) - statusRank(b))
	);
	const idleLanes = $derived(
		lanes
			.filter((entry) => entry.status === 'idle')
			.sort(
				(a, b) =>
					(b.lane.session?.updatedAt ?? 0) - (a.lane.session?.updatedAt ?? 0)
			)
	);

	let idleOpen = $state(false);
	let cancelError = $state<string | null>(null);
	let now = $state(Date.now());

	// Il tempo del turno scorre senza aspettare un nuovo snapshot.
	const hasWorking = $derived(
		activeLanes.some((entry) => entry.status === 'working' && entry.copy.online)
	);
	$effect(() => {
		if (!hasWorking) return;
		now = Date.now();
		const timer = window.setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => window.clearInterval(timer);
	});

	function statusRank(entry: LaneEntry): number {
		return entry.status === 'question' ? 0 : 1;
	}

	function laneKey(entry: LaneEntry): string {
		return `${entry.copy.hostId}\0${entry.copy.project.id}\0${entry.lane.id}`;
	}

	function attentionOf(entry: LaneEntry): RemoteAttention | undefined {
		return entry.copy.project.attention?.find(
			(att) => att.laneId === entry.lane.id || (entry.lane.kind === 'main' && att.laneId === null)
		);
	}

	function questionText(entry: LaneEntry): string {
		const att = attentionOf(entry);
		if (!att) return t('homeQuestionFallback');
		return (
			att.form?.title ||
			att.title ||
			att.questions?.[0]?.question ||
			t('homeQuestionFallback')
		);
	}

	function laneTitleOf(lane: RemoteLane): string {
		return lane.kind === 'main' ? t('laneMain') : lane.title;
	}

	function branchTitle(entry: LaneEntry): string {
		return entry.lane.kind === 'main'
			? entry.lane.session?.title || t('laneMain')
			: entry.lane.title;
	}

	function activityText(entry: LaneEntry): string {
		return entry.lane.agent.activity?.text || t('homeWorkingFallback');
	}

	function runningCount(items: ReadonlyArray<{ status: string }> | undefined): number {
		return (items ?? []).filter((item) => item.status === 'running').length;
	}

	function segmentIndices(total: number): number[] {
		return Array.from({ length: Math.max(0, Math.floor(total)) }, (_, index) => index);
	}

	function duration(ms: number): string {
		const total = Math.max(0, Math.round(ms / 1000));
		if (total < 60) return t('homeDurationSeconds', { count: total });
		const minutes = Math.floor(total / 60);
		const secs = total % 60;
		return secs
			? t('homeDurationMinutesSeconds', { count: minutes, secs })
			: t('homeDurationMinutes', { count: minutes });
	}

	function ago(ts: number): string {
		const diff = Math.max(0, Date.now() - ts);
		const minute = 60_000;
		const hour = 60 * minute;
		const day = 24 * hour;
		if (diff < minute) return t('homeAgoNow');
		if (diff < hour) return t('homeAgoMinutes', { count: Math.round(diff / minute) });
		if (diff < day) {
			const hours = Math.round(diff / hour);
			return hours <= 1 ? t('homeAgoHour') : t('homeAgoHours', { count: hours });
		}
		if (diff < 2 * day) return t('homeAgoYesterday');
		return t('homeAgoDays', { count: Math.round(diff / day) });
	}

	function idleTitle(lane: RemoteLane): string {
		return lane.kind === 'main' ? t('laneMain') : lane.title;
	}

	function idleSessionText(lane: RemoteLane): string {
		if (lane.kind === 'main') return lane.session?.title || t('homeNoSession');
		const title = lane.session?.title;
		return title && title !== lane.title ? title : t('homeLastSession');
	}

	interface SummaryView {
		stateKey: 'homeStatusQuestion' | 'homeStatusWorking' | 'homeStatusIdle' | null;
		tone: 'warn' | 'accent' | null;
		text: string;
	}

	const summary = $derived.by<SummaryView>(() => {
		if (stranded) {
			return {
				stateKey: null,
				tone: null,
				text: t('homeStrandedSummary', { machines: names })
			};
		}
		const waiting = lanes.filter((entry) => entry.status === 'question');
		if (waiting.length > 0) {
			const entry = waiting.find((item) => item.copy.online) ?? waiting[0]!;
			const where = group.isShared ? ` · ${entry.copy.hostName}` : '';
			const title = attentionOf(entry) ? questionText(entry) : laneTitleOf(entry.lane);
			return { stateKey: 'homeStatusQuestion', tone: 'warn', text: `${title}${where}` };
		}
		const working = lanes.filter((entry) => entry.status === 'working');
		if (working.length > 1) {
			return {
				stateKey: 'homeStatusWorking',
				tone: 'accent',
				text: t('homeWorkingBranches', { count: working.length })
			};
		}
		if (working.length === 1) {
			const entry = working[0]!;
			const progress = entry.lane.session?.progress;
			const prefix = progress
				? `${t('homeStepsShort', { done: progress.done, total: progress.total })} · `
				: '';
			return {
				stateKey: 'homeStatusWorking',
				tone: 'accent',
				text: `${prefix}${activityText(entry)}`
			};
		}
		const last = lanes
			.filter((entry) => entry.lane.session)
			.sort(
				(a, b) =>
					(b.lane.session?.updatedAt ?? 0) - (a.lane.session?.updatedAt ?? 0)
			)[0];
		if (last?.lane.session) {
			const title = last.lane.session.title || laneTitleOf(last.lane);
			const updated = last.lane.session.updatedAt;
			return {
				stateKey: 'homeStatusIdle',
				tone: null,
				text: updated ? `${title}, ${ago(updated)}` : title
			};
		}
		return { stateKey: 'homeStatusIdle', tone: null, text: t('homeStatusIdleText') };
	});

	interface UsageToken {
		providerId: string;
		name: string;
		pct: string;
		fraction: number;
	}

	// Percentuali dei provider usati dai rami non fermi del progetto (R-REM-23).
	const providerUsage = $derived.by<UsageToken[]>(() => {
		const out = new Map<string, UsageToken>();
		for (const entry of lanes) {
			if (entry.status === 'idle') continue;
			const raw = entry.lane.agent.provider;
			if (!raw) continue;
			const providerId = normalizeProvider(raw);
			const providers =
				connection.hostStates[entry.copy.hostId]?.state.quota?.providers ?? [];
			const match = providers.find(
				(candidate) => normalizeProvider(candidate.provider) === providerId
			);
			if (!match) continue;
			const worst = getWorstQuotaWindow(match);
			if (!worst) continue;
			const fraction = worst.usedFraction ?? 0;
			const previous = out.get(providerId);
			if (previous && previous.fraction >= fraction) continue;
			out.set(providerId, {
				providerId,
				name: providerDisplayName(match.provider),
				pct: `${Math.round(fraction * 100)}%`,
				fraction
			});
		}
		return [...out.values()];
	});

	const meta = $derived.by<string[]>(() => {
		const items: string[] = [];
		if (tasks.length > 0) items.push(t('queuedWorkCount', { count: tasks.length }));
		if (deferred.length > 0) items.push(t('homeDeferredCount', { count: deferred.length }));
		if (hasDesignChoice) items.push(t('homeDesignChoice'));
		for (const token of providerUsage) items.push(`${token.name} ${token.pct}`);
		return items;
	});

	function handleMain(): void {
		if (isExpanded) {
			onToggleExpand();
			return;
		}
		const target = decideGroupOpenTarget(group);
		if (target.action === 'chat') {
			onOpenBranch(target.hostId, target.projectId, target.laneId);
		} else {
			onToggleExpand();
		}
	}

	/** Annulla un lavoro rinviato; senza rete lo dice invece di fallire in silenzio. */
	async function cancel(entry: DeferredEntry): Promise<void> {
		cancelError = null;
		if (connection.status !== 'connected') {
			cancelError = t('homeDeferredCancelOffline');
			return;
		}
		try {
			await connection.cancelDeferred(entry.hostId, entry.commandId);
		} catch (err) {
			cancelError = formatCommandError(err as CommandError);
		}
	}
</script>

<section class="hm-project" class:open={isExpanded} data-testid={`project-${group.key}`}>
	<div class="hm-line">
		<button
			type="button"
			class="hm-main"
			onclick={handleMain}
			aria-expanded={isExpanded}
		>
			<span
				class="dot"
				class:question={group.reachable && status === 'question'}
				class:working={group.reachable && status === 'working'}
			></span>
			<span class="hm-text">
				<span class="hm-name">
					<strong class="trunc">{group.name}</strong>
					<span class="hm-glyphs" role="img" aria-label={names}>
						{#if !(group.isShared && isExpanded)}
							{#each group.copies as copy (`${copy.hostId}:${copy.project.id}`)}
								<MachineGlyph kind={copy.online ? 'remote' : 'offline'} size={13} />
							{/each}
						{/if}
					</span>
				</span>
				{#if isExpanded}
					<span class="hm-sum"><span class="trunc">{names}</span></span>
				{:else}
					<span class="hm-sum">
						{#if summary.stateKey}
							<b class:warn={summary.tone === 'warn'} class:accent={summary.tone === 'accent'}>
								{t(summary.stateKey)}
							</b>
						{/if}
						<span class="hm-sum-text">{summary.text}</span>
					</span>
					{#if meta.length > 0}
						<span class="hm-meta">
							{#each meta as item (item)}
								<span>{item}</span>
							{/each}
						</span>
					{/if}
				{/if}
			</span>
		</button>

		{#if !isExpanded}
			{#if stranded}
				<button
					type="button"
					class="hm-icon-btn"
					aria-label={t('homeEnqueueFor', { name: group.name })}
					onclick={onEnqueue}
				>
					<IconPlus />
				</button>
			{:else}
				<button
					type="button"
					class="hm-icon-btn"
					aria-label={t('homeNewChatIn', { name: group.name, machine: machine?.name ?? '' })}
					disabled={!net}
					onclick={() => onNewChat(machine?.id ?? null)}
				>
					<IconPlus />
				</button>
			{/if}
		{/if}

		<button
			type="button"
			class="hm-icon-btn hm-chev"
			aria-label={t('projectDetails', { name: group.name })}
			aria-expanded={isExpanded}
			onclick={onToggleExpand}
		>
			<span class="hm-chev-wrap" class:open={isExpanded}><IconChevronDown /></span>
		</button>
	</div>

	{#if isExpanded}
		<div class="hm-expand" transition:accordionFold>
			<!-- Nuova chat, oppure la coda quando il progetto vive solo su macchine spente -->
			{#if stranded}
				<div class="hm-start" data-testid="project-start">
					<p class="hm-only">{t('homeStranded', { machines: goneNames })}</p>
					<button type="button" class="hm-enqueue" onclick={onEnqueue} data-testid="new-work-project">
						<IconPlus />
						<span>{t('homeEnqueueWork')}</span>
					</button>
				</div>
			{:else}
				<div class="hm-start" data-testid="project-start">
					<div class="hm-split" class:off={!net}>
						<button
							type="button"
							class="hm-go"
							disabled={!net}
							onclick={() => onNewChat(machine?.id ?? null)}
							data-testid="new-work-project"
						>
							<IconPlus />
							<span>{t('homeNewChat')}</span>
						</button>
						{#if group.copies.length > 1 && machine}
							<button
								type="button"
								class="hm-where"
								disabled={!net}
								aria-label={t('homeChooseMachineAria', { machine: machine.name })}
								onclick={onPickMachine}
								data-testid="machine-pick"
							>
								<MachineGlyph kind={machine.online ? 'remote' : 'offline'} size={13} />
								<span class="trunc">{machine.name}</span>
								<span class="hm-where-chev"><IconChevronDown /></span>
							</button>
						{/if}
					</div>
					{#if !net}
						<div class="hm-note">
							<IconOffline />
							<span>{t('homeNoNetwork')}</span>
						</div>
					{:else if goneNames && group.copies.length > 1 && machine}
						<div class="hm-note">
							<IconWarning />
							<span>{t('homeGoneNote', { machines: goneNames, machine: machine.name })}</span>
						</div>
					{/if}
				</div>
			{/if}

			<!-- Rami che aspettano e rami al lavoro -->
			{#each activeLanes as entry (laneKey(entry))}
				{@const lane = entry.lane}
				{@const progress = lane.session?.progress ?? null}
				{@const startedAt = lane.session?.turnStartedAt ?? null}
				{@const online = entry.copy.online}
				{@const ask = entry.status === 'question'}
				{@const subs = runningCount(lane.session?.subagents)}
				{@const jobs = runningCount(lane.session?.jobs)}
				<button
					type="button"
					class="hm-b"
					class:gone={!online}
					disabled={!online}
					onclick={() => onOpenBranch(entry.copy.hostId, entry.copy.project.id, lane.id)}
					data-testid={`branch-${entry.copy.hostId}-${lane.id}`}
				>
					<span class="hm-r">
						<span
							class="dot"
							class:question={online && ask}
							class:working={online && entry.status === 'working'}
						></span>
						<strong class="trunc">{branchTitle(entry)}</strong>
						{#if !online}
							<span class="hm-time">{net ? t('homeUnreachable') : t('homeLastState')}</span>
						{:else if ask}
							<span class="hm-ask">{t('homeStatusQuestion')}</span>
						{:else if startedAt}
							<span class="hm-time num">
								{t('homeSince', { time: duration(now - startedAt) })}
							</span>
						{/if}
					</span>
					<span class="hm-body">
						{#if ask}
							<span class="hm-question">{questionText(entry)}</span>
						{:else}
							<span class="hm-act" class:shimmer={online}>{activityText(entry)}</span>
						{/if}
						{#if progress}
							<span class="hm-prog">
								<span class="segs">
									{#each segmentIndices(progress.total) as i (i)}
										<i
											class:done={i < progress.done}
											class:running={i === progress.done && online && !ask}
										></i>
									{/each}
								</span>
								<span class="num">
									{t('homeSteps', { done: progress.done, total: progress.total })}
								</span>
							</span>
						{/if}
						<span class="hm-foot">
							<span>
								<MachineGlyph kind={online ? 'remote' : 'offline'} size={12} />
								{entry.copy.hostName}
							</span>
							<span>
								<IconGitBranch />
								{lane.kind === 'main' ? t('laneMain') : t('homeWorktree')}
							</span>
							{#if subs > 0}
								<span>
									<IconSubagents />
									{subs === 1 ? t('homeSubagentsOne') : t('homeSubagentsMany', { count: subs })}
								</span>
							{/if}
							{#if jobs > 0}
								<span>
									<IconTerminal />
									{jobs === 1 ? t('homeCommandsOne') : t('homeCommandsMany', { count: jobs })}
								</span>
							{/if}
						</span>
					</span>
				</button>
			{/each}

			<!-- Rami fermi: una riga chiusa che si apre sul posto -->
			{#if idleLanes.length > 0}
				<button
					type="button"
					class="hm-toggle"
					aria-expanded={idleOpen}
					onclick={() => (idleOpen = !idleOpen)}
				>
					<span>
						{idleLanes.length === 1
							? t('homeIdleOne')
							: t('homeIdleMany', { count: idleLanes.length })}
					</span>
					<span class="hm-chev-wrap" class:open={idleOpen}><IconChevronDown /></span>
				</button>
				<div class="hm-fold" class:on={idleOpen}>
					<div>
						{#each idleLanes as entry (laneKey(entry))}
							{@const lane = entry.lane}
							{@const online = entry.copy.online}
							{@const sessionText = idleSessionText(lane)}
							{@const updated = lane.session?.updatedAt}
							<button
								type="button"
								class="hm-idle"
								disabled={!online}
								onclick={() => onOpenBranch(entry.copy.hostId, entry.copy.project.id, lane.id)}
								data-testid={`idle-${entry.copy.hostId}-${lane.id}`}
							>
								<span class="row-c">
									<strong class="trunc">{idleTitle(lane)}</strong>
									<small class="trunc">
										{sessionText}{#if updated} · {ago(updated)}{/if}
									</small>
									<small class="hm-foot">
										<span>
											<MachineGlyph kind={online ? 'remote' : 'offline'} size={12} />
											{entry.copy.hostName}{#if !online && net}{t('homeOfflineSuffix')}{/if}
										</span>
									</small>
								</span>
								{#if online}
									<span class="hm-idle-chev"><IconChevronRight /></span>
								{/if}
							</button>
						{/each}
					</div>
				</div>
			{/if}

			<!-- Lavori che aspettano il ritorno di una macchina spenta (R-REM-22) -->
			{#if deferred.length > 0}
				<div class="hm-deferred" data-testid="deferred-list">
					{#each deferred as entry (entry.commandId)}
						<div class="hm-defer">
							<IconSchedule />
							<span class="row-c">
								<strong class="trunc">{entry.prompt}</strong>
								<small>{t('homeDeferredIn', { machine: entry.hostName })}</small>
							</span>
							<button
								type="button"
								class="hm-link"
								onclick={() => void cancel(entry)}
								data-testid={`deferred-cancel-${entry.commandId}`}
							>
								{t('cancel')}
							</button>
						</div>
					{/each}
					{#if cancelError}
						<p class="hm-err" role="alert" data-testid="deferred-cancel-error">{cancelError}</p>
					{/if}
				</div>
			{/if}

			<!-- Tre ingressi in fondo al progetto -->
			<div class="hm-doors">
				<button type="button" class="hm-door" onclick={onOpenQueue} data-testid={`queue-${group.key}`}>
					<IconQueue />
					<span>{t('homeDoorQueue')} <b class="num">{tasks.length}</b></span>
				</button>
				<button
					type="button"
					class="hm-door"
					onclick={onOpenDesigns}
					data-testid={`designs-${group.key}`}
				>
					<IconDesign />
					<span>{t('homeDoorDesign')} <b class="num">{designsCount}</b></span>
					{#if hasDesignChoice}
						<em>{t('homeDesignChoiceTag')}</em>
					{/if}
				</button>
				<button type="button" class="hm-door" onclick={onOpenHistory} data-testid={`history-${group.key}`}>
					<IconSchedule />
					<span>{t('homeDoorHistory')}</span>
				</button>
			</div>
		</div>
	{/if}
</section>

<style>
	.hm-project {
		border-bottom: 1px solid var(--line);
	}

	.hm-project.open {
		background: var(--bg-base);
	}

	.hm-line {
		display: flex;
		align-items: center;
		padding-right: 4px;
	}

	.hm-main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: flex-start;
		gap: 10px;
		min-height: 68px;
		padding: 12px 4px 12px 16px;
		border: 0;
		background: transparent;
		text-align: left;
	}

	.hm-main:active {
		background: var(--bg-hover);
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		flex: none;
		margin-top: 8px;
		background: var(--ink-faint);
	}

	.dot.working {
		background: var(--brand);
	}

	.dot.question {
		background: var(--warn);
	}

	.hm-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.hm-name {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.hm-name strong {
		font-size: 17px;
		font-weight: 600;
		line-height: 1.35;
	}

	.hm-glyphs {
		display: inline-flex;
		gap: 4px;
		color: var(--ink-faint);
		flex: none;
	}

	.hm-sum {
		font-size: 13px;
		color: var(--ink-muted);
		display: flex;
		gap: 6px;
		min-width: 0;
	}

	.hm-sum b {
		font-weight: 600;
		flex: none;
	}

	.hm-sum b.warn {
		color: var(--warn);
	}

	.hm-sum b.accent {
		color: var(--brand-ink);
	}

	.hm-sum-text {
		overflow: hidden;
		min-width: 0;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
	}

	.hm-meta {
		display: flex;
		flex-wrap: wrap;
		column-gap: 12px;
		font-size: 13px;
		color: var(--ink-faint);
	}

	.hm-icon-btn {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		--icon-size: 20px;
	}

	.hm-icon-btn:active {
		background: var(--bg-hover);
	}

	.hm-icon-btn:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.hm-chev-wrap {
		display: grid;
		place-items: center;
		transition: transform var(--dur-row, 210ms) var(--ease-reveal, cubic-bezier(0.22, 0.61, 0.36, 1));
	}

	.hm-chev-wrap.open {
		transform: rotate(180deg);
	}

	.hm-expand {
		display: flex;
		flex-direction: column;
	}

	.hm-start {
		padding: 2px 16px 12px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.hm-split {
		display: flex;
		border: 1px solid var(--line-strong);
		color: var(--brand-ink);
		border-radius: var(--radius-md);
		overflow: hidden;
	}

	.hm-split.off {
		opacity: 0.42;
	}

	.hm-split button {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 48px;
		padding: 0 14px;
		border: 0;
		background: transparent;
		font-size: 15px;
		font-weight: 600;
		white-space: nowrap;
		color: inherit;
	}

	.hm-split button:active:not(:disabled) {
		background: var(--bg-hover);
	}

	.hm-split button:disabled {
		opacity: 1;
		cursor: default;
	}

	.hm-go {
		flex: 1;
		min-width: 0;
	}

	.hm-split .hm-where {
		flex: none;
		max-width: 60%;
		gap: 6px;
		font-weight: 500;
		font-size: 13px;
		color: var(--ink-muted);
		border-left: 1px solid var(--line-strong);
	}

	.hm-where-chev {
		display: inline-grid;
		place-items: center;
		--icon-size: 16px;
	}

	.hm-note {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-top: 8px;
		font-size: 13px;
		color: var(--ink-muted);
	}

	.hm-note > :global(svg) {
		color: var(--warn);
	}

	.hm-only {
		font-size: 14px;
		color: var(--ink-muted);
		margin: 0;
		padding-bottom: 2px;
	}

	.hm-enqueue {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		width: 100%;
		min-height: 48px;
		padding: 0 16px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		font-size: 15px;
		font-weight: 600;
		color: var(--ink);
	}

	.hm-enqueue:active {
		background: var(--bg-hover);
	}

	.hm-b {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 100%;
		min-height: 44px;
		padding: 12px 16px;
		border: 0;
		border-top: 1px solid var(--line);
		background: transparent;
		text-align: left;
	}

	.hm-b:active:not(:disabled) {
		background: var(--bg-hover);
	}

	.hm-b:disabled {
		opacity: 1;
		cursor: default;
	}

	.hm-r {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		width: 100%;
	}

	.hm-r .dot {
		margin-top: 0;
	}

	.hm-r > strong {
		flex: 1;
		min-width: 0;
		font-size: 15px;
		font-weight: 600;
	}

	.hm-time {
		flex: none;
		font-size: 13px;
		color: var(--ink-muted);
	}

	.hm-ask {
		flex: none;
		font-size: 13px;
		font-weight: 600;
		color: var(--warn);
	}

	.hm-body {
		padding-left: 16px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 100%;
		min-width: 0;
	}

	.hm-question {
		font-size: 15px;
		line-height: 1.4;
	}

	.hm-act {
		font-size: 14px;
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.hm-act.shimmer {
		align-self: flex-start;
		max-width: 100%;
		color: var(--ink);
		animation: hm-shimmer 1.8s ease-in-out infinite;
	}

	.hm-prog {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 13px;
		color: var(--ink-muted);
		white-space: nowrap;
	}

	.segs {
		display: flex;
		gap: 3px;
		flex: 1;
		min-width: 0;
	}

	.segs i {
		flex: 1;
		height: 4px;
		border-radius: 2px;
		background: var(--line-strong);
	}

	.segs i.done {
		background: var(--brand);
	}

	.segs i.running {
		background: linear-gradient(90deg, var(--brand) 45%, var(--line-strong) 45%);
	}

	.hm-b.gone .hm-body,
	.hm-b.gone .hm-r > strong {
		color: var(--ink-muted);
	}

	.hm-b.gone .segs i.done,
	.hm-b.gone .segs i.running {
		background: var(--ink-faint);
		animation: none;
	}

	.hm-foot {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		column-gap: 12px;
		row-gap: 2px;
		font-size: 13px;
		color: var(--ink-faint);
	}

	.hm-foot > span {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
	}

	.hm-foot :global(svg.lucide) {
		--icon-size: 12px;
	}

	.hm-toggle {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		min-height: 44px;
		padding: 0 16px;
		border: 0;
		border-top: 1px solid var(--line);
		background: transparent;
		font-size: 14px;
		color: var(--ink-muted);
	}

	.hm-toggle:active {
		background: var(--bg-hover);
	}

	.hm-fold {
		display: grid;
		grid-template-rows: 0fr;
		visibility: hidden;
		transition:
			grid-template-rows 240ms var(--ease-reveal, cubic-bezier(0.22, 0.61, 0.36, 1)),
			visibility 0s 240ms;
	}

	.hm-fold.on {
		grid-template-rows: 1fr;
		visibility: visible;
		transition:
			grid-template-rows 240ms var(--ease-reveal, cubic-bezier(0.22, 0.61, 0.36, 1)),
			visibility 0s;
	}

	.hm-fold > div {
		min-height: 0;
		overflow: hidden;
	}

	.hm-idle {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 56px;
		padding: 8px 16px 8px 32px;
		border: 0;
		background: transparent;
		text-align: left;
	}

	.hm-idle:active:not(:disabled) {
		background: var(--bg-hover);
	}

	.hm-idle:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.row-c {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.row-c strong {
		font-size: 14px;
		font-weight: 600;
		display: block;
	}

	.row-c small {
		display: block;
		font-size: 13px;
		color: var(--ink-muted);
	}

	.row-c small.hm-foot {
		display: flex;
		color: var(--ink-faint);
	}

	.hm-idle-chev {
		flex: none;
		color: var(--ink-muted);
		display: grid;
		place-items: center;
		--icon-size: 18px;
	}

	.hm-deferred {
		display: flex;
		flex-direction: column;
	}

	.hm-defer {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 6px 8px 16px;
		border-top: 1px solid var(--line);
	}

	.hm-defer > :global(svg) {
		color: var(--warn);
		flex: none;
	}

	.hm-defer small {
		display: block;
		font-size: 13px;
		color: var(--warn);
	}

	.hm-defer strong {
		display: block;
		font-size: 14px;
		font-weight: 500;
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
	}

	.hm-link:active {
		background: var(--bg-hover);
	}

	.hm-err {
		margin: 0;
		padding: 0 16px 8px;
		font-size: 13px;
		color: var(--danger);
	}

	.hm-doors {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		border-top: 1px solid var(--line);
	}

	.hm-door {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		min-height: 68px;
		padding: 4px;
		border: 0;
		background: transparent;
		font-size: 13px;
		font-weight: 500;
		color: var(--ink-muted);
		text-align: center;
		--icon-size: 18px;
	}

	.hm-door:active {
		background: var(--bg-hover);
	}

	.hm-door + .hm-door {
		border-left: 1px solid var(--line);
	}

	.hm-door > span {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-wrap: wrap;
		gap: 4px;
		min-width: 0;
	}

	.hm-door b {
		font-weight: 600;
		color: var(--ink);
	}

	.hm-door em {
		font-style: normal;
		font-size: 12px;
		color: var(--warn);
		line-height: 1;
	}

	.num {
		font-variant-numeric: tabular-nums;
	}

	.trunc {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	@keyframes hm-shimmer {
		50% {
			opacity: 0.6;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.hm-act.shimmer {
			animation: none;
			color: var(--ink-muted);
		}

		.hm-fold,
		.hm-fold.on {
			transition-duration: 1ms;
		}
	}
</style>
