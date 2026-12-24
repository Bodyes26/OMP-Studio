<script lang="ts">
	/**
	 * Riga di stato sotto il composer.
	 *
	 * Disegna le voci della zona `statusLine` definite dal layout (`layout.pinned`):
	 * - Controlli con stato (`fast`, `slow`, `prewalk`, `ctl.limit`, `ctl.cost`):
	 *   compaiono solo quando il loro stato/modello lo richiede (un pin non li fa comparire
	 *   se non hanno nulla da dire, preservando spazio per colonne strette);
	 * - Controlli contestuali (`ctl.context`, `ctl.mention`): anello di contesto con pannello
	 *   ContextPanel e inserimento rapido `@` nell'editor;
	 * - Comandi generici fissati dall'utente: resi tramite `ComposerPinnedItem`.
	 * - Voci non configurabili, che compaiono solo quando c'e' qualcosa da dire:
	 *   «in background» (turno ceduto, sessione non ancora quieta) e le voci di
	 *   stato delle estensioni di omp (`setStatus`), una per `statusKey`.
	 *
	 * Overflow:
	 * Se le voci superano la larghezza orizzontale disponibile, le voci in coda
	 * confluiscono automaticamente nel menu compatto «…» (`ComposerOverflowMenu`).
	 * La misura avviene via ResizeObserver con cache delle larghezze, evitando flicker
	 * al primo render.
	 */
	import type { AgentSession } from '../session.svelte';
	import type { ComposerLayout, PinnedCommand, CommandManifestEntry } from '../commandCatalog/types';
	import { statusEntries } from '../extensionUi';
	import { resolveLayout, itemsInZone } from '../commandCatalog/layout';
	import { COMMAND_MANIFEST } from '../commandCatalog/manifest/index';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { resolveFastModeControl, usageLimitDetail, usageLimitLabel } from '../sessionModes';
	import { resolveContextWindow } from '../contextReport';
	import { formatTokens } from '#lib/utils/format.ts';
	import {
		IconFastMode,
		IconSlowMode,
		IconPrewalk,
		IconRefresh,
		IconWarning,
		IconAt,
		IconLock,
		IconMic,
		IconClose
	} from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { DEFAULT_PREWALK_TARGETS, prewalkTargetRole } from '../prewalk';

	import Tooltip from '#lib/ui/Tooltip.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import ContextPanel from './ContextPanel.svelte';
	import ComposerPinnedItem from './ComposerPinnedItem.svelte';
	import ComposerOverflowMenu from './ComposerOverflowMenu.svelte';
	import { flip } from 'svelte/animate';
	import { scale } from 'svelte/transition';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	let {
		session,
		activeRole,
		isLab,
		layout,
		visible = true,
		draftTokens = 0,
		onActivateCommand,
		onInsertMention
	} = $props<{
		session: AgentSession;
		activeRole: string | null;
		isLab: boolean;
		layout?: ComposerLayout | null;
		visible?: boolean;
		draftTokens?: number;
		onActivateCommand?: (entry: CommandManifestEntry) => void;
		onInsertMention?: () => void;
	}>();

	const manifestMap = new Map(COMMAND_MANIFEST.map((entry) => [entry.id, entry]));

	// Layout effettivo: usa il prop se passato, altrimenti risolve dallo store impostazioni
	const resolvedLayout = $derived(
		layout !== undefined
			? (layout ?? resolveLayout(null, COMMAND_MANIFEST))
			: resolveLayout(settingsStore.composerLayout, COMMAND_MANIFEST)
	);

	const statusPins = $derived(itemsInZone(resolvedLayout, 'statusLine'));

	// Destinazione del prewalk: un ruolo (`@smol`, predefinito di omp) o un modello esplicito.
	const prewalkInto = $derived(session.prewalkTargets?.into ?? DEFAULT_PREWALK_TARGETS.into);
	const prewalkIntoRole = $derived(prewalkTargetRole(prewalkInto));
	// Il ruolo del prewalk si risolve sulla macchina che esegue la sessione.
	const machineConfig = $derived(modelSettingsStore.configFor(session.machineId, session.cwd));
	const prewalkIntoModel = $derived(
		prewalkIntoRole ? machineConfig?.modelRoles?.[prewalkIntoRole]?.trim() || '' : prewalkInto
	);
	const prewalkFallbacks = $derived(
		prewalkIntoRole ? machineConfig?.fallbackChains?.[prewalkIntoRole] || [] : []
	);
	const prewalkState = $derived(session.prewalk?.state ?? 'off');
	const prewalkTarget = $derived(session.prewalk?.target || '');
	const handedOffTo = $derived(
		session.prewalk?.handedOffTo || session.model?.name || session.model?.id || ''
	);
	const prewalkBusy = $derived(session.prewalkBusy || !session.isReady);

	const fastControl = $derived(
		resolveFastModeControl(session.model, {
			enabled: session.fastModeEnabled,
			active: session.fastModeActive,
			supported: session.fastModeSupported
		})
	);
	// Il laboratorio lavora con il suo modello fisso: velocita' e prewalk non si toccano.
	const showFast = $derived(!isLab && fastControl.visible);
	const showSlow = $derived(!isLab && session.slowModeSupported);
	// Senza una destinazione configurata, o gia' sul ruolo di destinazione, prewalk
	// non ha dove passare; dopo il passaggio resta per «ripeti».
	const showPrewalk = $derived(
		!isLab &&
			(prewalkState !== 'off' || (prewalkIntoModel !== '' && activeRole !== prewalkIntoRole))
	);
	$effect(() => {
		if (!visible || isLab || !session.isReady) return;
		void session.ensurePrewalkTargets();
	});
	const limit = $derived(session.usageLimit);
	const totalCost = $derived(session.totalCost);

	// Regola di visibilità: i controlli di sistema compaiono solo se c'è un'informazione reale
	// da comunicare. Un pin non li forza a schermo se lo stato è inattivo.
	function isPinActive(id: string): boolean {
		switch (id) {
			case 'fast':
				return showFast;
			case 'slow':
				return showSlow;
			case 'prewalk':
				return showPrewalk;
			case 'ctl.limit':
				return limit !== null;
			case 'ctl.cost':
				return totalCost !== null && totalCost > 0;
			case 'handoff-local':
				return session.handoffLocalSupported;
			default:
				// Controlli espliciti e comandi generici fissati dall'utente sono sempre visibili
				return true;
		}
	}

	/**
	 * Voci di sessione che non stanno nel layout: le si infila nella stessa
	 * sequenza dei pin (prima del costo, che resta spinto a destra) cosi'
	 * condividono misura e overflow. Gli id con `__` non collidono con i comandi.
	 */
	const BACKGROUND_ID = '__background';
	const DICTATION_ID = '__dictation';
	const EXT_PREFIX = '__ext:';
	const extStatus = $derived(statusEntries(session.extensionStatus));
	const extStatusText = $derived(new Map(extStatus.map((entry) => [entry.key, entry.text])));
	// Dettatura locale: fase, livello (0-1) e anteprima sono effimeri e vivono
	// solo nell'indicatore della cattura corrente.
	const dictationPct = $derived(
		Math.round(Math.min(1, Math.max(0, session.dictationLevel)) * 100)
	);
	const dictationStateLabel = $derived(
		session.dictationPhase === 'starting'
			? m.dictation_state_starting()
			: session.dictationPhase === 'recording'
				? m.dictation_state_recording()
				: session.dictationPhase === 'transcribing'
					? m.dictation_state_transcribing()
					: ''
	);
	const dictationTooltip = $derived.by(() => {
		const preview = session.dictationPreview.trim();
		if (preview) return m.dictation_preview_title({ text: preview });
		if (dictationStateLabel) return `${m.dictation_title()} · ${dictationStateLabel}`;
		return `${m.dictation_title()}: ${m.dictation_desc()}`;
	});
	const sessionItems = $derived.by((): PinnedCommand[] => {
		const items: PinnedCommand[] = [];
		const synthetic = (id: string): PinnedCommand => ({ id, zone: 'statusLine', form: 'chip', order: 0 });
		if (session.dictationPhase !== 'idle') items.push(synthetic(DICTATION_ID));
		if (session.backgroundPending) items.push(synthetic(BACKGROUND_ID));
		for (const entry of extStatus) items.push(synthetic(`${EXT_PREFIX}${entry.key}`));
		return items;
	});

	const activePins = $derived.by(() => {
		const pins = statusPins.filter((pin) => isPinActive(pin.id));
		if (sessionItems.length === 0) return pins;
		const costIndex = pins.findIndex((pin) => pin.id === 'ctl.cost');
		if (costIndex === -1) return [...pins, ...sessionItems];
		return [...pins.slice(0, costIndex), ...sessionItems, ...pins.slice(costIndex)];
	});
	const hasItems = $derived(activePins.length > 0);

	function extKey(id: string): string {
		return id.slice(EXT_PREFIX.length);
	}

	const fastPaused = $derived(fastControl.paused);
	const fastTooltip = $derived(
		fastControl.reason === 'always-active'
			? `${m.chat_v2_composer_modes_fast_title()}: ${m.chat_v2_composer_modes_fast_always_active()}`
			: fastPaused || fastControl.reason === 'unavailable'
				? `${m.chat_v2_composer_modes_fast_title()}: ${m.chat_v2_composer_modes_fast_unavailable()}`
				: `${m.chat_v2_composer_modes_fast_title()}: ${m.chat_v2_composer_modes_fast_desc()}`
	);
	const slowTooltip = $derived.by(() => {
		const base = `${m.chat_v2_composer_modes_slow_title()}: ${m.chat_v2_composer_modes_slow_desc()}`;
		if (!session.slowModeScope) return base;
		const scope =
			session.slowModeScope === 'session'
				? m.chat_v2_composer_modes_slow_scope_session()
				: m.chat_v2_composer_modes_slow_scope_global();
		return `${base} (${scope})`;
	});
	const prewalkTooltip = $derived.by(() => {
		if (session.prewalkBusy) return m.chat_v2_composer_prewalk_busy();
		const target = prewalkIntoRole ? `${prewalkInto} (${prewalkIntoModel})` : prewalkInto;
		if (prewalkFallbacks.length > 0) {
			return m.chat_v2_composer_prewalk_tooltip_with_fallbacks({
				target,
				fallbacks: prewalkFallbacks.join(', ')
			});
		}
		return m.chat_v2_composer_prewalk_tooltip({ target });
	});
	const costTooltip = $derived(
		session.subagentCost > 0
			? `${m.chat_v2_composer_context_cost_label()}: ${m.chat_session_cost_split({
					own: `$${(session.sessionCost ?? 0).toFixed(4)}`,
					subagents: `$${session.subagentCost.toFixed(4)}`
				})}`
			: m.chat_v2_composer_context_cost_label()
	);

	let speedBusy = $state(false);
	let contextMenuOpen = $state(false);
	let overflowOpen = $state(false);
	let overflowContextOpen = $state(false);

	function closeOverflow() {
		overflowOpen = false;
		overflowContextOpen = false;
	}

	/**
	 * Rapida e lenta sono livelli di servizio alternativi: accenderne uno spegne
	 * l'altro. Per le famiglie flex omp li alterna gia' da se', ma la corsia lenta
	 * di Anthropic e' un'impostazione separata e va spenta esplicitamente.
	 */
	async function toggleSpeed(tier: 'fast' | 'slow') {
		if (speedBusy) return;
		speedBusy = true;
		try {
			if (tier === 'fast') {
				if (fastControl.disabled || fastControl.nextEnabled === null) return;
				const enable = fastControl.nextEnabled;
				if (enable && session.slowModeEnabled && !(await session.setSlowMode(false))) return;
				await session.setFastMode(enable);
			} else {
				const enable = !session.slowModeEnabled;
				if (enable && session.fastModeEnabled && !(await session.setFastMode(false))) return;
				await session.setSlowMode(enable);
			}
		} finally {
			speedBusy = false;
		}
	}

	/** Il pulsante arma (se spento) e apre la scheda; con la scheda aperta la chiude. */
	function togglePrewalkCard() {
		if (session.prewalkCardOpen) session.closePrewalkCard();
		else session.openPrewalkCard({ arm: prewalkState === 'off' });
	}

	// --------------------------------------------------------------------------
	// Misurazione dinamica dell'overflow tramite ResizeObserver
	// --------------------------------------------------------------------------
	let lineEl = $state<HTMLDivElement | null>(null);
	let overflowCutIndex = $state<number>(-1); // -1 = tutto a schermo senza overflow

	interface CachedWidth {
		width: number;
		text: string;
	}
	const widthCache = new Map<string, CachedWidth>();

	// Chiave delle misure che dipendono dal testo mostrato, non solo dall'elenco
	// dei pin: contesto, limiti, costo, estensioni, Piano e lingua cambiano la
	// larghezza delle voci mentre la riga e' gia' montata. `draftTokens` cambia
	// ogni pochi tasti: la voce si rimisura dal ResizeObserver dedicato, non qui.
	const measureKey = $derived.by(() => {
		const limitKey = limit
			? `${limit.stage}:${limit.resetsAtSec ?? ''}:${
					'allowanceLeftPercent' in limit ? (limit.allowanceLeftPercent ?? '') : ''
				}:${'extraUsage' in limit ? String(limit.extraUsage) : ''}`
			: 'none';
		return [
			session.contextUsage?.tokens ?? '',
			session.contextUsage?.contextWindow ?? '',
			session.model?.contextWindow ?? '',
			limitKey,
			totalCost ?? '',
			extStatus.map((entry) => `${entry.key}=${entry.text}`).join('|'),
			session.prewalk?.state ?? '',
			session.prewalk?.target ?? '',
			handedOffTo,
			session.plan.active,
			session.plan.isLab,
			session.plan.planFilePath ?? '',
			session.plan.review !== null,
			session.isStreaming,
			session.dictationPhase,
			getLocale()
		].join('~');
	});

	function measuredWidth(node: HTMLElement, id: string, text: string, remeasure: boolean): number {
		const cached = widthCache.get(id);
		// Finche' il testo non cambia la larghezza resta quella della cache: la
		// lettura di offsetWidth forza il layout a ogni voce.
		if (!remeasure && cached && cached.text === text) return cached.width;
		const width = node.offsetWidth;
		if (width > 0 && (!cached || cached.width !== width || cached.text !== text)) {
			widthCache.set(id, { width, text });
		}
		return width > 0 ? width : (cached?.width ?? 0);
	}

	function checkOverflow(remeasure = false) {
		if (!lineEl) return;
		const gap = 8;
		const overflowBtnWidth = 32;
		const nodes = lineEl.querySelectorAll<HTMLElement>('.status-entry[data-pin-id]');
		// Aggiorna solo le voci il cui testo e' cambiato (o che il ResizeObserver
		// dichiara ridimensionate): niente offsetWidth a ogni giro.
		for (const node of nodes) {
			const id = node.dataset.pinId;
			if (!id) continue;
			measuredWidth(node, id, (node.textContent ?? '').trim(), remeasure);
		}
		// Le voci del Piano stanno sempre davanti: lo spazio per i pin e' il resto.
		// La somma include il gap che separa il prefisso dalla prima voce.
		let planWidth = 0;
		for (const node of nodes) {
			const id = node.dataset.pinId;
			if (!id || !id.startsWith('plan')) continue;
			planWidth += (widthCache.get(id)?.width ?? 0) + gap;
		}
		const containerWidth = lineEl.clientWidth - planWidth;
		// Se il prefisso Piano non lascia spazio, tutti i pin vanno nell'overflow:
		// uscire qui lasciava il taglio precedente, poi sbagliato.
		if (containerWidth <= 0) {
			overflowCutIndex = activePins.length > 0 ? 0 : -1;
			return;
		}

		let cumulative = 0;
		let cut = -1;

		for (let i = 0; i < activePins.length; i++) {
			const pin = activePins[i];
			const w = widthCache.get(pin.id)?.width ?? 60;
			const isFirst = i === 0;
			const nextTotal = cumulative + (isFirst ? 0 : gap) + w;

			const isLast = i === activePins.length - 1;
			const neededWithMore = nextTotal + (isLast ? 0 : gap + overflowBtnWidth);

			// Si taglia anche la prima voce se non entra: altrimenti restava
			// troncata dal bordo senza finire nel menu «…».
			if (neededWithMore > containerWidth) {
				cut = i;
				break;
			}
			cumulative = nextTotal;
		}

		overflowCutIndex = cut;
	}

	const visiblePins = $derived(
		overflowCutIndex === -1 ? activePins : activePins.slice(0, overflowCutIndex)
	);
	const overflowPins = $derived(
		overflowCutIndex === -1 ? [] : activePins.slice(overflowCutIndex)
	);

	// Struttura della riga: cambia solo quando cambiano le voci o il prefisso
	// Piano, non a ogni testo aggiornato (contatore, costo).
	const structureKey = $derived.by(() =>
		[
			activePins.map((pin) => `${pin.id}:${pin.form}`).join('|'),
			visiblePins.map((pin) => pin.id).join('|'),
			session.plan.active ? 'plan' : '',
			session.plan.planFilePath && !session.plan.nativeOnly ? 'plan-file' : '',
			!session.isStreaming && session.plan.review === null ? 'plan-review' : ''
		].join('~')
	);

	// Effetto strutturale: crea e aggancia il ResizeObserver solo mentre la
	// riga e' visibile e quando cambiano le voci disegnate.
	$effect(() => {
		if (!lineEl || !visible) return;
		void structureKey;
		const ro = new ResizeObserver(() => {
			checkOverflow(true);
		});
		ro.observe(lineEl);
		// Osservare anche le singole voci: un testo o un font caricato puo'
		// cambiarne la larghezza senza che cambi quella del contenitore.
		for (const node of lineEl.querySelectorAll<HTMLElement>('.status-entry[data-pin-id]')) {
			ro.observe(node);
		}
		return () => ro.disconnect();
	});

	// Effetto di misura: solo quando il contenuto o la struttura cambiano, e
	// una volta quando la riga torna visibile (nessun lavoro da nascosta).
	$effect(() => {
		if (!lineEl || !visible) return;
		void measureKey;
		void structureKey;
		checkOverflow();
	});

	// Il menu overflow non deve sopravvivere alla scomparsa del pulsante «…» o a un
	// cambio del taglio: al rimontaggio si riaprirebbe da solo.
	$effect(() => {
		void overflowCutIndex;
		void overflowPins.length;
		overflowOpen = false;
		overflowContextOpen = false;
	});

	function isPinnedDisabled(entry: CommandManifestEntry): boolean {
		if (entry.origin === 'studio') return false;
		return !session.isReady || session.isCompacting;
	}
</script>

{#if hasItems || session.plan.active}
	<div
		bind:this={lineEl}
		class="status-line"
		role="group"
		aria-label={m.chat_v2_composer_status_label()}
	>
		{#if session.plan.active}
			<!-- Modalita' Piano: prima voce, sempre visibile finche' e' accesa. -->
			<span class="status-entry status-plan" data-pin-id="plan">
				<span class="status-item on">
					<span class="status-icon"><IconLock /></span>{session.plan.isLab ? m.plan_lab_status_readonly() : m.plan_status_readonly()}
				</span>
			</span>
			{#if session.plan.planFilePath && !session.plan.nativeOnly}
				<span class="status-entry status-plan-file" data-pin-id="plan-file">
					<!-- Il percorso puo' essere troncato: il tooltip lo mostra intero. -->
					<Tooltip text={session.plan.planFilePath} placement="top" offset={6}>
						<span class="status-item">{m.plan_status_file({ path: session.plan.planFilePath })}</span>
					</Tooltip>
				</span>
				<!-- Niente controlli disattivati nella riga di stato: si mostra solo
				     quando la revisione puo' davvero riaprirsi. -->
				{#if !session.isStreaming && session.plan.review === null}
					<span class="status-entry" data-pin-id="plan-review">
						<Tooltip text={session.plan.isLab ? m.plan_lab_status_review_title() : m.plan_status_review_title()} placement="top" offset={6}>
							<button
								type="button"
								class="status-item"
								onclick={() => void session.plan.reopenReview()}
							>
								/plan-review
							</button>
						</Tooltip>
					</span>
				{/if}
			{/if}
		{/if}
		{#each visiblePins as pin (pin.id)}
			<span
				class="status-entry"
				class:status-cost={pin.id === 'ctl.cost'}
				class:status-dictation={pin.id === DICTATION_ID}
				data-pin-id={pin.id}
				animate:flip={{ duration: motionReduced() ? 0 : 180 }}
				in:scale={{ duration: motionReduced() ? 0 : 140, start: 0.85 }}
				out:scale={{ duration: motionReduced() ? 0 : 100, start: 0.85 }}
			>
				{#if pin.id === 'fast' && showFast}
					<Tooltip text={fastTooltip} placement="top" offset={6}>
						<button
							type="button"
							class="status-item"
							class:on={fastControl.on}
							class:paused={fastPaused}
							aria-pressed={fastControl.pressed}
							aria-label={fastTooltip}
							disabled={speedBusy || fastControl.disabled}
							onclick={() => void toggleSpeed('fast')}
						>
							<span class="status-icon"><IconFastMode /></span>{m.chat_v2_composer_status_fast()}
						</button>
					</Tooltip>
				{:else if pin.id === 'slow' && showSlow}
					<Tooltip text={slowTooltip} placement="top" offset={6}>
						<button
							type="button"
							class="status-item"
							class:on={session.slowModeEnabled}
							aria-pressed={session.slowModeEnabled}
							aria-label={m.chat_v2_composer_modes_slow_title()}
							disabled={speedBusy}
							onclick={() => void toggleSpeed('slow')}
						>
							<span class="status-icon"><IconSlowMode /></span>{m.chat_v2_composer_status_slow()}
						</button>
					</Tooltip>
				{:else if pin.id === 'prewalk' && showPrewalk}
					<Tooltip text={prewalkTooltip} placement="top" offset={6}>
						<button
							type="button"
							class="status-item"
							class:on={prewalkState !== 'off'}
							aria-pressed={prewalkState !== 'off'}
							aria-expanded={session.prewalkCardOpen}
							aria-label={prewalkState === 'off'
								? m.chat_v2_composer_prewalk_arm_aria()
								: m.chat_v2_composer_prewalk_card_aria()}
							disabled={prewalkBusy}
							onclick={togglePrewalkCard}
						>
							<span class="status-icon"><IconPrewalk /></span>{m.chat_v2_composer_prewalk_title().toLowerCase()}
							{#if prewalkState === 'armed'}
								<span class="status-target">→ {prewalkTarget || '…'}</span>
							{:else if prewalkState === 'handedOff'}
								<span class="status-target">· {handedOffTo || '…'}</span>
							{/if}
						</button>
					</Tooltip>
					{#if prewalkState === 'handedOff' && !prewalkBusy}
						<Tooltip
							text={m.chat_v2_composer_prewalk_restart_aria({
								from: session.prewalkTargets?.from ?? DEFAULT_PREWALK_TARGETS.from,
								into: prewalkInto
							})}
							placement="top"
							offset={6}
						>
							<button
								type="button"
								class="status-item"
								aria-label={m.chat_v2_composer_prewalk_restart_aria({
									from: session.prewalkTargets?.from ?? DEFAULT_PREWALK_TARGETS.from,
									into: prewalkInto
								})}
								onclick={() => void session.runPrewalkAction(() => session.restartPrewalk())}
							>
								<span class="status-icon"><IconRefresh /></span>{m.chat_v2_composer_prewalk_restart().toLowerCase()}
							</button>
						</Tooltip>
					{/if}
				{:else if pin.id === DICTATION_ID}
					<Tooltip text={dictationTooltip} placement="top" offset={6}>
						<span
							class="status-item dictation-item"
							role="status"
							aria-live="polite"
							aria-label={`${m.dictation_title()}: ${dictationStateLabel}`}
						>
							<span class="status-icon"><IconMic /></span>
							<span class="dictation-label">{dictationStateLabel}</span>
							{#if session.dictationPhase === 'recording'}
								<span class="dictation-meter" aria-hidden="true">
									<span class="dictation-level" style={`width: ${dictationPct}%`}></span>
								</span>
								<span class="dictation-percent font-mono tabular-nums">{dictationPct}%</span>
							{/if}
						</span>
					</Tooltip>
					<Tooltip text={m.dictation_cancel_aria()} placement="top" offset={6}>
						<button
							type="button"
							class="status-item dictation-cancel ui-press"
							aria-label={m.dictation_cancel_aria()}
							onclick={() => session.cancelDictation()}
						>
							<IconClose />
						</button>
					</Tooltip>
				{:else if pin.id === BACKGROUND_ID}
					<Tooltip text={m.chat_v2_composer_status_background_tooltip()} placement="top" offset={6}>
						<span class="status-item background" role="status">
							<span class="background-dot" aria-hidden="true"></span>{m.chat_v2_composer_status_background()}
						</span>
					</Tooltip>
				{:else if pin.id.startsWith(EXT_PREFIX)}
					{@const key = extKey(pin.id)}
					<Tooltip
						text={`${m.chat_v2_composer_extension_status_tooltip({ key })}: ${extStatusText.get(key) ?? ''}`}
						placement="top"
						offset={6}
					>
						<span class="status-item ext-status">{extStatusText.get(key) ?? ''}</span>
					</Tooltip>
				{:else if pin.id === 'ctl.limit' && limit}
					<Tooltip text={usageLimitDetail(limit)} placement="top" offset={6}>
						<span class="status-item warn" role="status">
							<span class="status-icon"><IconWarning /></span>{usageLimitLabel(limit)}
						</span>
					</Tooltip>
				{:else if pin.id === 'ctl.cost' && totalCost !== null && totalCost > 0}
					<Tooltip text={costTooltip} placement="top" offset={6}>
						<span class="status-item">
							${totalCost < 0.01 ? totalCost.toFixed(4) : totalCost.toFixed(2)}
						</span>
					</Tooltip>
				{:else if pin.id === 'ctl.context'}
					<!-- Controllo finestra di contesto pinnato nella statusLine -->
					<MenuButton
						open={contextMenuOpen}
						title={m.chat_v2_composer_context_title()}
						tooltip={session.cacheWarmingInFlight
							? `${m.chat_v2_composer_context_title()} · ${m.chat_v2_composer_modes_cache_in_flight({ phase: session.cacheWarmingInFlight.phase })}`
							: undefined}
						hasPopup="dialog"
						contentRole="dialog"
						align="right"
						width="320px"
						onToggle={() => (contextMenuOpen = !contextMenuOpen)}
						onClose={() => (contextMenuOpen = false)}
					>
						{#snippet trigger()}
							{@const maxCtx = resolveContextWindow(session.contextUsage, session.model?.contextWindow)}
							{@const used = (session.contextUsage?.tokens || 0) + draftTokens}
							{@const pct = Math.min(1, used / maxCtx)}
							{@const C = 2 * Math.PI * 7}
							<span class="context-ring-wrap">
								<svg viewBox="0 0 18 18" class="context-ring" aria-hidden="true">
									<circle cx="9" cy="9" r="7" fill="none" stroke="var(--line)" stroke-width="2.2" />
									<circle
										cx="9"
										cy="9"
										r="7"
										fill="none"
										stroke={pct > 0.85 ? 'var(--danger)' : pct > 0.6 ? 'var(--warn)' : 'var(--ink)'}
										stroke-width="2.2"
										stroke-linecap="round"
										stroke-dasharray={C}
										stroke-dashoffset={C * (1 - pct)}
									/>
								</svg>
								{#if session.cacheWarmingInFlight}
									<span class="context-warming-dot" aria-hidden="true"></span>
								{/if}
							</span>
							<span class="context-numbers font-mono tabular-nums">
								{formatTokens(used)}<span class="context-max">/{formatTokens(maxCtx)}</span>
							</span>
						{/snippet}
						{#snippet children()}
							<ContextPanel
								{session}
								cacheWarmingMode={settingsStore.general.cacheWarming}
								{draftTokens}
								onCompact={() => {
									contextMenuOpen = false;
									void session.requestCompact();
								}}
							/>
						{/snippet}
					</MenuButton>
				{:else if pin.id === 'ctl.mention'}
					<!-- Tasto menzione @ pinnato nella statusLine -->
					<Tooltip text={m.chat_v2_composer_mention_title()} placement="top" offset={6}>
						<button
							type="button"
							class="status-item"
							aria-label={m.chat_v2_composer_mention_title()}
							onclick={() => onInsertMention?.()}
						>
							<span class="status-icon"><IconAt /></span>{m.composer_status_line_mention_label()}
						</button>
					</Tooltip>
				{:else}
					<!-- Qualsiasi altro comando generico fissato dall'utente -->
					{@const entry = manifestMap.get(pin.id)}
					{#if entry}
						<ComposerPinnedItem
							{entry}
							form={pin.form}
							zone="statusLine"
							disabled={isPinnedDisabled(entry)}
							onActivate={onActivateCommand}
						/>
					{/if}
				{/if}
			</span>
		{/each}

		<!-- Menu di overflow se la riga supera la larghezza disponibile -->
		{#if overflowPins.length > 0}
			<span
				class="status-entry status-overflow"
				class:pushed-right={overflowPins.some((p) => p.id === 'ctl.cost')}
			>
				<ComposerOverflowMenu
					open={overflowOpen}
					onToggle={() => {
						overflowOpen = !overflowOpen;
						overflowContextOpen = false;
					}}
					onClose={closeOverflow}
				>
					{#each overflowPins as pin (pin.id)}
						{#if pin.id === 'fast'}
							<button
								type="button"
								role="menuitem"
								class="overflow-menu-item"
								class:is-active={fastControl.on}
								class:paused={fastPaused}
								title={fastTooltip}
								aria-label={fastTooltip}
								disabled={speedBusy || fastControl.disabled}
								onclick={() => {
									closeOverflow();
									void toggleSpeed('fast');
								}}
							>
								<IconFastMode />
								<span class="overflow-label">{m.chat_v2_composer_modes_fast_title()}</span>
							</button>
						{:else if pin.id === 'slow'}
							<button
								type="button"
								role="menuitem"
								class="overflow-menu-item"
								class:is-active={session.slowModeEnabled}
								title={m.chat_v2_composer_modes_slow_title()}
								onclick={() => {
									closeOverflow();
									void toggleSpeed('slow');
								}}
							>
								<IconSlowMode />
								<span class="overflow-label">{m.chat_v2_composer_modes_slow_title()}</span>
							</button>
						{:else if pin.id === 'prewalk'}
							<button
								type="button"
								role="menuitem"
								class="overflow-menu-item"
								class:is-active={prewalkState !== 'off'}
								title={m.chat_v2_composer_prewalk_title()}
								onclick={() => {
									closeOverflow();
									togglePrewalkCard();
								}}
							>
								<IconPrewalk />
								<span class="overflow-label">{m.chat_v2_composer_prewalk_title()}</span>
							</button>
						{:else if pin.id === DICTATION_ID}
							<div class="overflow-menu-item dictation-overflow" role="status" aria-live="polite" title={dictationTooltip}>
								<span class="status-icon"><IconMic /></span>
								<span class="overflow-label">{dictationStateLabel}</span>
								{#if session.dictationPhase === 'recording'}
									<span class="dictation-meter" aria-hidden="true">
										<span class="dictation-level" style={`width: ${dictationPct}%`}></span>
									</span>
									<span class="dictation-percent font-mono tabular-nums">{dictationPct}%</span>
								{/if}
							</div>
							<button
								type="button"
								class="overflow-menu-item"
								onclick={() => {
									closeOverflow();
									session.cancelDictation();
								}}
							>
								<IconClose />
								<span class="overflow-label">{m.dictation_cancel_aria()}</span>
							</button>
						{:else if pin.id === BACKGROUND_ID}
							<div class="overflow-menu-item" role="presentation" title={m.chat_v2_composer_status_background_tooltip()}>
								<span class="background-dot" aria-hidden="true"></span>
								<span class="overflow-label">{m.chat_v2_composer_status_background()}</span>
							</div>
						{:else if pin.id.startsWith(EXT_PREFIX)}
							{@const key = extKey(pin.id)}
							{@const extText = extStatusText.get(key) ?? ''}
							<div
								class="overflow-menu-item ext-status-row"
								role="presentation"
								title={`${m.chat_v2_composer_extension_status_tooltip({ key })}: ${extText}`}
							>
								<span class="ext-status-key">{key}</span>
								<span class="ext-status-text overflow-label">{extText}</span>
							</div>
						{:else if pin.id === 'ctl.limit' && limit}
							<div class="overflow-menu-item warn" role="presentation" title={usageLimitLabel(limit)}>
								<IconWarning />
								<span class="overflow-label">{usageLimitLabel(limit)}</span>
							</div>
						{:else if pin.id === 'ctl.cost' && totalCost !== null && totalCost > 0}
							<div class="overflow-menu-item" role="presentation">
								<span class="overflow-label">${totalCost < 0.01 ? totalCost.toFixed(4) : totalCost.toFixed(2)}</span>
							</div>
						{:else if pin.id === 'ctl.context'}
							<!-- Il contesto in overflow apre lo stesso pannello: non deve
							     finire in un prompt /ctl.context. -->
							<MenuButton
								open={overflowContextOpen}
								title={m.chat_v2_composer_context_title()}
								tooltip={session.cacheWarmingInFlight
									? `${m.chat_v2_composer_context_title()} · ${m.chat_v2_composer_modes_cache_in_flight({ phase: session.cacheWarmingInFlight.phase })}`
									: undefined}
								hasPopup="dialog"
								contentRole="dialog"
								align="right"
								width="320px"
								className="overflow-context-menu"
								onToggle={() => (overflowContextOpen = !overflowContextOpen)}
								onClose={() => (overflowContextOpen = false)}
							>
								{#snippet trigger()}
									{@const maxCtx = resolveContextWindow(session.contextUsage, session.model?.contextWindow)}
									{@const used = (session.contextUsage?.tokens || 0) + draftTokens}
									{@const pct = Math.min(1, used / maxCtx)}
									{@const C = 2 * Math.PI * 7}
									<span class="overflow-context-trigger">
										<span class="context-ring-wrap">
											<svg viewBox="0 0 18 18" class="context-ring" aria-hidden="true">
												<circle cx="9" cy="9" r="7" fill="none" stroke="var(--line)" stroke-width="2.2" />
												<circle
													cx="9"
													cy="9"
													r="7"
													fill="none"
													stroke={pct > 0.85 ? 'var(--danger)' : pct > 0.6 ? 'var(--warn)' : 'var(--ink)'}
													stroke-width="2.2"
													stroke-linecap="round"
													stroke-dasharray={C}
													stroke-dashoffset={C * (1 - pct)}
												/>
											</svg>
											{#if session.cacheWarmingInFlight}
												<span class="context-warming-dot" aria-hidden="true"></span>
											{/if}
										</span>
										<span class="overflow-context-label">{m.chat_v2_composer_context_title()}</span>
										<span class="context-numbers font-mono tabular-nums">
											{formatTokens(used)}<span class="context-max">/{formatTokens(maxCtx)}</span>
										</span>
									</span>
								{/snippet}
								{#snippet children()}
									<ContextPanel
										{session}
										cacheWarmingMode={settingsStore.general.cacheWarming}
										{draftTokens}
										onCompact={() => {
											closeOverflow();
											void session.requestCompact();
										}}
									/>
								{/snippet}
							</MenuButton>
						{:else if pin.id === 'ctl.mention'}
							<button
								type="button"
								role="menuitem"
								class="overflow-menu-item"
								title={m.chat_v2_composer_mention_title()}
								onclick={() => {
									closeOverflow();
									onInsertMention?.();
								}}
							>
								<IconAt />
								<span class="overflow-label">{m.chat_v2_composer_mention_title()}</span>
							</button>
						{:else}
							{@const entry = manifestMap.get(pin.id)}
							{#if entry}
								<!-- Un controllo generico non e' un comando: non mandarlo
								     al modello come /id. I comandi restano attivabili. -->
								{#if entry.origin === 'control'}
									<div class="overflow-menu-item" role="presentation" title={`/${entry.id}`}>
										<span class="overflow-label">/{entry.id}</span>
									</div>
								{:else}
									<button
										type="button"
										role="menuitem"
										class="overflow-menu-item"
										title={`/${entry.id}`}
										disabled={isPinnedDisabled(entry)}
										onclick={() => {
											closeOverflow();
											onActivateCommand?.(entry);
										}}
									>
										<span class="overflow-label">/{entry.id}</span>
									</button>
								{/if}
							{/if}
						{/if}
					{/each}
				</ComposerOverflowMenu>
			</span>
		{/if}
	</div>
{/if}

<style>
	/* Fuori dal riquadro del composer, in stile riga di stato della TUI: monospazio
	   piccolo, voci separate da un punto, il costo spinto a destra. */
	.status-line {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		column-gap: 8px;
		padding: 4px 6px 0;
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--ink-faint);
		min-width: 0;
		overflow: hidden;
		/* Ogni voce ha il suo punto a sinistra, dentro lo spazio fra le voci: a inizio
		   riga cade fuori dal bordo sinistro e viene tagliato. */
		clip-path: inset(-6px -6px -6px 6px);
	}

	.status-entry {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
	}

	.status-plan::before {
		content: none !important;
	}
	.status-plan-file .status-item {
		max-width: 260px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		display: inline-block;
	}

	.status-entry:not(.status-cost)::before {
		content: '·';
		width: 8px;
		margin-left: -8px;
		text-align: center;
		color: var(--line-strong);
	}

	.status-cost {
		margin-left: auto;
	}

	.status-overflow.pushed-right {
		margin-left: auto;
	}

	.status-item {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 6px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: inherit;
		font: inherit;
		white-space: nowrap;
		--icon-size: 11px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	button.status-item {
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	button.status-item:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	button.status-item:disabled {
		opacity: 0.45;
		color: var(--ink-faint);
		cursor: not-allowed;
	}

	/* Accesso: la tinta d'accento e' la stessa delle pillole del composer,
	   cosi' lo stato acceso si legge allo stesso modo dentro e fuori. */
	.status-item.on {
		color: var(--ink);
		background: color-mix(in oklch, var(--brand) 9%, transparent);
	}

	.status-item.on .status-icon {
		color: var(--brand-ink);
	}

	.status-item.paused,
	.status-item.warn {
		color: var(--warn);
	}
	button.status-item.on:hover:not(:disabled) {
		background: color-mix(in oklch, var(--brand) 14%, transparent);
		color: var(--ink);
	}

	/* Il costo e' a fine riga: un gradino sopra il grigio delle voci per
	   leggerlo senza doverlo cercare. */
	.status-cost .status-item {
		color: var(--ink-muted);
	}

	.status-icon {
		display: inline-flex;
		align-items: center;
	}

	/* Lavoro in background: un punto che respira, come il riscaldamento della
	   cache, e il testo in `--ink-muted`. Discreto: non e' un'attenzione. */
	.status-item.background {
		color: var(--ink-muted);
	}

	/* Dettatura locale: barra del livello e percentuale sono statiche (nessuna
	   animazione); lo stato resta scritto nell'etichetta. */
	.dictation-item {
		color: var(--ink);
		gap: 5px;
	}
	.dictation-item .status-icon {
		color: var(--brand-ink);
	}
	.dictation-label {
		color: var(--ink-muted);
	}
	.dictation-meter {
		display: inline-block;
		width: 44px;
		height: 5px;
		border-radius: var(--radius-full);
		background: var(--line);
		overflow: hidden;
	}
	.dictation-level {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--brand-ink);
	}
	.dictation-percent {
		min-width: 4ch;
		text-align: right;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
	.dictation-cancel {
		--icon-size: 11px;
		padding: 2px 4px;
	}
	.dictation-overflow .dictation-meter {
		width: 36px;
	}
	.dictation-overflow .dictation-percent {
		flex-shrink: 0;
	}

	.background-dot {
		width: 6px;
		height: 6px;
		flex-shrink: 0;
		border-radius: var(--radius-full);
		background: var(--ink-muted);
		animation: background-breathe 1.6s ease-in-out infinite;
	}

	@keyframes background-breathe {
		50% {
			opacity: 0.3;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.background-dot,
		.context-warming-dot {
			animation: none;
		}
	}

	/* Voce di un'estensione: testo libero, tagliato con ellissi. */
	.status-item.ext-status {
		display: inline-block;
		max-width: 240px;
		overflow: hidden;
		text-overflow: ellipsis;
		vertical-align: middle;
	}

	.ext-status-row {
		cursor: default;
		max-width: 100%;
		min-width: 0;
		overflow: hidden;
	}

	.ext-status-key {
		color: var(--ink-faint);
		flex-shrink: 0;
		max-width: 45%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.ext-status-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.status-target {
		color: var(--ink-muted);
		max-width: 140px;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* Voci del menu di overflow: occupano tutta la riga e troncano il testo con
	   ellissi, cosi' un'etichetta lunga non esce dal popover da 260 px. */
	.overflow-menu-item {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-width: 0;
		max-width: 100%;
		overflow: hidden;
		padding: 6px 10px;
		border-radius: var(--radius-md);
		background: transparent;
		border: none;
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		cursor: pointer;
		text-align: left;
		white-space: nowrap;
		--icon-size: 13px;
	}

	.overflow-menu-item :global(svg) {
		flex-shrink: 0;
	}

	.overflow-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.overflow-menu-item:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.overflow-menu-item:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.overflow-menu-item.is-active {
		color: var(--brand-ink);
	}

	.overflow-menu-item.paused {
		color: var(--warn);
	}

	.overflow-menu-item.warn {
		color: var(--warn);
	}

	/* Contesto nel menu di overflow: stessa riga compatta delle altre voci. */
	:global(.menu-button.overflow-context-menu) {
		width: 100%;
		height: auto;
		min-height: 30px;
		justify-content: flex-start;
		padding: 6px 10px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
	}
	:global(.menu-button.overflow-context-menu:hover:not(:disabled)),
	:global(.menu-button.overflow-context-menu.active) {
		background: var(--bg-hover);
	}
	.overflow-context-trigger {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-width: 0;
	}
	.overflow-context-label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Elementi SVG del contesto */
	.context-ring {
		width: 18px;
		height: 18px;
		transform: rotate(-90deg);
	}

	.context-ring-wrap {
		position: relative;
		display: inline-flex;
	}

	.context-warming-dot {
		position: absolute;
		top: -2px;
		right: -3px;
		width: 7px;
		height: 7px;
		border-radius: var(--radius-full);
		background: var(--warn);
		border: 1.5px solid var(--bg-raised);
		animation: context-warming 1.2s ease-in-out infinite;
	}

	@keyframes context-warming {
		50% {
			opacity: 0.35;
		}
	}

	.context-numbers {
		display: inline-block;
		flex-shrink: 0;
		/* Larghezza minima in ch: il contatore non balla mentre cambiano i token. */
		min-width: 12ch;
		white-space: nowrap;
		font-size: var(--text-caption);
		color: var(--ink);
	}

	.context-max {
		color: var(--ink-faint);
	}
</style>
