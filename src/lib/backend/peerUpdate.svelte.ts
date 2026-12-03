import { invoke, isTauri, listen, LOCAL_MACHINE, routeErrorText, type MachineId } from './ipc.ts';
import { linkStore, type LinkedMachine } from './link.svelte.ts';
import { remoteJobs } from './remoteJobs.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { getDirtyEditorPaths } from '#lib/editor/editorActivity.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import {
	studioUpdaterStore,
	type InstallOutcome,
	type StudioReleaseAsset,
	type StudioUpdateInfo
} from '#lib/stores/studioUpdater.svelte.ts';
import {
	autoUpdateKey,
	channelOf,
	compareStudioVersions,
	shouldRequestAutoUpdate,
	updateFailureObsolete,
	waitReasons,
	type WaitReason
} from './peerUpdateRules.ts';
import {
	MachineOperationBook,
	SingleOperationGate,
	newUpdateOperationId,
	phaseIsTerminal,
	progressBelongsTo,
	statusBelongsTo,
	updateErrorText,
	withProvisionalStatus,
	withoutProvisionalStatus
} from './peerUpdateOperation.ts';

export {
	channelOf,
	compareStudioVersions,
	machineUpdateState,
	needsUpdate,
	peerBehind,
	parseStudioVersion,
	shouldRequestAutoUpdate,
	waitReasons,
	type MachineUpdateState,
	type WaitReason
} from './peerUpdateRules.ts';

/**
 * Aggiornare Studio su un'altra macchina (R-MI-38, R-MI-64).
 *
 * Chi chiede controlla gli aggiornamenti *sull'altra macchina* (il controllo
 * gira li': canale, asset e checksum sono i suoi), conferma la versione e la
 * avvia con `studio_update_remote_start`. L'altra macchina scarica subito,
 * aspetta di essere libera e installa; lo stato si legge con
 * `studio_update_remote_status` per mostrarlo sulla tessera.
 *
 * Da R-MI-64 una macchina con una versione piu' vecchia viene aggiornata da
 * sola, una volta per (macchina, versione di questa): un rifiuto o un errore
 * non si ripetono finche' l'app resta aperta.
 */

export interface RemoteUpdateStatus {
	/**
	 * Operazione a cui appartengono richiesta, pacchetto, eventi e
	 * installazione. Mancava nelle versioni precedenti: una macchina piu'
	 * vecchia resta aggiornabile e il suo stato vale come prima.
	 */
	operationId?: string;
	version: string;
	requestedBy: string;
	/**
	 * `manual`: l'installazione e' stata avviata ma Studio resta aperto
	 * (pacchetto .deb, uscita negata). `cancelled`: chi doveva installare ha
	 * rinunciato. Sono terminali come `failed` (S2-09): senza, chi ha chiesto
	 * l'aggiornamento restava su «in corso» per sempre.
	 */
	phase: 'starting' | 'downloading' | 'waiting' | 'installing' | 'failed' | 'manual' | 'cancelled';
	waitingFor: WaitReason[];
	error: string | null;
}

export interface UpdateProposal {
	machine: LinkedMachine;
	/** Versione di chi chiede: quella a cui si vorrebbe portare l'altra. */
	own: string;
	info: StudioUpdateInfo;
}

export async function currentWaitReasons(): Promise<WaitReason[]> {
	const local = sessionRegistry.getAllSessions().filter((session) => !session.machineId || session.machineId === LOCAL_MACHINE);
	const jobs = await invoke<{ totalJobs: number }>('desktop_presence_get_active_jobs', {}, { machine: LOCAL_MACHINE })
		.catch(() => ({ totalJobs: 0 }));
	return waitReasons({
		workingAgents: local.filter((session) => session.agentState === 'working' || session.isStreaming).length,
		pendingQuestions: local.filter((session) => session.pendingUi).length,
		activeJobs: jobs.totalJobs,
		incomingJobs: remoteJobs.incomingActive.length,
		unsavedProjects: getDirtyEditorPaths().length
	});
}

const sleep = (ms: number) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
};
/** Silenzio massimo: senza riscontri la riga non resta «in corso» per sempre. */
const FOLLOW_LIMIT_MS = 30 * 60_000;

export interface RemoteFollowStatus {
	phase: RemoteUpdateStatus['phase'];
	operationId?: string;
}

export interface RemoteFollowPorts<S extends RemoteFollowStatus> {
	/** L'operazione seguita e' ancora quella corrente. */
	isCurrent(): boolean;
	/** Macchina e versione da raggiungere; `null` se non e' piu' abbinata. */
	machine(): { online: boolean; version: string | null } | null;
	/** `undefined` se la lettura e' fallita, `null` se non c'e' stato remoto. */
	status(): Promise<S | null | undefined>;
	/** Un riscontro di un'altra operazione non riguarda questa (S11-U1). */
	accepts?(status: S): boolean;
	onStatus(status: S): void;
	sleep(ms: number): Promise<void>;
	now(): number;
	version: string;
	limitMs?: number;
	intervalMs?: number;
}

export type RemoteFollowStop = 'done' | 'terminal' | 'silent' | 'cancelled';

/**
 * Segue un aggiornamento remoto finche' l'altra macchina non si riavvia con la
 * nuova versione. L'attesa remota (`waiting`, `downloading`) puo' durare quanto
 * serve: scade solo il silenzio (nessun riscontro per `limitMs`) o una macchina
 * spenta, non il tempo totale passato a scaricare o aspettare.
 */
export async function followRemoteUpdate<S extends RemoteFollowStatus>(
	ports: RemoteFollowPorts<S>
): Promise<RemoteFollowStop> {
	const limit = ports.limitMs ?? FOLLOW_LIMIT_MS;
	const interval = ports.intervalMs ?? 3000;
	let lastContact = ports.now();
	while (ports.isCurrent()) {
		const machine = ports.machine();
		if (!machine) return 'done';
		if (machine.online && machine.version === ports.version) return 'done';
		if (machine.online) {
			const status = await ports.status();
			// Solo un riscontro vero tiene vivo il follow: `null` e una lettura
			// fallita sono silenzio, e dopo il limite la riga si chiude.
			if (status) {
				lastContact = ports.now();
				if (ports.accepts && !ports.accepts(status)) return 'done';
				ports.onStatus(status);
				if (phaseIsTerminal(status.phase) || !['starting', 'downloading', 'waiting', 'installing'].includes(status.phase)) {
					return 'terminal';
				}
			}
		}
		if (ports.now() - lastContact >= limit) return 'silent';
		await ports.sleep(interval);
	}
	return 'cancelled';
}
/** Un solo download remoto alla volta su questa macchina (S11-U1). */
const remoteInstallGate = new SingleOperationGate();

class PeerUpdateStore {
	/** Stato dell'aggiornamento in corso su ogni altra macchina. */
	statuses = $state<Record<MachineId, RemoteUpdateStatus>>({});
	/** Proposta da confermare (versione diversa da quella di chi chiede compresa). */
	proposal = $state<UpdateProposal | null>(null);
	error = $state<string | null>(null);
	/** «Aggiorna entrambe» a fine Nightly distribuita (R-MI-37). */
	bothProposal = $state<{ version: string; machineIds: MachineId[] } | null>(null);
	/** Operazioni seguite, una per macchina (S11-U1). */
	private operations = new MachineOperationBook();
	/** Gia' chieste da sole, per (macchina, versione di questa) (R-MI-64). */
	private asked = new Set<string>();
	/**
	 * Macchine su cui si sta controllando la versione (R-MI-88): il pulsante
	 * «Aggiorna Studio su M» lo dice, invece di restare uguale per i secondi
	 * del controllo.
	 */
	private checking = $state<Record<MachineId, true>>({});
	/** Avvii gia' in volo: un secondo clic non chiama due volte l'altra macchina. */
	private launching = new Set<MachineId>();
	private started = false;

	/** Ascolta le richieste che arrivano da fuori e quelle dello script Nightly. */
	start(): void {
		if (this.started || !isTauri()) return;
		this.started = true;
		void listen<{ operationId: string; version: string; asset: StudioReleaseAsset; requestedBy: string }>('studio-update:remote-install', (event) => {
			const { operationId, asset } = event.payload;
			// Un evento senza identita' non apre un download: non si saprebbe a
			// quale richiesta appartiene ne' a chi riportarne l'esito (S11-U1).
			if (!operationId) return;
			void installWhenIdle(asset, {
				operationId,
				origin: 'remote',
				notice: true,
				onPhase: report
			});
		});
		void listen<{ version: string; machines: MachineId[] }>('link:update-both', (event) => {
			this.bothProposal = { version: event.payload.version, machineIds: event.payload.machines };
		});
		this.followOwnVersion();
	}

	/**
	 * Chiede da sola l'aggiornamento delle macchine piu' vecchie (R-MI-64).
	 * Dipende dalla versione di questa macchina e dallo stato dei peer, non dai
	 * singoli eventi: anche una macchina che torna in linea dopo un riavvio
	 * riceve la richiesta senza che nessuno apra il modale.
	 */
	private followOwnVersion(): void {
		$effect.root(() => {
			$effect(() => {
				const own = studioUpdaterStore.currentVersion;
				// Chiave primitiva (S3-link-front-01): `status.peers` cambia a ogni
				// battito del collegamento, la chiave solo quando una macchina entra,
				// esce o cambia versione.
				void linkStore.peerVersionsKey;
				if (!own) return;
				this.dropObsoleteFailures();
				for (const peer of linkStore.status.peers) {
					if (!shouldRequestAutoUpdate({
						peer: { id: peer.id, online: peer.online, version: peer.version },
						own,
						asked: this.asked,
						// Una build di sviluppo non comanda aggiornamenti.
						dev: import.meta.env?.DEV === true
					})) continue;
					this.asked.add(autoUpdateKey(peer.id, own));
					void this.autoUpdate(peer.id, own);
				}
			});
		});
	}

	/**
	 * Porta l'altra macchina alla versione di questa senza chiedere conferma:
	 * la riga nel modale di aggiornamento dice a che punto e'. Un errore non si
	 * ripete in questa esecuzione (R-MI-64): la prossima apertura di Studio ci
	 * riprova.
	 */
	private async autoUpdate(machineId: MachineId, own: string): Promise<void> {
		try {
			const info = await invoke<StudioUpdateInfo>('check_studio_update',
				{ channel: channelOf(own), preferredVersion: own }, { machine: machineId });
			if (info.has_update && info.asset && info.latest_version === own) await this.startOn(machineId, info);
		} catch {
			// Macchina che si e' spenta fra il controllo e l'avvio: resta com'e'.
		}
	}

	/**
	 * Un errore resta nell'elenco finche' qualcuno non lo sostituisce: se nel
	 * frattempo l'altra macchina e' arrivata alla versione chiesta (aggiornata
	 * da sola o dall'altro lato), la riga direbbe il falso e non si chiuderebbe
	 * mai. Si toglie quando la versione letta ha raggiunto quella dell'errore.
	 */
	private dropObsoleteFailures(): void {
		let next: Record<MachineId, RemoteUpdateStatus> | null = null;
		for (const [machineId, status] of Object.entries(this.statuses)) {
			if (status.phase !== 'failed' && status.phase !== 'manual' && status.phase !== 'cancelled') continue;
			const peer = linkStore.machineFor(machineId);
			if (!updateFailureObsolete(status.version, peer?.version, compareStudioVersions)) continue;
			next ??= { ...this.statuses };
			delete next[machineId];
		}
		if (next) this.statuses = next;
	}

	statusFor(machineId: MachineId): RemoteUpdateStatus | null {
		return this.statuses[machineId] ?? null;
	}

	/** Controllo della versione in volo su questa macchina (R-MI-88). */
	checkingFor(machineId: MachineId): boolean {
		return this.checking[machineId] === true;
	}

	private setChecking(machineId: MachineId, on: boolean): void {
		if (on) {
			if (!this.checking[machineId]) this.checking = { ...this.checking, [machineId]: true };
		} else if (this.checking[machineId]) {
			const { [machineId]: _done, ...rest } = this.checking;
			this.checking = rest;
		}
	}

	/** Controlla sull'altra macchina e apre la conferma con la versione. */
	async request(machineId: MachineId, targetVersion?: string): Promise<void> {
		// Un secondo clic durante il controllo non ne avvia un altro: il dialogo
		// arriverebbe due volte, alla fine del piu' veloce.
		if (this.checkingFor(machineId)) return;
		this.error = null;
		const machine = linkStore.machineFor(machineId);
		const own = studioUpdaterStore.currentVersion;
		if (!machine || !own) return;
		this.setChecking(machineId, true);
		try {
			const preferredVersion = targetVersion ?? own;
			const info = await invoke<StudioUpdateInfo>('check_studio_update', { channel: channelOf(preferredVersion), preferredVersion }, { machine: machineId });
			this.proposal = { machine, own, info };
		} catch (reason) {
			this.error = routeErrorText(reason);
		} finally {
			this.setChecking(machineId, false);
		}
	}

	async confirm(): Promise<void> {
		const proposal = this.proposal;
		this.proposal = null;
		if (!proposal?.info.asset) return;
		await this.startOn(proposal.machine.id, proposal.info);
	}

	private async startOn(machineId: MachineId, info: StudioUpdateInfo): Promise<void> {
		// Una richiesta alla volta per macchina: la seconda riceve uno stato
		// esplicito invece di sostituire la prima (S11-U1).
		if (this.operations.has(machineId)) {
			this.error = m.t11w5_update_error_already_here();
			await this.adoptRemoteStatus(machineId);
			return;
		}
		// Un secondo clic mentre l'avvio e' in volo non chiama di nuovo l'altra
		// macchina: la riga provvisoria c'e' gia' e la segue questo giro.
		if (this.launching.has(machineId)) return;
		this.launching.add(machineId);
		// Riga «avvio» prima della chiamata (R-MI-88): la tessera dice che
		// l'aggiornamento e' partito anche mentre l'altra macchina risponde.
		const operationId = newUpdateOperationId();
		this.statuses = withProvisionalStatus(this.statuses, machineId, {
			operationId,
			version: info.latest_version, requestedBy: linkStore.status.machineId,
			phase: 'starting', waitingFor: [], error: null
		});
		try {
			const started = await invoke<string | null>('studio_update_remote_start', { version: info.latest_version }, { machine: machineId });
			// Una macchina con una versione precedente non restituisce
			// l'identificativo: si tiene il segnaposto locale, perche' il suo
			// stato non ne dichiara uno e va seguito come prima.
			const remoteOperationId = started || operationId;
			if (this.operations.begin(machineId, remoteOperationId) === 'busy') {
				this.statuses = withoutProvisionalStatus(this.statuses, machineId, operationId) ?? this.statuses;
				await this.adoptRemoteStatus(machineId);
				return;
			}
			if (remoteOperationId !== operationId) {
				this.statuses = { ...this.statuses, [machineId]: { ...this.statuses[machineId], operationId: remoteOperationId } };
			}
			this.follow(machineId, info.latest_version, remoteOperationId);
		} catch (reason) {
			// Rollback: si toglie solo la riga provvisoria; un riscontro vero
			// arrivato nel frattempo resta e vince (R-MI-88).
			this.statuses = withoutProvisionalStatus(this.statuses, machineId, operationId) ?? this.statuses;
			this.error = updateErrorText(reason) ?? routeErrorText(reason);
			// La macchina sta gia' aggiornando con un'altra richiesta: si mostra
			// quella, senza seguirla da qui (la segue chi l'ha chiesta).
			await this.adoptRemoteStatus(machineId);
		} finally {
			this.launching.delete(machineId);
		}
	}

	/** Mostra l'operazione che la macchina ha gia' in corso e la segue, se c'e'. */
	private async adoptRemoteStatus(machineId: MachineId): Promise<void> {
		const status = await invoke<RemoteUpdateStatus | null>('studio_update_remote_status', {}, { machine: machineId }).catch(() => null);
		if (!status) return;
		this.statuses = { ...this.statuses, [machineId]: status };
		// Dopo una ricarica o su una seconda richiesta la riga non deve restare
		// «in corso» per sempre: si riprende a leggere l'operazione che sta gia'
		// andando, senza avviarne un'altra (S11-U1).
		if (this.operations.current(machineId)) return;
		if (phaseIsTerminal(status.phase)) return;
		this.follow(machineId, status.version, status.operationId ?? newUpdateOperationId());
	}

	/**
	 * Entrambe alla versione appena pubblicata: l'altra macchina con il suo
	 * controllo, questa con il proprio; ognuna installa quando e' libera.
	 * I controlli partono insieme (R-MI-88): in fila l'attesa era la somma
	 * dei tempi dell'altra macchina e del server.
	 */
	async updateBoth(): Promise<void> {
		const proposal = this.bothProposal;
		this.bothProposal = null;
		if (!proposal) return;
		const channel = channelOf(proposal.version);
		const checkRemote = async (machineId: MachineId): Promise<void> => {
			if (this.checkingFor(machineId)) return;
			this.setChecking(machineId, true);
			try {
				const info = await invoke<StudioUpdateInfo>('check_studio_update', { channel, preferredVersion: proposal.version }, { machine: machineId }).catch(() => null);
				if (info?.has_update && info.asset && info.latest_version === proposal.version) await this.startOn(machineId, info);
			} finally {
				this.setChecking(machineId, false);
			}
		};
		const [local] = await Promise.all([
			invoke<StudioUpdateInfo>('check_studio_update', { channel, preferredVersion: proposal.version }, { machine: LOCAL_MACHINE }).catch(() => null),
			...proposal.machineIds.map(checkRemote)
		]);
		if (local?.has_update && local.asset && local.latest_version === proposal.version) {
			const operationId = newUpdateOperationId();
			studioUpdaterStore.operationId = operationId;
			void installWhenIdle(local.asset, { operationId, origin: 'local', notice: false, onPhase: report });
		}
	}

	/**
	 * Segue lo stato finche' l'altra macchina non si riavvia con la nuova
	 * versione, con un tetto: senza, una macchina che torna in linea senza
	 * essersi aggiornata lasciava la riga «in corso» per sempre (nessuno la
	 * sostituiva e il ciclo non usciva mai).
	 *
	 * Segue la sola operazione che ha avviato: un riscontro di un'altra
	 * richiesta non cambia lo stato ne' chiude questa (S11-U1).
	 */
	private follow(machineId: MachineId, version: string, operationId: string): void {
		if (this.operations.begin(machineId, operationId) === 'busy') return;
		void (async () => {
			try {
				await followRemoteUpdate({
					isCurrent: () => this.operations.isCurrent(machineId, operationId),
					machine: () => {
						const machine = linkStore.machineFor(machineId);
						return machine ? { online: machine.online, version: machine.version } : null;
					},
					status: () => invoke<RemoteUpdateStatus | null>('studio_update_remote_status', {}, { machine: machineId }).catch(() => undefined),
					accepts: (status) => statusBelongsTo(operationId, status),
					onStatus: (status) => {
						this.statuses = { ...this.statuses, [machineId]: status };
					},
					sleep,
					now: Date.now,
					version
				});
			} finally {
				this.operations.end(machineId, operationId);
				const current = this.statuses[machineId];
				if (!current) return;
				// Una macchina piu' vecchia non dichiara l'operazione: la riga
				// resta la sua e va chiusa come prima.
				if (!statusBelongsTo(operationId, current)) return;
				if (!phaseIsTerminal(current.phase)) {
					const { [machineId]: _done, ...rest } = this.statuses;
					this.statuses = rest;
				}
			}
		})();
	}
}

function report(operationId: string, phase: RemoteUpdateStatus['phase'], waitingFor: WaitReason[] = [], error: string | null = null): void {
	void invoke('studio_update_remote_report', { operationId, phase, waitingFor, error }, { machine: LOCAL_MACHINE }).catch(() => {});
}

interface InstallWhenIdleOptions {
	operationId: string;
	origin: 'local' | 'remote';
	/** Avviso locale «un'altra macchina aggiorna Studio qui». */
	notice: boolean;
	/** Riscontro verso la macchina che ha chiesto; assente per un download locale. */
	onPhase?: typeof report;
}

/** Evento di progresso del download, come arriva dal backend. */
interface UpdateProgressPayload {
	status: string;
	error?: string | null;
	operation_id?: string | null;
}

/**
 * Porte di `installWhenIdle`: il percorso reale usa il collegamento Tauri e il
 * negozio dell'updater, le prove sostituiscono le stesse porte. Serve a
 * verificare che un aggiornamento chiesto da fuori leghi la propria operazione
 * al negozio invece di restare invisibile (T11-U2).
 */
export interface InstallWhenIdlePorts {
	/** Il negozio: barra, «Annulla download» e pulsante «Scarica». */
	store: {
		operationId: string | null;
		errorMessage: string | null;
		installNotice: string | null;
		setRemoteNotice(text: string | null): void;
		installAndRestart(operationId: string | null): Promise<InstallOutcome>;
	};
	invoke(command: string, args: Record<string, unknown>, options?: { machine: MachineId }): Promise<unknown>;
	listen(event: string, handler: (event: { payload: UpdateProgressPayload }) => void): Promise<() => void>;
	waitReasons(): Promise<WaitReason[]>;
	sleep(ms: number): Promise<void>;
	errorText(error: unknown): string;
	incomingNotice(): string;
	claim(operationId: string): 'claimed' | 'busy' | 'same';
	release(operationId: string): void;
}

const liveInstallPorts: InstallWhenIdlePorts = {
	store: studioUpdaterStore,
	invoke: (command, args, options) => invoke(command as never, args as never, options as never),
	listen: (event, handler) => listen(event, handler),
	waitReasons: currentWaitReasons,
	sleep,
	errorText: routeErrorText,
	incomingNotice: () => m.peer_update_remote_incoming(),
	claim: (operationId) => remoteInstallGate.claim(operationId),
	release: (operationId) => remoteInstallGate.release(operationId)
};

/**
 * Scarica subito e installa appena la macchina e' libera (R-MI-38, R-MI-64).
 * Passa dal negozio dell'updater, cosi' la finestra di questa macchina mostra
 * l'avanzamento come per un aggiornamento chiesto da qui. Non chiede conferma:
 * la richiesta arriva da un'altra macchina che ha gia' deciso, e lo stato
 * (`studio_update_remote_report`) e' il riscontro che quella finestra mostra.
 *
 * Tutto appartiene a `operationId` (S11-U1): un secondo evento remoto non
 * apre un altro download, il progresso di un'altra richiesta non completa
 * questa, e l'installazione usa solo il pacchetto di questa operazione.
 */
export async function installWhenIdle(
	asset: StudioReleaseAsset,
	options: InstallWhenIdleOptions,
	ports: InstallWhenIdlePorts = liveInstallPorts
): Promise<void> {
	const { operationId, origin, notice, onPhase } = options;
	if (origin === 'remote') {
		const claim = ports.claim(operationId);
		if (claim === 'same') return;
		if (claim === 'busy') {
			onPhase?.(operationId, 'failed', [], m.t11w5_update_error_busy_here());
			return;
		}
		// La barra, «Annulla download» e il pulsante «Scarica» seguono questa
		// operazione anche se la richiesta e' arrivata da un'altra macchina
		// (T11-U2): senza, qui si vedeva solo il badge.
		ports.store.operationId = operationId;
	}
	onPhase?.(operationId, 'downloading');
	// Avviso locale: chi e' davanti a questa macchina deve sapere perche' Studio
	// si riavviera' da solo appena e' libero. Vive in uno spazio suo, che il
	// controllo in background e il download non cancellano (S3-link-front-13).
	if (notice) ports.store.setRemoteNotice(ports.incomingNotice());
	try {
		// In ascolto prima di avviare: l'esito non deve arrivare prima del listener.
		const { promise: downloaded, resolve: complete, reject: fail } = Promise.withResolvers<void>();
		void downloaded.catch(() => {});
		const off = await ports.listen('studio_update_progress', (event) => {
			const { status, error } = event.payload;
			// Un download di un'altra richiesta non completa questa (S11-U1).
			if (!progressBelongsTo(operationId, event.payload.operation_id)) return;
			if (status === 'finished') complete();
			else if (status === 'error' || status === 'cancelled') fail(new Error(error ?? status));
		});
		try {
			await ports.invoke('start_studio_update_download', {
				operationId,
				origin,
				downloadUrl: asset.download_url,
				filename: asset.name,
				expectedSha256: asset.sha256
			}, { machine: LOCAL_MACHINE });
			await downloaded;
		} finally { off(); }
		for (;;) {
			const reasons = await ports.waitReasons();
			if (reasons.length === 0) break;
			// Ogni giro e' un segno di vita, e vale anche per l'attesa locale
			// (T11-U1): l'operazione non scade mentre la macchina lavora.
			onPhase?.(operationId, 'waiting', reasons);
			await ports.sleep(5000);
		}
		onPhase?.(operationId, 'installing');
		const outcome = await ports.store.installAndRestart(operationId);
		// L'avviso «installa e riavvia appena libera» vale finche' l'installazione
		// non ha un esito: se Studio resta aperto (pacchetto .deb, uscita negata)
		// non e' piu' vero. Se il riavvio parte davvero l'avviso sparisce con l'app.
		if (notice) ports.store.setRemoteNotice(null);
		// La fase remota deve finire comunque (S2-09): senza un esito terminale
		// chi l'ha chiesta restava su «installazione in corso» per sempre, e le
		// richieste successive venivano rifiutate.
		if (outcome === 'failed') onPhase?.(operationId, 'failed', [], ports.store.errorMessage);
		else if (outcome === 'keeps-running') onPhase?.(operationId, 'manual', [], ports.store.installNotice);
		else if (outcome === 'declined') onPhase?.(operationId, 'cancelled', [], null);
	} catch (reason) {
		if (notice) ports.store.setRemoteNotice(null);
		onPhase?.(operationId, 'failed', [], ports.errorText(reason));
	} finally {
		if (origin === 'remote') ports.release(operationId);
	}
}


export const peerUpdate = new PeerUpdateStore();
