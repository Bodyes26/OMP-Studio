<!--
  Avviso sopra il composer quando le copie del progetto divergono (R-MI-22).

  Approvato in anteprima (F23, variante B): una striscia agganciata al
  composer come la riga di attenzione del vassoio, perché è lì che si lavora
  e lì il rischio di scrivere sulla copia sbagliata si vede. «Confronta» apre
  la colonna Git; «Più tardi» la toglie finché lo stato delle copie non cambia.

  Con un conflitto vero l'unione non si fa da sola: la striscia nomina i file
  e offre «Risolvi», che affida il lavoro a un agente su questa macchina con il
  compito già scritto (R-MI-61). Quando il giro automatico non basta per più
  di una copia (conflitti su più branch, copie in attesa della cartella libera,
  modifiche non committate altrove) l'azione diventa «Allinea tutto» (R-MI-74):
  committa le modifiche in sospeso di ogni copia, le scambia e solo se serve
  passa all'agente. La fase del giro si legge accanto ai pulsanti.
-->
<script module lang="ts">
	/** Impronta ignorata per progetto: sopravvive al cambio di scheda, non al riavvio. */
	const dismissed = $state<Record<string, string>>({});
	/**
	 * Ultima rilettura git per progetto: la striscia e' montata per ogni chat,
	 * e senza questa mappa ognuna rilanciava lo stesso `git_upstream_status`
	 * delle stesse copie (S5-07).
	 */
	const refreshedAt = new Map<string, { group: string; at: number }>();
</script>

<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { untrack } from 'svelte';
	import { supportsGitStateBeat } from '#lib/backend/ipc.ts';
	import { perfLegacy } from '#lib/perfLegacy.ts';
	import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
	import { copyStripRefreshDue, RECONCILE_INTERVAL_MS } from '#lib/stores/copySyncCadence.ts';
	import { projectStore, normalizeProjectPath } from '#lib/stores/projects.svelte.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import { copyDivergence, copyPending, dirtyCopiesElsewhere, divergenceSummary, pendingReasonText, projectGroup, provenance, refreshCopiesGit, machineName } from '#lib/stores/projectMachines.svelte.ts';
	import { groupAgentState } from '#lib/stores/projectActivity.ts';
	import { copySyncStore } from '#lib/stores/copySync.svelte.ts';
	import { copyStripVisible } from '#lib/stores/projectCopies.ts';
	import { requestCopyConflictResolution } from '#lib/stores/copyConflictTask.ts';
	import { copyStripAction, alignPhaseText, alignStatusVisible, alignWaitingText } from '#lib/stores/copyAlign.svelte.ts';
	import { copyAlign } from '#lib/stores/copyAlignLive.svelte.ts';
	import { useNotices, type NoticeAction } from '#lib/ui/notices.svelte.ts';

	let { projectId, visible = true, newSession = false }: { projectId: string; visible?: boolean; newSession?: boolean } = $props();

	const project = $derived(projectStore.projects.find((p) => p.id === projectId));
	const view = $derived(project ? provenance(project) : null);
	const divergence = $derived(project ? copyDivergence(project) : null);
	/** Divergenza vera (commit, conflitto, maiuscole), non le sole modifiche in sospeso. */
	const realDivergence = $derived(divergence !== null && divergence.reasons.some((reason) => reason !== 'uncommitted'));
	/**
	 * TM-6: con piu' copie la striscia dice «controllo le copie» dal primo
	 * fotogramma, finche' lo stato git di ogni copia non e' noto. Usa l'ultimo
	 * dato noto in memoria (githubStore): se c'e' gia', non c'e' attesa.
	 */
	const copiesKnown = $derived.by(() => {
		if (!view || view.kind !== 'copies') return true;
		return view.copies.filter((copy) => copy.online).every((copy) => {
			const path = copy.project.canonicalProjectPath;
			if (!path) return false;
			return Boolean(githubStore.upstreamByPath[normalizeProjectPath(path).toLowerCase()]);
		});
	});
	const checking = $derived(view?.kind === 'copies' && !copiesKnown);
	/** Il primo conflitto vero: e' quello che «Risolvi» consegna all'agente. */
	const conflict = $derived(divergence?.conflicts.find((entry) => entry.files.length > 0) ?? null);
	/**
	 * «Allinea tutto» (R-MI-74) si offre quando il giro automatico non basta:
	 * un conflitto vero, copie che aspettano la cartella libera (un commit in
	 * arrivo bloccato da modifiche non committate), oppure modifiche non
	 * committate su un'altra copia. Con un solo conflitto e nient'altro da
	 * committare resta il pulsante stretto «Risolvi» (R-MI-61), che unisce una
	 * gemella sola.
	 */
	const pending = $derived(project ? copyPending(project) : []);
	const dirtyElsewhere = $derived(project ? dirtyCopiesElsewhere(project) : []);
	const otherCopiesDirty = $derived(dirtyElsewhere.length > 0);
	const uncommitted = $derived(Boolean(divergence?.reasons.includes('uncommitted')) || otherCopiesDirty);
	/**
	 * R-MI-93: finche' il sync automatico e' in corso o non ha chiuso il primo
	 * confronto, e mentre una sessione lavora su una qualunque copia, la
	 * striscia resta nascosta; le modifiche in corso sono attese.
	 */
	const localCopyId = $derived(view?.copies.find((copy) => copy.local)?.project.id ?? null);
	const syncPending = $derived(localCopyId !== null && copySyncStore.initialSyncPendingFor(localCopyId));
	const sessionWorking = $derived.by(() => {
		if (!project) return false;
		const state = groupAgentState(projectGroup(project));
		return state === 'working' || state === 'attention';
	});
	/**
	 * Cosa offre la striscia: «Risolvi» per un conflitto solo (R-MI-61),
	 * «Allinea tutto» quando il giro automatico non basta per piu' copie
	 * (R-MI-74). La scelta sta in `copyAlign.svelte.ts`, provata senza finestra.
	 */
	const action = $derived(copyStripAction({
		// Conta il conflitto solo se ha file da unire: senza, «Risolvi» non ha
		// un compito da consegnare e l'azione resta l'allineamento.
		conflicts: conflict ? (divergence?.conflicts.length ?? 0) : 0,
		pending: pending.map((branch) => branch.name),
		otherCopiesDirty
	}));
	// Le copie possono essere ferme senza essere divergenti (S3-link-front-04) o
	// avere modifiche non committate solo su un'altra macchina (R-MI-74): la
	// striscia compare lo stesso, perche' e' li' che si offre l'allineamento.
	// La regola di visibilita' e' pura e sta in `projectCopies.ts` (R-MI-93).
	const stripVisible = $derived(project ? copyStripVisible({
		realDivergence,
		pending: pending.length > 0,
		uncommitted,
		checking,
		syncPending,
		sessionWorking,
		newSession
	}) : false);
	const signature = $derived(divergence?.signature ?? [
		`align`,
		...pending.map((branch) => `${branch.name}@${branch.behind}`).sort(),
		...dirtyElsewhere.map((entry) => `${entry.name}:${entry.count}`).sort()
	].join('|'));
	/**
	 * Lo stato del giro tiene la striscia a schermo anche quando le copie
	 * tornano pulite: l'esito «In attesa di …» deve arrivare all'utente
	 * (S11-G5, F3), non sparire insieme alla divergenza che l'ha aperta.
	 */
	const alignVisible = $derived(copyAlign.projectId === projectId && alignStatusVisible(copyAlign));
	// L'esito esplicito di «Allinea tutto» resta comunque visibile: e' la
	// risposta a un'azione appena chiesta, anche se l'agente si e' messo al lavoro.
	const shown = $derived((stripVisible || alignVisible) && dismissed[projectId] !== signature);
	/**
	 * Righe che raccontano perche' la striscia c'e': la divergenza, e le copie
	 * ferme che aspettano la cartella libera (R-MI-27).
	 */
	const detail = $derived([
		...(divergence ? divergenceSummary(divergence) : []),
		...pending.map((branch) => pendingReasonText(branch)),
		// Senza divergenza le righe dei file sporchi altrove non ci sono: le
		// aggiunge qui chi spiega perche' «Allinea tutto» serve (R-MI-74).
		...(divergence ? [] : dirtyElsewhere.map((entry) => m.copies_diverged_uncommitted({ machine: entry.name, count: entry.count })))
	]);
	/**
	 * Fase del giro: in corso qui, l'esito se andato male, e — a giro concluso —
	 * le copie che restano in attesa (S11-G5, F3): senza, l'elenco si vedeva
	 * solo per pochi istanti e le copie spente o occupate non arrivavano mai
	 * all'utente.
	 */
	const alignPhase = $derived.by(() => {
		// Il giro appartiene a una tessera: la striscia di un'altra non lo racconta.
		if (copyAlign.projectId !== null && copyAlign.projectId !== projectId) return null;
		return alignStatusVisible(copyAlign) ? alignPhaseText(copyAlign) : null;
	});
	const alignWaiting = $derived(
		alignStatusVisible(copyAlign) ? alignWaitingText(copyAlign.waiting) : null
	);

	// Un nuovo riepilogo dell'host ricrea gli oggetti progetto, non le copie.
	// Il timer dipende dalle destinazioni, non dalle istanze o dallo stato Git.
	const copyGroup = $derived(visible && view?.kind === 'copies'
		? JSON.stringify(view.copies.map(c => [c.machineId, c.project.canonicalProjectPath, c.online]))
		: null);
	$effect(() => {
		const group = copyGroup;
		const id = projectId;
		if (!group) return;
		const read = () => {
			const target = project;
			if (!target || view?.kind !== 'copies') return;
			const now = Date.now();
			const last = refreshedAt.get(id);
			const announced = !perfLegacy('gitWatch') && !perfLegacy('linkPush') && view.copies.every(copy => {
				if (!copy.online) return true;
				const path = copy.project.canonicalProjectPath;
				return path && githubStore.upstreamFor(copy.machineId, path)
					&& gitStateStore.isTracked(path, copy.machineId)
					&& (copy.local ? gitStateStore.hasLocalWatcher(path) : supportsGitStateBeat(copy.machineId));
			});
			if (last?.group === group && !copyStripRefreshDue(now - last.at, announced)) return;
			refreshedAt.set(id, { group, at: now });
			refreshCopiesGit(target);
		};
		untrack(read);
		const timer = setInterval(() => {
			if (document.visibilityState !== 'hidden') read();
		}, RECONCILE_INTERVAL_MS);
		return () => clearInterval(timer);
	});

	let resolving = $state(false);

	function compare(): void {
		window.dispatchEvent(new CustomEvent('studio-show-git'));
	}
	function later(): void {
		dismissed[projectId] = signature;
		// «Più tardi» chiude anche l'esito dell'ultimo giro: alla prossima
		// comparsa la striscia riparte pulita (R-MI-74).
		copyAlign.reset();
	}
	async function resolve(): Promise<void> {
		if (!project || !conflict || resolving) return;
		// L'unione la fa un agente DI QUESTA macchina: la copia e' la locale,
		// anche quando la chat aperta e' quella dell'altra (R-MI-61).
		const local = divergence?.copies.find((entry) => entry.copy.local)?.copy.project;
		if (!local) return;
		resolving = true;
		try {
			await requestCopyConflictResolution({
				project: local,
				branch: conflict.branch,
				machine: conflict.machine,
				files: conflict.files
			});
		} finally {
			resolving = false;
		}
	}

	/** «Allinea tutto» (R-MI-74): committa, scambia e, se serve, passa all'agente. */
	async function alignAll(): Promise<void> {
		if (!project || copyAlign.running) return;
		await copyAlign.allinea(project);
	}
	useNotices(() => {
		if (!visible || !shown) return [];
		const actions: NoticeAction[] = [];
		if (action === 'resolve' && conflict) {
			actions.push({
				label: m.copies_diverged_resolve(),
				title: m.copies_diverged_resolve_hint({ machine: machineName(conflict.machine) }),
				run: () => void resolve(),
				primary: true,
				disabled: resolving
			});
		}
		if (action === 'align') {
			actions.push({
				label: m.copies_align_all(),
				title: m.copies_align_all_hint(),
				run: () => void alignAll(),
				primary: true,
				disabled: copyAlign.running
			});
		}
		actions.push(
			{ label: m.copies_diverged_compare(), run: compare },
			{ label: m.copies_diverged_later(), run: later }
		);
		return [{
			key: projectId,
			tone: copyAlign.phase === 'error' && alignPhase
				? 'error'
				: checking && !divergence && pending.length === 0 ? 'info' : 'warn',
			text: divergence ? m.copies_diverged_title() : checking ? m.tm_copies_checking() : pending.length > 0 ? m.copies_pending_title() : m.copies_align_title(),
			detail: detail.join(' · ') || undefined,
			note: [alignPhase, alignWaiting].filter(Boolean).join(' · ') || undefined,
			actions,
			closable: false
		}];
	});
</script>
