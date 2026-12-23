import { untrack } from 'svelte';
import { invoke, isTauri, listen, LOCAL_MACHINE, routeErrorText, type MachineId } from './ipc.ts';
import { linkStore } from './link.svelte.ts';
import { currentWaitReasons } from './peerUpdate.svelte.ts';
import { compareOmpVersions, updateFailureObsolete, type WaitReason } from './peerUpdateRules.ts';
import { ompPeersKey, PeerVersionCadence, PEER_VERSION_REFRESH_MS } from './peerVersionCadence.ts';
import { withProvisionalStatus, withoutProvisionalStatus } from './peerUpdateOperation.ts';
import { presenceStore } from '#lib/automations/presence.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { ompUpdater } from '#lib/stores/ompUpdater.svelte.ts';
import { ompVersionStore } from '#lib/stores/ompVersion.svelte.ts';
import { studioUpdaterStore } from '#lib/stores/studioUpdater.svelte.ts';

/**
 * omp allineato fra le macchine abbinate (R-MI-67…R-MI-70).
 *
 * La versione di omp delle altre macchine si legge con `get_omp_version`
 * instradato (nessun campo nuovo nel collegamento): al rientro di una
 * macchina, quando cambia la sua versione di Studio o l'omp di questa, e ogni
 * 10 minuti. Se una e' indietro lo dice la finestra degli aggiornamenti
 * (AGG-007): «Aggiorna» lancia `omp update` sulla macchina indietro, che poi si
 * riavvia del tutto appena e' libera.
 */

/**
 * Fasi del backend (`RemoteOmpUpdateStatus`). `cancelled` e' terminale come
 * `failed`: chi doveva aggiornare ha rinunciato, quindi la richiesta puo'
 * ripartire altrove (RV-U2).
 */
export type OmpUpdatePhase = 'starting' | 'updating' | 'waiting' | 'restarting' | 'failed' | 'cancelled';

/**
 * Fasi dopo le quali una nuova richiesta e' ammessa (stessa regola di
 * `remote_omp_phase_is_terminal` in `omp_ops.rs`).
 */
export function isTerminalPhase(phase: OmpUpdatePhase): boolean {
	return phase === 'failed' || phase === 'cancelled';
}

export interface OmpRemoteStatus {
	requestedBy: string;
	phase: OmpUpdatePhase;
	waitingFor: WaitReason[];
	error: string | null;
	/** Segnaposto locale della riga «avvio» scritta prima della chiamata (R-MI-88). */
	operationId?: string;
}

const FOLLOW_INTERVAL_MS = 3000;
/** Oltre questo tempo si smette di seguire: la macchina e' rimasta spenta. */
const FOLLOW_LIMIT_MS = 2 * 60 * 60_000;

function sleep(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

/**
 * Attesa a macchina occupata (R-MI-69): il battito `waiting` si manda a ogni
 * giro, non solo quando cambiano i motivi. Lo stato remoto scade dopo quindici
 * minuti senza riscontri: un'attesa lunga deve restare viva, altrimenti una
 * seconda richiesta trova la macchina «libera» mentre sta ancora lavorando.
 */
export interface OmpWaitPorts {
	reasons(): Promise<WaitReason[]>;
	report(reasons: WaitReason[]): void;
	sleep?(ms: number): Promise<void>;
	intervalMs?: number;
}

export async function waitWhileBusy(ports: OmpWaitPorts): Promise<void> {
	const pause = ports.sleep ?? sleep;
	const interval = ports.intervalMs ?? 5000;
	for (;;) {
		const reasons = await ports.reasons();
		if (reasons.length === 0) return;
		ports.report(reasons);
		await pause(interval);
	}
}

/** Un rifiuto di instradamento diventa una frase con il nome della macchina (C5). */
function errorText(reason: unknown): string {
	return routeErrorText(reason);
}

/**
 * Riavvio completo di Studio (R-MI-70): chiude ogni processo omp e riapre
 * l'app. L'uscita si autorizza come per l'aggiornamento di Studio, cosi'
 * lavori in corso e salvataggi passano dalla stessa conferma.
 */
export async function restartStudio(): Promise<boolean> {
	if (!await presenceStore.authorizeExit('omp_update')) return false;
	try {
		await invoke('studio_restart', {}, { machine: LOCAL_MACHINE });
		return true;
	} catch (reason) {
		await presenceStore.revokeExitAuthorization();
		throw reason;
	}
}

class OmpPeerUpdateStore {
	/** Versione di omp delle altre macchine in linea, per id. */
	peerVersions = $state<Record<MachineId, string>>({});
	/** Aggiornamenti chiesti da qui alle altre macchine. */
	statuses = $state<Record<MachineId, OmpRemoteStatus>>({});
	/** Aggiornamento di omp su questa macchina, se in corso. */
	private localPhase: OmpUpdatePhase | null = null;
	private polling = new Set<MachineId>();
	/** Una sola richiesta `get_omp_version` in volo per macchina (R-MI-67). */
	private inFlight = new Map<MachineId, Promise<string | null>>();
	/** Avvii gia' in volo: un secondo clic non chiama due volte l'altra macchina. */
	private launching = new Set<MachineId>();
	/** Cadenza condivisa con i test: rientro, cambio versione, dieci minuti. */
	private cadence = new PeerVersionCadence();
	private running: Promise<void> | null = null;
	private started = false;

	start(): void {
		if (this.started || !isTauri()) return;
		this.started = true;
		void listen('omp-update:remote-install', () => { void this.updateHereAndRestart(); });
		ompVersionStore.ensure();
		// R-MI-67: dieci minuti come ripiego, piu' il rientro e il cambio di
		// versione. Il giro era a ogni `link:status`, cioe' ogni ~5 s per
		// macchina: il 99% di `studio.log` (S3-link-front-02). La cadenza sta in
		// `peerVersionCadence.ts`, provata senza finestra.
		setInterval(() => this.readPeers(true), PEER_VERSION_REFRESH_MS);
		$effect.root(() => {
			// Chiave primitiva, non `status.peers`: leggere l'elenco faceva
			// dipendere l'effetto dal campo, che cambia a ogni battito. La
			// chiave cambia solo per un rientro o un cambio di versione.
			$effect(() => {
				void linkStore.onlinePeersKey;
				untrack(() => this.readPeers(false));
			});
		});
	}

	/**
	 * Rilegge omp sulle macchine in linea e compatibili (R-MI-67). `fallback`
	 * e' il giro da dieci minuti: senza, la chiave invariata non rilegge.
	 */
	private readPeers(fallback: boolean): void {
		const online = linkStore.status.peers.filter((peer) => peer.online && peer.compatible);
		const ids = new Set(online.map((peer) => peer.id));
		const kept = Object.fromEntries(Object.entries(this.peerVersions).filter(([id]) => ids.has(id)));
		if (Object.keys(kept).length !== Object.keys(this.peerVersions).length) this.peerVersions = kept;
		const due = this.cadence.due(online, ompPeersKey(online), Date.now(), fallback);
		for (const machineId of due) void this.readPeer(machineId);
	}

	private async readPeer(machineId: MachineId): Promise<string | null> {
		// Una richiesta in volo per macchina: il rientro e il giro da dieci
		// minuti possono incrociarsi, e due `get_omp_version` per lo stesso
		// peer non dicono niente di piu' (S3-link-front-02).
		const running = this.inFlight.get(machineId);
		if (running) return running;
		this.cadence.begin(machineId);
		const request = invoke<string>('get_omp_version', {}, { machine: machineId })
			.catch(() => null)
			.then((version) => {
				if (version && this.peerVersions[machineId] !== version) {
					this.peerVersions = { ...this.peerVersions, [machineId]: version };
				}
				this.dropObsoleteFailure(machineId, version);
				return version;
			})
			.finally(() => {
				this.inFlight.delete(machineId);
				this.cadence.end(machineId, Date.now());
			});
		this.inFlight.set(machineId, request);
		return request;
	}

	/**
	 * Un aggiornamento fallito smette di essere un errore quando la macchina
	 * risulta gia' allineata (si e' aggiornata da sola, o l'utente l'ha fatto
	 * altrove): la riga nella tessera direbbe il falso e non scadrebbe mai.
	 */
	private dropObsoleteFailure(machineId: MachineId, version: string | null): void {
		const status = this.statuses[machineId];
		if (!status || !isTerminalPhase(status.phase)) return;
		if (!updateFailureObsolete(ompVersionStore.current, version, compareOmpVersions)) return;
		const { [machineId]: _done, ...rest } = this.statuses;
		this.statuses = rest;
	}

	statusFor(machineId: MachineId): OmpRemoteStatus | null {
		return this.statuses[machineId] ?? null;
	}

	/** R-MI-69: `omp update` e riavvio sull'altra macchina, fino ad almeno `target`. */
	async update(machineId: MachineId, target: string): Promise<void> {
		// La riga «avvio» esiste prima della chiamata (R-MI-88): chi guarda la
		// tessera non resta zitto mentre l'altra macchina risponde. Un secondo
		// clic nel frattempo non avvia un altro aggiornamento.
		if (this.launching.has(machineId)) return;
		this.launching.add(machineId);
		const operationId = `omp-update-${Date.now()}-${Math.random().toString(16).slice(2)}`;
		this.statuses = withProvisionalStatus(this.statuses, machineId, {
			requestedBy: linkStore.status.machineId, phase: 'starting', waitingFor: [], error: null, operationId
		});
		try {
			await invoke('omp_update_remote_start', {}, { machine: machineId });
			this.follow(machineId, target);
		} catch (reason) {
			// Rollback con l'errore: sparisce solo la riga provvisoria, un
			// riscontro vero arrivato nel frattempo resta.
			this.statuses = withoutProvisionalStatus(this.statuses, machineId, operationId) ?? this.statuses;
			if (!this.statuses[machineId]) {
				this.statuses = { ...this.statuses, [machineId]: {
					requestedBy: linkStore.status.machineId, phase: 'failed', waitingFor: [], error: errorText(reason)
				} };
			}
		} finally {
			this.launching.delete(machineId);
		}
	}

	/**
	 * Segue l'altra macchina finche' non torna in linea con omp almeno alla
	 * versione di qui. Dopo il riavvio lo stato remoto non c'e' piu' (processo
	 * nuovo): a quel punto decide la versione letta.
	 */
	private follow(machineId: MachineId, target: string): void {
		if (this.polling.has(machineId)) return;
		this.polling.add(machineId);
		const startedAt = Date.now();
		void (async () => {
			try {
				while (Date.now() - startedAt < FOLLOW_LIMIT_MS) {
					await sleep(FOLLOW_INTERVAL_MS);
					const machine = linkStore.machineFor(machineId);
					if (!machine) break;
					if (!machine.online) continue;
					const status = await invoke<OmpRemoteStatus | null>('omp_update_remote_status', {}, { machine: machineId }).catch(() => undefined);
					if (status === undefined) continue;
					if (status) {
						this.statuses = { ...this.statuses, [machineId]: status };
						if (isTerminalPhase(status.phase)) break;
						continue;
					}
					const version = await this.readPeer(machineId);
					if (!version) continue;
					if (compareOmpVersions(version, target) >= 0) break;
					// Riavviata ma omp ancora indietro: l'aggiornamento non ha portato
					// alla versione di qui (canale diverso); lo dice la riga di stato.
					this.statuses = { ...this.statuses, [machineId]: {
						requestedBy: linkStore.status.machineId, phase: 'failed', waitingFor: [],
						error: m.omp_peer_update_still_behind({ version, own: target })
					} };
					break;
				}
			} finally {
				this.polling.delete(machineId);
				if (!this.statuses[machineId] || !isTerminalPhase(this.statuses[machineId].phase)) {
					const { [machineId]: _done, ...rest } = this.statuses;
					this.statuses = rest;
				}
			}
		})();
	}

	/**
	 * `omp update` qui e riavvio completo appena la macchina e' libera
	 * (R-MI-69, R-MI-70). Una sola esecuzione per volta: una seconda richiesta
	 * si aggancia a quella in corso.
	 */
	updateHereAndRestart(): Promise<void> {
		this.running ??= this.runHere().finally(() => { this.running = null; });
		return this.running;
	}

	private async runHere(): Promise<void> {
		const phase = (value: OmpUpdatePhase, waitingFor: WaitReason[] = [], error: string | null = null) => {
			this.localPhase = isTerminalPhase(value) ? null : value;
			void invoke('omp_update_remote_report', { phase: value, waitingFor, error }, { machine: LOCAL_MACHINE }).catch(() => {});
		};
		// Chi e' davanti a questa macchina deve sapere perche' Studio si riavviera'.
		studioUpdaterStore.setRemoteNotice(m.omp_peer_update_incoming());
		try {
			phase('updating');
			await invoke('run_omp_update', {}, { machine: LOCAL_MACHINE });
			await ompVersionStore.refresh();
			await waitWhileBusy({
				reasons: currentWaitReasons,
				report: (reasons) => phase('waiting', reasons)
			});
			phase('restarting');
			if (!await restartStudio()) {
				// Uscita rifiutata: l'avviso «si riavvia appena libera» non e' piu' vero.
				studioUpdaterStore.setRemoteNotice(null);
				phase('failed', [], m.omp_peer_update_restart_declined());
			} else {
				// Riavvio chiesto ma non avvenuto entro pochi secondi (uscita
				// bloccata da un altro percorso): l'avviso non e' piu' vero e
				// nessuno lo sostituirebbe.
				setTimeout(() => {
					studioUpdaterStore.setRemoteNotice(null);
					if (this.localPhase !== 'restarting') return;
					this.localPhase = null;
					// RV-U2: il riavvio non e' avvenuto, e senza dirlo al
					// backend la fase resta `restarting` finche' non scade (15
					// minuti) e ogni altra macchina riceve «aggiornamento gia'
					// in corso». Riportare `cancelled` la chiude subito.
					void invoke('omp_update_remote_report', {
						phase: 'cancelled', waitingFor: [], error: null
					}, { machine: LOCAL_MACHINE }).catch(() => {});
				}, 10_000);
			}
		} catch (reason) {
			const error = errorText(reason);
			studioUpdaterStore.setRemoteNotice(null);
			ompUpdater.error = error;
			phase('failed', [], error);
		}
	}
}

export const ompPeerUpdate = new OmpPeerUpdateStore();
