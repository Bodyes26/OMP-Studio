<!--
  DesignSurface.svelte — Studio Design nella colonna centrale (o in una finestra
  staccata, SD-014).

  Mostra i design del progetto letti dall'archivio delle versioni (SD-004):
  la tela con l'ultima versione o con una versione scelta dalla storia, il
  confronto di due versioni affiancate alla stessa scala (SD-005) e la scelta
  di dove tenere le versioni (SD-015). Le versioni le scrive l'agente: la
  superficie rilegge l'archivio quando arriva una notifica (`revision`) e,
  mentre e' visibile, controlla le cime ogni pochi secondi.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { invoke as invokeLocal } from '#lib/backend/ipc.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { IconExternalLink } from '#lib/icons.ts';
	import DesignCanvas, { type CanvasView } from './DesignCanvas.svelte';
	import {
		designAt,
		designHistory,
		designOverview,
		setDesignStorage,
		type DesignOverview,
		type DesignStorage,
		type DesignVersion
	} from './archive.ts';
	import type { PaperDocument } from './core.ts';

	let {
		projectPath,
		designId = null,
		revision = 0,
		detached = false,
		active = true,
		onDetached,
		onDesignChange
	}: {
		projectPath: string;
		designId?: string | null;
		/** Cresce quando l'agente annuncia una versione nuova. */
		revision?: number;
		detached?: boolean;
		/** Falso quando la scheda e' nascosta: l'archivio non si interroga. */
		active?: boolean;
		/** La finestra staccata si e' aperta: la scheda si chiude. */
		onDetached?: () => void;
		/** La scelta del design (e il suo nome) resta alla scheda: tornandoci si ritrova. */
		onDesignChange?: (id: string, name?: string) => void;
	} = $props();

	const backend = useProjectBackend();
	const POLL_MS = 2500;

	let overview = $state<DesignOverview | null>(null);
	let versions = $state<DesignVersion[]>([]);
	let selected = $state<string | null>(null);
	/** Versione mostrata; null segue l'ultima. */
	let pinned = $state<string | null>(null);
	let doc = $state<PaperDocument | null>(null);
	let error = $state<string | null>(null);
	let mode = $state<'canvas' | 'compare'>('canvas');
	let compareLeft = $state<string | null>(null);
	let compareRight = $state<string | null>(null);
	let leftDoc = $state<PaperDocument | null>(null);
	let rightDoc = $state<PaperDocument | null>(null);
	let split = $state(0.5);
	let view = $state<CanvasView>({ zoom: 1, x: 0, y: 0 });
	let storageOpen = $state(false);
	let storageDraft = $state<DesignStorage>({ mode: 'studio' });
	let storageError = $state<string | null>(null);
	let storageBusy = $state(false);
	// Ogni richiesta asincrona ha un numero: una risposta arrivata dopo un'
	// altra scelta non deve sostituire la versione che l'utente sta vedendo.
	let docRequest = 0;
	let compareRequest = 0;

	const current = $derived(overview?.designs.find((d) => d.id === selected) ?? null);
	const latest = $derived(versions[0]?.hash ?? null);

	function describe(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}

	function when(iso: string): string {
		const date = new Date(iso);
		return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
	}

	/** Rilegge le cime; se il design seguito e' cambiato rilegge storia e tela. */
	async function refresh() {
		try {
			const next = await designOverview(backend.invoke, projectPath);
			const before = current?.tip ?? null;
			overview = next;
			error = null;
			if (!selected || !next.designs.some((d) => d.id === selected)) {
				const wanted = designId && next.designs.some((d) => d.id === designId) ? designId : next.designs[0]?.id ?? null;
				if (wanted !== selected) {
					selected = wanted;
					pinned = null;
					doc = null;
					versions = [];
					leftDoc = null;
					rightDoc = null;
					compareLeft = null;
					compareRight = null;
					await loadSelected();
				}
				return;
			}
			const tip = next.designs.find((d) => d.id === selected)?.tip ?? null;
			if (tip !== before) await loadSelected();
		} catch (err) {
			error = describe(err);
		}
	}

	async function loadSelected() {
		const id = selected;
		const request = ++docRequest;
		compareRequest += 1;
		if (!id) {
			versions = [];
			doc = null;
			leftDoc = null;
			rightDoc = null;
			return;
		}
		try {
			const [history, document] = await Promise.all([designHistory(backend.invoke, projectPath, id), designAt(backend.invoke, projectPath, id, pinned ?? undefined)]);
			if (id !== selected || request !== docRequest) return;
			versions = history;
			doc = document;
			error = null;
			if (history.length < 2) mode = 'canvas';
			if (mode === 'compare') await loadCompare();
		} catch (err) {
			if (id !== selected || request !== docRequest) return;
			versions = [];
			doc = null;
			leftDoc = null;
			rightDoc = null;
			error = describe(err);
		}
	}

	async function showVersion(hash: string | null) {
		const target = hash === latest ? null : hash;
		pinned = target;
		if (!selected) return;
		const id = selected;
		const request = ++docRequest;
		try {
			const document = await designAt(backend.invoke, projectPath, id, target ?? undefined);
			if (id !== selected || request !== docRequest || pinned !== target) return;
			doc = document;
			error = null;
		} catch (err) {
			if (id !== selected || request !== docRequest || pinned !== target) return;
			error = describe(err);
		}
	}

	async function loadCompare() {
		if (!selected || versions.length === 0) return;
		compareRight ??= versions[0]!.hash;
		compareLeft ??= versions[1]?.hash ?? versions[0]!.hash;
		const id = selected;
		const leftHash = compareLeft;
		const rightHash = compareRight;
		const request = ++compareRequest;
		try {
			const [left, right] = await Promise.all([
				designAt(backend.invoke, projectPath, id, leftHash),
				designAt(backend.invoke, projectPath, id, rightHash)
			]);
			if (id !== selected || request !== compareRequest || compareLeft !== leftHash || compareRight !== rightHash) return;
			leftDoc = left;
			rightDoc = right;
		} catch (err) {
			if (id !== selected || request !== compareRequest) return;
			error = describe(err);
		}
	}

	async function pickDesign(id: string) {
		selected = id;
		pinned = null;
		compareLeft = null;
		compareRight = null;
		doc = null;
		versions = [];
		leftDoc = null;
		rightDoc = null;
		error = null;
		onDesignChange?.(id);
		await loadSelected();
	}

	async function setMode(next: 'canvas' | 'compare') {
		mode = next;
		if (next === 'compare') await loadCompare();
	}

	async function detach() {
		try {
			await invokeLocal('design_window_open', {
				args: { projectPath, machine: backend.machine, designId: selected, title: current?.name ?? 'Studio Design' }
			});
			onDetached?.();
		} catch (err) {
			error = describe(err);
		}
	}

	function openStorage() {
		storageDraft = { mode: overview?.storage.mode ?? 'studio', folder: overview?.storage.folder ?? 'design' };
		storageError = null;
		storageOpen = !storageOpen;
	}

	async function applyStorage() {
		storageBusy = true;
		storageError = null;
		try {
			const next = await setDesignStorage(backend.invoke, projectPath, storageDraft);
			if (overview) overview = { ...overview, storage: next };
			storageOpen = false;
			await refresh();
		} catch (err) {
			storageError = describe(err);
		} finally {
			storageBusy = false;
		}
	}

	// Divisore del confronto: trascinabile, tra il 15% e l'85%.
	let compareEl = $state<HTMLDivElement | null>(null);
	function dragSplit(event: PointerEvent) {
		const rect = compareEl?.getBoundingClientRect();
		if (!rect) return;
		const target = event.currentTarget as HTMLElement;
		target.setPointerCapture(event.pointerId);
		const move = (e: PointerEvent) => (split = Math.min(0.85, Math.max(0.15, (e.clientX - rect.left) / rect.width)));
		const up = () => {
			target.removeEventListener('pointermove', move);
			target.removeEventListener('pointerup', up);
			target.removeEventListener('pointercancel', up);
		};
		target.addEventListener('pointermove', move);
		target.addEventListener('pointerup', up);
		target.addEventListener('pointercancel', up);
	}

	function splitKey(event: KeyboardEvent) {
		if (event.key === 'ArrowLeft') split = Math.max(0.15, split - 0.05);
		else if (event.key === 'ArrowRight') split = Math.min(0.85, split + 0.05);
	}

	// Il nome del design mostrato va sulla scheda. Se la corsia ne chiede un
	// altro non ancora letto, quello vecchio non la riporta indietro.
	$effect(() => {
		const shown = current;
		if (!shown) return;
		untrack(() => {
			if (!designId || designId === shown.id) onDesignChange?.(shown.id, shown.name);
		});
	});

	// Un design chiesto dalla corsia (notifica dell'agente) prende il posto di quello mostrato.
	$effect(() => {
		const wanted = designId;
		if (wanted && wanted !== selected && overview?.designs.some((d) => d.id === wanted)) void pickDesign(wanted);
	});

	// Mentre la superficie e' visibile si controllano le cime: un salvataggio
	// arrivato dall'altra macchina o da un'altra chat compare da solo. Una
	// notifica dell'agente, il cambio di progetto o il ritorno sulla scheda
	// rileggono subito.
	$effect(() => {
		void revision;
		void projectPath;
		if (!active) return;
		void refresh();
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void refresh();
		}, POLL_MS);
		return () => clearInterval(timer);
	});
</script>

<div class="design-surface">
	<div class="design-toolbar">
		<!-- Nella colonna centrale il titolo sta sulla scheda. -->
		{#if detached}
			<span class="design-title">{m.design_title()}</span>
		{/if}
		{#if overview && overview.designs.length > 0}
			<select class="ui-select design-pick" aria-label={m.design_pick()} value={selected} onchange={(e) => void pickDesign(e.currentTarget.value)}>
				{#each overview.designs as design (design.id)}
					<option value={design.id}>{design.name}</option>
				{/each}
			</select>
			<Segmented
				options={[
					{ value: 'canvas', label: m.design_mode_canvas() },
					{ value: 'compare', label: m.design_mode_compare(), disabled: versions.length < 2 }
				]}
				value={mode}
				ariaLabel={m.design_mode()}
				onChange={(next) => void setMode(next as 'canvas' | 'compare')}
			/>
		{/if}
		<span class="toolbar-spacer"></span>
		<button type="button" class="ui-button ui-button-ghost" aria-expanded={storageOpen} onclick={openStorage}>
			{m.design_storage()} · {overview?.storage.mode === 'project' ? overview.storage.folder : m.design_storage_studio_short()}
		</button>
		{#if !detached}
			<Tooltip text={m.design_detach()} placement="bottom">
				<button type="button" class="ui-button ui-button-ghost" onclick={() => void detach()} aria-label={m.design_detach()}>
					<IconExternalLink />
				</button>
			</Tooltip>
		{/if}
	</div>

	{#if storageOpen}
		<form
			class="storage-panel"
			onsubmit={(e) => {
				e.preventDefault();
				void applyStorage();
			}}
		>
			<fieldset>
				<legend>{m.design_storage_question()}</legend>
				<label class="choice">
					<input type="radio" name="design-storage" value="studio" checked={storageDraft.mode === 'studio'} onchange={() => (storageDraft = { mode: 'studio' })} />
					<span>
						<strong>{m.design_storage_studio()}</strong>
						<small>{m.design_storage_hint_studio()}</small>
					</span>
				</label>
				<label class="choice">
					<input
						type="radio"
						name="design-storage"
						value="project"
						checked={storageDraft.mode === 'project'}
						onchange={() => (storageDraft = { mode: 'project', folder: storageDraft.folder || 'design' })}
					/>
					<span>
						<strong>{m.design_storage_project()}</strong>
						<small>{m.design_storage_hint_project()}</small>
					</span>
				</label>
				{#if storageDraft.mode === 'project'}
					<label class="folder">
						<span>{m.design_storage_folder()}</span>
						<input class="ui-input" type="text" bind:value={storageDraft.folder} placeholder="design" spellcheck="false" />
					</label>
				{/if}
			</fieldset>
			{#if storageError}<p class="error" role="alert">{storageError}</p>{/if}
			<div class="actions">
				<button type="button" class="ui-button ui-button-ghost" onclick={() => (storageOpen = false)}>{m.design_cancel()}</button>
				<button type="submit" class="ui-button ui-button-primary" disabled={storageBusy}>{m.design_storage_apply()}</button>
			</div>
		</form>
	{/if}

	<div class="design-body">
		<section class="design-stage" aria-label={m.design_canvas_label()}>
			{#if error && !doc}
				<p class="empty" role="alert">{m.design_error({ error })}</p>
			{:else if !overview}
				<p class="empty">{m.design_loading()}</p>
			{:else if overview.designs.length === 0}
				<p class="empty">{m.design_empty()}</p>
			{:else if mode === 'compare' && leftDoc && rightDoc}
				<div class="compare" bind:this={compareEl} style:--split={split}>
					<div class="pane">
						<select class="ui-select pane-pick" aria-label={m.design_compare_left()} bind:value={compareLeft} onchange={() => void loadCompare()}>
							{#each versions as version (version.hash)}
								<option value={version.hash}>{version.subject} · {when(version.date)}</option>
							{/each}
						</select>
						<DesignCanvas doc={leftDoc} bind:view autoFit={true} label={m.design_compare_left()} />
					</div>
					<div
						class="divider"
						role="slider"
						tabindex="0"
						aria-label={m.design_compare_divider()}
						aria-valuemin={15}
						aria-valuemax={85}
						aria-valuenow={Math.round(split * 100)}
						onpointerdown={dragSplit}
						onkeydown={splitKey}
					></div>
					<div class="pane">
						<select class="ui-select pane-pick" aria-label={m.design_compare_right()} bind:value={compareRight} onchange={() => void loadCompare()}>
							{#each versions as version (version.hash)}
								<option value={version.hash}>{version.subject} · {when(version.date)}</option>
							{/each}
						</select>
						<DesignCanvas doc={rightDoc} bind:view autoFit={false} label={m.design_compare_right()} />
					</div>
				</div>
			{:else if doc}
				{#key selected}
					<DesignCanvas {doc} bind:view />
				{/key}
			{:else}
				<p class="empty">{m.design_loading()}</p>
			{/if}
		</section>

		{#if overview && overview.designs.length > 0}
			<aside class="versions" aria-label={m.design_versions()}>
				<header>
					<span>{m.design_versions()}</span>
					<span class="ui-count">{versions.length}</span>
				</header>
				<ol>
					{#each versions as version, index (version.hash)}
						{@const shown = (pinned ?? latest) === version.hash}
						<li>
							<button type="button" class="version" class:shown aria-current={shown ? 'true' : undefined} onclick={() => void showVersion(version.hash)}>
								<span class="subject">{version.subject}</span>
								<span class="meta">
									{when(version.date)}{#if index === 0}{` · ${m.design_latest()}`}{/if}
								</span>
							</button>
						</li>
					{/each}
				</ol>
				{#if pinned}
					<button type="button" class="ui-button ui-button-sm ui-button-secondary follow" onclick={() => void showVersion(null)}>{m.design_follow_latest()}</button>
				{/if}
			</aside>
		{/if}
	</div>
</div>

<style>
	.design-surface {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		min-height: 0;
		background: var(--bg-sunken);
	}

	/* Stessa testata da 32 px dell'anteprima e dell'editor. */
	.design-toolbar {
		height: 32px;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 0 var(--space-1) 0 var(--space-3);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
	}

	.design-toolbar .ui-button {
		--icon-size: 12px;
		gap: var(--space-1);
		white-space: nowrap;
	}

	.design-title {
		color: var(--ink);
		font-size: var(--text-label);
		font-weight: 500;
		white-space: nowrap;
	}

	.design-pick {
		max-width: 28ch;
		min-height: 24px;
		padding-block: 2px;
		font-size: var(--text-caption);
	}

	.toolbar-spacer {
		flex: 1;
	}

	.storage-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border-bottom: 1px solid var(--line);
		background: var(--bg-base);
		font-size: var(--text-label);
	}

	.storage-panel fieldset {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		border: 0;
	}

	.storage-panel legend {
		margin-bottom: var(--space-2);
		font-weight: 600;
		color: var(--ink);
	}

	.choice {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		cursor: pointer;
	}

	.choice span {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.choice strong {
		font-weight: 500;
		color: var(--ink);
	}

	.choice small {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		max-width: 70ch;
	}

	.folder {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding-left: 22px;
		color: var(--ink-muted);
	}

	.folder .ui-input {
		width: 24ch;
	}

	.error {
		margin: 0;
		color: var(--danger);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}

	.design-body {
		flex: 1;
		min-height: 0;
		display: flex;
	}

	.design-stage {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.empty {
		margin: auto;
		max-width: 46ch;
		padding: var(--space-4);
		text-align: center;
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	.compare {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: calc(var(--split) * 100%) 6px 1fr;
	}

	.pane {
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.pane-pick {
		margin: var(--space-1) var(--space-2);
		min-height: 24px;
		padding-block: 2px;
		font-size: var(--text-caption);
	}

	.divider {
		cursor: col-resize;
		background: var(--line);
		touch-action: none;
	}

	.divider:hover,
	.divider:focus-visible {
		background: var(--brand);
		outline: none;
	}

	.versions {
		width: 260px;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		border-left: 1px solid var(--line);
		background: var(--bg-base);
		min-height: 0;
	}

	.versions header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-2) var(--space-3);
		font-size: var(--text-caption);
		font-weight: 600;
		color: var(--ink-muted);
		border-bottom: 1px solid var(--line);
	}

	.versions ol {
		list-style: none;
		margin: 0;
		padding: var(--space-1);
		overflow: auto;
		flex: 1;
	}

	.version {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--space-2);
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		font: inherit;
		font-size: var(--text-label);
	}

	.version:hover {
		background: var(--bg-hover);
	}

	.version.shown {
		background: color-mix(in oklch, var(--brand) 12%, transparent);
	}

	.version .subject {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.version .meta {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.follow {
		margin: var(--space-2);
	}
</style>
