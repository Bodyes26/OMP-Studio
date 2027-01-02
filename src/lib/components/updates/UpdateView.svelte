<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore, type LinkedMachine } from '#lib/backend/link.svelte.ts';
	import { isTerminalPhase, ompPeerUpdate } from '#lib/backend/ompPeerUpdate.svelte.ts';
	import { peerUpdate } from '#lib/backend/peerUpdate.svelte.ts';
	import { IconClose, IconRefresh } from '#lib/icons.ts';
	import { ompUpdater } from '#lib/stores/ompUpdater.svelte.ts';
	import { ompVersionStore } from '#lib/stores/ompVersion.svelte.ts';
	import { studioUpdaterStore, formatVersion, type StudioUpdateChannel } from '#lib/stores/studioUpdater.svelte.ts';
	import { updateCenter, type UpdateProduct } from '#lib/stores/updateCenter.svelte.ts';
	import { updateNews } from '#lib/stores/updateNews.svelte.ts';
	import { entryHeadline } from '#lib/updates/changelog.ts';
	import { waitReasonText } from '#lib/updates/waitReasonText.ts';
	import { noticeDeck } from '#lib/ui/notices.svelte.ts';
	import StoneCanvas from './StoneCanvas.svelte';
	import type { StoneState } from './stoneScene.ts';

	let { inline = false }: {
		/** Dentro la pagina Aggiornamenti: niente chiusura, canale e «Non ora». */
		inline?: boolean;
	} = $props();

	const phase = $derived(updateCenter.phase);
	const studio = $derived(updateCenter.studioChange);
	const omp = $derived(updateCenter.ompChange);
	/** Il numero grande segue Studio; omp solo quando e' l'unico a cambiare. */
	const main = $derived<UpdateProduct>(!studio && omp ? 'omp' : 'studio');
	const change = $derived(main === 'omp' ? omp : studio);
	const peers = $derived(linkStore.status.peers);
	const percent = $derived(Math.floor(studioUpdaterStore.downloadProgress?.percentage ?? 0));
	const settled = $derived(phase === 'busy' || phase === 'ready' || phase === 'restarting');
	const installerMissing = $derived(studio !== null && !studioUpdaterStore.updateInfo?.asset);
	const ahead = $derived(phase === 'current' && studioUpdaterStore.updateInfo?.ahead_of_channel === true);

	const short = (version: string | null | undefined) => formatVersion(version, { compact: true });
	const digits = (version: string | null | undefined) => /^[\d.]+/.exec(short(version))?.[0] ?? '';

	const scene = $derived<StoneState>({
		layout: 'update',
		text: studioUpdaterStore.isDownloading
			? `${percent}%`
			: digits(change?.to ?? studioUpdaterStore.currentVersion),
		from: digits(change?.from ?? studioUpdaterStore.currentVersion),
		accent: phase === 'running' || settled,
		fill: studioUpdaterStore.isDownloading ? percent / 100 : phase === 'running' ? 'wave' : settled ? 1.2 : 0,
		dim: phase === 'running'
	});

	const say = $derived.by(() => {
		if (studioUpdaterStore.installNotice) return studioUpdaterStore.installNotice;
		if (updateCenter.error) return updateCenter.error;
		if (phase === 'busy') return m.updates_waiting({ reasons: waitReasonText(updateCenter.waiting) });
		if (phase === 'restarting') return m.updates_restarting();
		if (phase === 'checking') return m.updates_checking();
		if (installerMissing) return m.updates_installer_missing();
		if (ahead) return m.updates_ahead();
		if (phase === 'current') return m.updates_up_to_date();
		return '';
	});

	const news = $derived([
		...(studio ? updateNews.studioNext : []),
		...(omp ? updateNews.ompNext : [])
	]);
	/** Prima cio' che c'e' in piu', poi cio' che cambia. */
	const featured = $derived([
		...news.filter((entry) => entry.kind === 'added' || entry.kind === 'breaking'),
		...news.filter((entry) => entry.kind !== 'added' && entry.kind !== 'breaking')
	].slice(0, 3));

	const actionLabel = $derived.by(() => {
		if (updateCenter.peersBehind || (studio && omp)) return m.updates_action_all();
		return main === 'omp' ? m.updates_action_omp() : m.updates_action_studio();
	});

	const channels: { id: StudioUpdateChannel; label: () => string }[] = [
		{ id: 'stable', label: () => m.updates_channel_stable() },
		{ id: 'nightly', label: () => 'Nightly' }
	];

	interface Cell {
		/** Versione installata, o esito in parole. */
		text: string;
		to?: string;
		done?: boolean;
		error?: string;
		progress?: number;
		/** Si puo' aggiornare solo questa voce. */
		update?: () => void;
	}

	function localCell(product: UpdateProduct): Cell {
		const current = product === 'studio' ? studioUpdaterStore.currentVersion : ompVersionStore.current;
		const pending = product === 'studio' ? studio : omp;
		const error = product === 'studio' ? studioUpdaterStore.errorMessage : ompUpdater.error;
		const update = () => updateCenter.updateHere(product);
		if (error) return { text: '', error, update: pending ? update : () => void updateCenter.check() };
		if (product === 'studio' && studioUpdaterStore.isDownloading) return { text: '', progress: percent };
		if (product === 'omp' && ompUpdater.installing) return { text: m.updates_installing() };
		if (!pending) return { text: short(current) || '—' };
		const done = product === 'studio' ? studioUpdaterStore.downloadProgress?.status === 'finished' : ompUpdater.restartNeeded;
		if (done) return { text: short(pending.to), done };
		return { text: short(pending.from), to: short(pending.to), update: product === 'studio' && installerMissing ? undefined : update };
	}

	function peerCell(machine: LinkedMachine, product: UpdateProduct): Cell {
		if (!machine.online) return { text: m.updates_offline() };
		const status = product === 'studio' ? peerUpdate.statusFor(machine.id) : ompPeerUpdate.statusFor(machine.id);
		const version = product === 'studio' ? machine.version : ompPeerUpdate.peerVersions[machine.id];
		const update = () => updateCenter.updatePeer(machine.id, product);
		if (product === 'studio' && peerUpdate.checkingFor(machine.id)) return { text: m.updates_checking() };
		switch (status?.phase) {
			case 'starting': return { text: m.updates_downloading() };
			case 'downloading': return product === 'studio' && peerUpdate.statusFor(machine.id)?.progress !== undefined
				? { text: '', progress: peerUpdate.statusFor(machine.id)?.progress }
				: { text: m.updates_downloading() };
			case 'updating': return { text: m.updates_installing() };
			case 'waiting': return { text: m.updates_waiting({ reasons: waitReasonText(status.waitingFor) }) };
			case 'installing':
			case 'restarting': return { text: m.updates_restarting() };
			case 'failed': return { text: '', error: status.error || m.updates_bar_error(), update };
			case 'manual': {
				// Un esito terminale non e' un aggiornamento riuscito: se la macchina
				// e' ancora indietro la riga deve offrire di riprovare (S2-09).
				const needs = updateCenter.peerNeeds(machine.id)[product];
				const target = product === 'studio' ? updateCenter.studioTarget : updateCenter.ompTarget;
				return needs ? { text: m.updates_manual(), to: short(target), update } : { text: m.updates_manual() };
			}
		}
		const needs = updateCenter.peerNeeds(machine.id)[product];
		const target = product === 'studio' ? updateCenter.studioTarget : updateCenter.ompTarget;
		return needs ? { text: short(version), to: short(target), update } : { text: short(version) || '—' };
	}

	// La notifica a lavoro finito la manda il centro aggiornamenti: qui basta
	// chiudere la finestra, o dirlo dove non c'e' nulla da chiudere.
	function notifyWhenFree() {
		if (inline) noticeDeck.show({ tone: 'info', text: m.stg_up_notify_confirm() });
		else updateCenter.close();
	}

	const bar = (value: number) => {
		const full = Math.round(value / 5);
		return '%'.repeat(full) + '·'.repeat(20 - full);
	};
</script>

{#snippet cellView(product: UpdateProduct, name: string, cell: Cell)}
	{#if cell.error}
		<span class="bad" title={cell.error}>{cell.error}</span>
		{#if cell.update}<button type="button" class="retry" onclick={cell.update}>{m.updates_retry()}</button>{/if}
	{:else if cell.progress !== undefined}
		<span class="bar" role="progressbar" aria-label={product === 'studio' ? 'Studio' : 'omp'} aria-valuenow={cell.progress} aria-valuemin="0" aria-valuemax="100">{bar(cell.progress)}</span>
	{:else if cell.to && cell.update && phase === 'available'}
		<button type="button" class="one" title={m.updates_only_this({ product: product === 'studio' ? 'Studio' : 'omp', name })} onclick={cell.update}>
			{cell.text} → <b>{cell.to}</b>
		</button>
	{:else if cell.to}
		<span>{cell.text} → <b>{cell.to}</b></span>
	{:else}
		<span>{#if cell.done}<i aria-hidden="true">✓</i>&nbsp;{/if}{cell.text}</span>
	{/if}
{/snippet}

{#snippet machineRow(name: string, cells: Record<UpdateProduct, Cell>)}
	<div class="machine" role="row">
		<span class="name" role="rowheader">{name}</span>
		{#each ['studio', 'omp'] as const as product (product)}
			<div class="cell" role="cell">
				<span class="product">{product === 'studio' ? 'Studio' : 'omp'}</span>
				{@render cellView(product, name, cells[product])}
			</div>
		{/each}
	</div>
{/snippet}

<div class="scene" class:inline>
	<StoneCanvas state={scene} />
	{#if !inline}
		<button type="button" class="close ui-press" aria-label={m.common_close()} onclick={() => updateCenter.close()}><IconClose /></button>
	{/if}
	<span class="sr-only" aria-live="polite">
		{change ? `${main === 'omp' ? 'omp' : 'Studio'} ${m.updates_from_to({ from: short(change.from), to: short(change.to) })}` : `Studio ${short(studioUpdaterStore.currentVersion)}`}
	</span>
	{#if say}<p class="say" class:bad={Boolean(updateCenter.error)} role="status">{say}</p>{/if}
	{#if change}<p class="from" aria-hidden="true">{main === 'omp' ? 'omp' : 'Studio'} {short(change.from)}</p>{/if}
	<div class="below">
		{#if !inline && peers.length === 0 && omp && main === 'studio'}
			<p class="engine"><span class="product">omp</span>{@render cellView('omp', m.updates_here(), localCell('omp'))}</p>
		{/if}
		{#if change && featured.length > 0}
			<ul class="news">
				{#each featured as entry (entry.key)}
					<li><button type="button" onclick={() => updateCenter.showNews(main)}>{entryHeadline(entry)}</button></li>
				{/each}
				{#if news.length > featured.length}
					<li><button type="button" class="all" onclick={() => updateCenter.showNews(main)}>{m.updates_more_news({ count: news.length - featured.length })}</button></li>
				{/if}
			</ul>
		{/if}
		{#if inline && main === 'studio' && studioUpdaterStore.updateInfo?.html_url}
			<button type="button" class="github linked" title={m.updates_open_github()} onclick={() => void studioUpdaterStore.openReleaseInBrowser()}>GitHub ↗</button>
		{/if}
	</div>
</div>

{#if peers.length > 0 || inline}
	<div class="machines" class:inline role="table" aria-label={m.updates_machines()}>
		{@render machineRow(m.updates_here(), { studio: localCell('studio'), omp: localCell('omp') })}
		{#each peers as machine (machine.id)}
			{@render machineRow(machine.name, { studio: peerCell(machine, 'studio'), omp: peerCell(machine, 'omp') })}
		{/each}
	</div>
{/if}

<footer class:ruled={peers.length === 0 && !inline}>
	{#if !inline}
		<div class="channel" role="radiogroup" aria-label={m.updates_channel()}>
			{#if main === 'studio'}
				{#each channels as channel (channel.id)}
					<button
						type="button"
						role="radio"
						aria-checked={studioUpdaterStore.channel === channel.id}
						disabled={studioUpdaterStore.channelChangeDisabled}
						onclick={() => void studioUpdaterStore.setChannel(channel.id)}
					>{channel.label()}</button>
				{/each}
			{/if}
		</div>
	{/if}
	{#if phase === 'available' || phase === 'ready' || phase === 'busy'}
		<button
			type="button"
			class="github recheck"
			title={m.updates_check_title()}
			disabled={updateCenter.checking}
			aria-busy={updateCenter.checking}
			onclick={() => void updateCenter.check()}
		><span class="recheck-icon" class:spinning={updateCenter.checking} aria-hidden="true"><IconRefresh /></span><span aria-live="polite">{updateCenter.checking ? m.updates_checking() : updateCenter.nothingNewer ? m.updates_nothing_newer() : m.updates_check()}</span></button>
	{/if}
	{#if !inline && main === 'studio' && studioUpdaterStore.updateInfo?.html_url}
		<button type="button" class="github" title={m.updates_open_github()} onclick={() => void studioUpdaterStore.openReleaseInBrowser()}>GitHub ↗</button>
	{/if}
	<span class="spacer"></span>
	{#if phase === 'available'}
		{#if !inline}
			<button type="button" class="ghost" onclick={() => updateCenter.close()}>{m.updates_not_now()}</button>
		{/if}
		{#if installerMissing && !omp && !updateCenter.peersBehind}
			<button type="button" class="go" data-update-primary onclick={() => void studioUpdaterStore.openReleaseInBrowser()}>{m.updates_open_github()}</button>
		{:else}
			<button type="button" class="go" data-update-primary onclick={() => updateCenter.updateAll()}>{actionLabel}</button>
		{/if}
	{:else if phase === 'running'}
		{#if studioUpdaterStore.isDownloading}
			<button type="button" class="ghost" onclick={() => void studioUpdaterStore.cancelDownload()}>{m.common_cancel()}</button>
		{/if}
		{#if !inline}
			<button type="button" class="go" data-update-primary onclick={() => updateCenter.close()}>{m.updates_hide()}</button>
		{/if}
	{:else if phase === 'busy'}
		<button type="button" class="ghost" onclick={() => void updateCenter.restart()}>{m.updates_restart_now()}</button>
		<button type="button" class="go" data-update-primary onclick={notifyWhenFree}>{m.updates_notify()}</button>
	{:else if phase === 'ready'}
		{#if !inline}
			<button type="button" class="ghost" onclick={() => updateCenter.close()}>{m.updates_later()}</button>
		{/if}
		<button type="button" class="go" data-update-primary onclick={() => void updateCenter.restart()}>{m.updates_restart()}</button>
	{:else if phase === 'restarting'}
		<button type="button" class="go" data-update-primary disabled>{m.updates_restart()}</button>
	{:else}
		<button type="button" class="ghost" onclick={() => updateCenter.showNews()}>{inline && updateCenter.unread > 0 ? m.stg_up_news_count({ count: updateCenter.unread }) : m.updates_news()}</button>
		<button type="button" class="go" data-update-primary disabled={phase === 'checking'} onclick={() => void updateCenter.check()}>
			{phase === 'error' ? m.updates_retry() : m.updates_check()}
		</button>
	{/if}
</footer>

<style>
	button {
		border: 0;
		background: none;
		padding: 0;
		font: inherit;
		color: inherit;
		cursor: pointer;
	}
	button:disabled { cursor: default; opacity: 0.55; }
	button:focus-visible { box-shadow: var(--focus-wash); }
	p { margin: 0; }

	.scene { position: relative; height: 352px; flex: 0 1 auto; min-height: 260px; overflow: hidden; }
	.close {
		position: absolute;
		top: 12px;
		right: 12px;
		z-index: 1;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		--icon-size: 14px;
	}
	.close:hover { background: var(--bg-hover); color: var(--ink); }
	.say {
		position: absolute;
		left: 24px;
		top: 30px;
		max-width: 46%;
		font-size: 16px;
		line-height: 1.35;
		font-weight: 550;
		text-wrap: balance;
		overflow-wrap: anywhere;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
	}
	.bad { color: var(--danger); }
	.from { position: absolute; left: 24px; top: 78px; font: 500 13px/20px var(--font-mono); color: var(--ink-muted); }
	.below { position: absolute; left: 24px; top: 204px; max-width: 46%; display: grid; gap: 12px; justify-items: start; }
	.engine { display: flex; font: 450 13px/1.4 var(--font-mono); color: var(--ink-muted); font-variant-numeric: tabular-nums; }
	.news { margin: 0; padding: 0; list-style: none; display: grid; gap: 3px; justify-items: start; max-width: 100%; }
	.news li { max-width: 100%; }
	.news button { display: flex; gap: 10px; max-width: 100%; padding: 3px 0; font-size: 14px; font-weight: 500; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--ink); }
	.news button:hover { color: var(--brand-ink); }
	.news .all { font-size: 13px; font-weight: 450; color: var(--ink-muted); }
	.news .all:hover { color: var(--ink); }

	.machines { border-top: 1px solid var(--line-strong); max-height: 190px; overflow-y: auto; flex: none; }
	.machine { display: grid; grid-template-columns: 150px minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: center; min-height: 38px; padding: 0 24px; border-bottom: 1px solid var(--line); font-size: 13px; }
	.machine .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.cell { display: flex; align-items: baseline; min-width: 0; font: 450 12px/1.4 var(--font-mono); color: var(--ink-muted); font-variant-numeric: tabular-nums; }
	.cell > :global(span:not(.product)) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.product { flex: none; margin-right: 12px; color: var(--ink-faint); }
	.one:hover { text-decoration: underline; text-underline-offset: 4px; }
	.one b, .cell b, .engine b { font-weight: 450; color: var(--ink); }
	.bar, i { font-style: normal; color: var(--brand-ink); }
	.retry { flex: none; margin-left: 10px; color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }

	footer { display: flex; align-items: center; gap: 8px; min-height: 60px; padding: 0 24px; flex: none; }
	footer.ruled { border-top: 1px solid var(--line-strong); }
	.channel { display: flex; gap: 18px; }
	.spacer { flex: 1; }
	.github { margin-left: 16px; padding: 6px 0; font: 500 12px/1.4 var(--font-mono); color: var(--ink-faint); }
	.github:hover:not(:disabled) { color: var(--ink); text-decoration: underline; text-underline-offset: 4px; }
	.recheck { display: inline-flex; align-items: center; gap: 6px; }
	.recheck-icon { display: inline-flex; --icon-size: 12px; }
	.recheck-icon.spinning { animation: spin 0.9s linear infinite; }
	.channel button { position: relative; padding: 6px 0; font: 500 12px/1.4 var(--font-mono); color: var(--ink-faint); }
	.channel button:hover:not(:disabled), .channel button[aria-checked='true'] { color: var(--ink); }
	.channel button::after { content: ''; position: absolute; inset: auto 0 0; height: 2px; background: var(--brand-ink); transform: scaleX(0); transition: transform var(--dur-fast) var(--ease-out); }
	.channel button[aria-checked='true']::after { transform: scaleX(1); }
	.go, .ghost { padding: 9px 16px; border-radius: var(--radius-sm); font: 600 13px/1.2 var(--font-ui); }
	/* `--brand` sotto il testo scende sotto 4,5:1 in molti temi: qui il fondo e' `--brand-ink`. */
	.go { background: var(--brand-ink); color: var(--bg-sunken); }
	.go:hover:not(:disabled) { filter: brightness(1.08); }
	.ghost { color: var(--ink-muted); font-weight: 500; }
	.ghost:hover { background: var(--bg-hover); color: var(--ink); }
	.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

	.scene.inline { height: 270px; min-height: 270px; }
	.scene.inline .say { top: 24px; }
	.scene.inline .from { top: 24px; }
	.scene.inline .say + .from { top: 72px; }
	.scene.inline .below { top: 104px; }
	.linked { margin: 0; }
	.machines.inline { max-height: none; }

	@media (max-width: 700px) {
		.machine { grid-template-columns: 96px minmax(0, 1fr) minmax(0, 1fr); gap: 8px; padding: 0 16px; }
		.product { display: none; }
		.engine .product { display: inline; }
		footer { flex-wrap: wrap; padding: 8px 16px; }
		.say, .below { max-width: 70%; }
	}
</style>
