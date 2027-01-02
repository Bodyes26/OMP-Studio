import { untrack } from 'svelte';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { isTerminalPhase, ompPeerUpdate, restartStudio } from '#lib/backend/ompPeerUpdate.svelte.ts';
import { phaseIsTerminal } from '#lib/backend/peerUpdateOperation.ts';
import { currentWaitReasons, peerUpdate, reportUpdatePhase } from '#lib/backend/peerUpdate.svelte.ts';
import { compareOmpVersions, compareStudioVersions, needsManualUpdate, type WaitReason } from '#lib/backend/peerUpdateRules.ts';
import { routeErrorText, type MachineId } from '#lib/backend/ipc.ts';
import { notificationManager } from './notifications.svelte.ts';
import { ompChangelogStore } from './ompChangelog.svelte.ts';
import { ompUpdater } from './ompUpdater.svelte.ts';
import { ompVersionStore } from './ompVersion.svelte.ts';
import { studioUpdaterStore } from './studioUpdater.svelte.ts';
import { updateNews } from './updateNews.svelte.ts';

export interface VersionChange {
	from: string;
	to: string;
}

export type UpdatePhase = 'checking' | 'available' | 'running' | 'busy' | 'ready' | 'restarting' | 'error' | 'current';
export type UpdateProduct = 'studio' | 'omp';

const WAIT_INTERVAL_MS = 5000;

/**
 * Un solo posto per aggiornare Studio e omp, qui e sulle macchine collegate
 * (AGG-001, AGG-007). Non scarica nulla da se': unisce gli aggiornatori
 * esistenti e decide che cosa mostrare.
 */
class UpdateCenter {
	view = $state<'update' | 'news' | null>(null);
	newsProduct = $state<UpdateProduct>('studio');
	/** `/changelog full`: tutta la storia di omp. */
	ompFull = $state(false);
	/** Cosa tiene occupata questa macchina, con un riavvio pronto. */
	waiting = $state<WaitReason[]>([]);
	/** L'ultimo controllo chiesto a mano non ha trovato altro oltre a cio' che era gia' in attesa. */
	nothingNewer = $state(false);
	#started = false;
	/** La pagina Aggiornamenti delle Impostazioni mostra la stessa vista della finestra. */
	#embedded = false;
	/** Versioni di partenza dell'aggiornamento in corso: a installazione finita non si leggono piu'. */
	#ompChange = $state<VersionChange | null>(null);

	get #packageReady(): boolean {
		return studioUpdaterStore.operationId !== null && studioUpdaterStore.downloadProgress?.status === 'finished';
	}

	get restartPending(): boolean {
		return this.#packageReady || ompUpdater.restartNeeded;
	}

	get studioChange(): VersionChange | null {
		const info = studioUpdaterStore.updateInfo;
		return studioUpdaterStore.hasUpdate && info ? { from: info.current_version, to: info.latest_version } : null;
	}

	get ompChange(): VersionChange | null {
		if (this.#ompChange) return this.#ompChange;
		return ompUpdater.hasUpdate && ompVersionStore.current && ompUpdater.latest
			? { from: ompVersionStore.current, to: ompUpdater.latest }
			: null;
	}

	/** Versioni da raggiungere sulle altre macchine. */
	get studioTarget(): string | null {
		return this.studioChange?.to ?? studioUpdaterStore.currentVersion;
	}
	get ompTarget(): string | null {
		return this.ompChange?.to ?? ompVersionStore.current;
	}

	/** Cosa e' indietro e non sta gia' cambiando: chi aggiorna Studio ricontrolla omp dopo. */
	peerNeeds(machineId: MachineId): Record<UpdateProduct, boolean> {
		const machine = linkStore.machineFor(machineId);
		const studioStatus = peerUpdate.statusFor(machineId);
		const ompStatus = ompPeerUpdate.statusFor(machineId);
		if (peerUpdate.checkingFor(machineId)
			|| (studioStatus && !phaseIsTerminal(studioStatus.phase))
			|| (ompStatus && !isTerminalPhase(ompStatus.phase))) return { studio: false, omp: false };
		const omp = ompPeerUpdate.peerVersions[machineId];
		return {
			studio: Boolean(machine && needsManualUpdate(machine, this.studioTarget)),
			omp: Boolean(machine?.online && omp && compareOmpVersions(omp, this.ompTarget) < 0)
		};
	}

	get peersBehind(): boolean {
		return linkStore.status.peers.some((peer) => {
			const needs = this.peerNeeds(peer.id);
			return needs.studio || needs.omp;
		});
	}

	get error(): string | null {
		return studioUpdaterStore.errorMessage ?? ompUpdater.error;
	}

	get checking(): boolean {
		return studioUpdaterStore.isChecking || ompUpdater.checking;
	}

	get phase(): UpdatePhase {
		if (studioUpdaterStore.isInstalling) return 'restarting';
		if (studioUpdaterStore.isDownloading || ompUpdater.installing) return 'running';
		if (this.restartPending) return this.waiting.length > 0 ? 'busy' : 'ready';
		if (studioUpdaterStore.actionError ?? ompUpdater.actionError) return 'error';
		// Ricontrollare, anche senza riuscirci, non nasconde un aggiornamento gia' trovato (AGG-012).
		if (this.studioChange) return 'available';
		// Prima si sa se c'e' una versione nuova per questa macchina, poi si
		// propone alle altre: il controllo decide la versione da mandare (AGG-015).
		if (this.checking) return 'checking';
		if (this.ompChange || this.peersBehind) return 'available';
		return this.error ? 'error' : 'current';
	}

	/** Novita' non lette, contate insieme per l'avviso in barra. */
	get unread(): number {
		return updateNews.studioUnread.length + (ompChangelogStore.hasUnseenUpdate ? ompChangelogStore.changeCount : 0);
	}

	start(): void {
		if (this.#started) return;
		this.#started = true;
		peerUpdate.start();
		ompPeerUpdate.start();
		void updateNews.loadUnread().catch((error) => console.warn('Lettura novita non riuscita:', error));
		window.addEventListener('studio-open-updates', () => this.show());
		$effect.root(() => {
			$effect(() => {
				if (!this.restartPending) return;
				const timer = setInterval(() => void this.#checkWaiting(), WAIT_INTERVAL_MS);
				untrack(() => void this.#checkWaiting());
				return () => clearInterval(timer);
			});
		});
	}

	async #checkWaiting(): Promise<void> {
		const reasons = await currentWaitReasons();
		const wasBusy = this.waiting.length > 0;
		this.waiting = reasons;
		// L'operazione resta viva mentre si aspetta: il backend chiude quelle mute.
		if (this.#packageReady && studioUpdaterStore.operationId) {
			reportUpdatePhase(studioUpdaterStore.operationId, 'waiting', reasons);
		}
		// Il riavvio resta una scelta (AGG-006): a lavoro finito si chiede soltanto.
		// Se l'ha chiesto un'altra macchina parte da solo, quindi non si chiede.
		if (wasBusy && reasons.length === 0 && this.view !== 'update' && studioUpdaterStore.remoteNotice === null) {
			void notificationManager.notifyUpdateReady();
		}
	}

	show(): void {
		this.view = 'update';
		this.#prepare();
	}

	/** La pagina delle Impostazioni si apre o si chiude. */
	embed(open: boolean): void {
		this.#embedded = open;
		if (open) this.#prepare();
	}

	#prepare(): void {
		this.nothingNewer = false;
		this.#loadNextNews();
		if (!this.studioChange && (this.phase === 'current' || this.phase === 'available')) void this.check(false);
	}

	#loadNextNews(): void {
		void updateNews.loadStudioNext(this.studioChange ? (studioUpdaterStore.updateInfo?.source_ref ?? null) : null);
		const omp = this.ompChange;
		void updateNews.loadOmpNext(omp?.to ?? null, omp?.from ?? null);
	}

	showNews(product: UpdateProduct = updateNews.studioUnread.length === 0 && ompChangelogStore.hasUnseenUpdate ? 'omp' : 'studio', full = false): void {
		this.newsProduct = product;
		this.ompFull = full;
		this.view = 'news';
		if (!ompChangelogStore.fullMarkdown) void ompChangelogStore.checkStatus(true);
	}

	close(): void {
		this.view = null;
	}

	/**
	 * Vale anche con un aggiornamento gia' in attesa (AGG-012). Se nel frattempo
	 * e' uscita una versione piu' nuova di quella scaricata qui, il pacchetto
	 * vecchio si scarta e si propone la nuova. `manual` e' falso per il controllo
	 * che parte aprendo la finestra: non annuncia che non c'era altro.
	 */
	async check(manual = true): Promise<void> {
		if (this.checking) return;
		this.nothingNewer = false;
		const studioBefore = this.studioChange?.to ?? null;
		const ompBefore = ompUpdater.latest;
		await Promise.all([studioUpdaterStore.checkUpdate(), ompUpdater.check(false)]);
		const prepared = studioUpdaterStore.requestedVersion;
		const latest = this.studioChange?.to ?? null;
		// Un pacchetto chiesto da un'altra macchina resta suo.
		if (this.#packageReady && studioUpdaterStore.remoteNotice === null && prepared && compareStudioVersions(latest, prepared) > 0) {
			await studioUpdaterStore.cancelDownload();
			this.waiting = [];
		}
		this.nothingNewer = manual && this.error === null && latest === studioBefore && ompUpdater.latest === ompBefore;
		if (this.view === 'update' || this.#embedded) this.#loadNextNews();
	}

	/** Studio e omp qui e sulle macchine collegate, un solo riavvio per macchina. */
	updateAll(): void {
		if (this.studioChange) this.updateHere('studio');
		if (this.ompChange) this.updateHere('omp');
		for (const peer of linkStore.status.peers) {
			const needs = this.peerNeeds(peer.id);
			if (needs.studio) void peerUpdate.update(peer.id, this.studioTarget!, needs.omp);
			else if (needs.omp) this.updatePeer(peer.id, 'omp');
		}
	}

	updateHere(product: UpdateProduct): void {
		if (product === 'studio') {
			if (!studioUpdaterStore.isDownloading && !this.#packageReady) void studioUpdaterStore.startDownload();
			return;
		}
		this.#ompChange = this.ompChange;
		void ompUpdater.install().then(() => {
			if (ompUpdater.error) this.#ompChange = null;
		});
	}

	updatePeer(machineId: MachineId, product: UpdateProduct): void {
		if (product === 'studio') void peerUpdate.update(machineId, this.studioTarget!);
		else void ompPeerUpdate.update(machineId, this.ompTarget!);
	}

	async restart(): Promise<void> {
		if (this.#packageReady) {
			await studioUpdaterStore.installAndRestart();
			return;
		}
		try {
			await restartStudio();
		} catch (reason) {
			ompUpdater.error = routeErrorText(reason);
		}
	}
}

export const updateCenter = new UpdateCenter();
