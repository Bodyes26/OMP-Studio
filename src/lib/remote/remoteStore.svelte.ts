import { remoteBridge, type HandoffCode, type HostPhone, type RemoteStatus } from '#lib/remote/bridge.ts';
import { normalizePairingCode, type RemoteCaptureResult } from '$remote-protocol';
import { invoke, type UnlistenFn } from '#lib/backend/ipc.ts';
import { m } from '#lib/paraglide/messages.js';

/** Codice di un nuovo telefono (R-REM-25): indirizzo e scadenza per il conto alla rovescia. */
export interface PhoneCode {
	code: string;
	url: string;
	expiresAt: number;
}

const DEFAULT_REMOTE_STATUS: RemoteStatus = {
	enabled: false,
	relayUrl: null,
	machineName: '',
	hostId: '',
	paired: false,
	connection: 'disabled',
	lastError: null,
	retryAt: null,
	clients: [],
	relayVersion: null,
	relayProtocol: null,
	updateNeeded: null,
	relayFeatures: []
};

/**
 * Stato reattivo del controllo remoto per la WebView di Studio (Gate R44).
 * Si collega a Rust tramite `remoteBridge`, incapsula comandi di abbinamento
 * ed e' tollerante all'assenza del comando backend durante la transizione.
 */
export class RemoteStore {
	status = $state<RemoteStatus>(DEFAULT_REMOTE_STATUS);
	loading = $state(false);
	actionError = $state<string | null>(null);

	hasRelayFeature(name: string): boolean {
		return this.status.relayFeatures?.includes(name) ?? false;
	}

	private unlisten: UnlistenFn | null = null;
	private initGeneration = 0;
	private initialized = false;
	private bridge: typeof remoteBridge;

	constructor(bridge: typeof remoteBridge = remoteBridge) {
		this.bridge = bridge;
	}
	async init(): Promise<void> {
		if (this.initialized) return;
		this.initialized = true;
		const generation = ++this.initGeneration;

		// Prima l'ascolto: la connessione puo' cambiare mentre lo snapshot e' in viaggio.
		let receivedStatus = false;
		try {
			const unlisten = await this.bridge.onStatus((status) => {
				if (generation !== this.initGeneration) return;
				if (status) {
					receivedStatus = true;
					this.status = status;
				}
			});

			// Se nel frattempo e' avvenuto destroy() o una nuova generazione, disiscrivi subito
			if (generation !== this.initGeneration) {
				unlisten();
				return;
			}

			// Disiscrive eventuale handle precedente per evitare di sovrascriverlo perdendo il riferimento
			if (this.unlisten) {
				this.unlisten();
			}
			this.unlisten = unlisten;
		} catch (err) {
			if (generation !== this.initGeneration) return;
			console.warn('[remote] ascoltatore remote://status non registrato:', err);
		}

		if (receivedStatus) return;
		try {
			const initial = await this.bridge.status();
			if (initial && generation === this.initGeneration && !receivedStatus) this.status = initial;
		} catch (err) {
			if (generation !== this.initGeneration) return;
			console.warn('[remote] remote_get_status non disponibile:', err);
		}
	}

	async setEnabled(enabled: boolean): Promise<boolean> {
		this.loading = true;
		this.actionError = null;
		try {
			const updated = await this.bridge.setEnabled(enabled);
			if (updated) this.status = updated;
			return true;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			console.error('[remote] setEnabled fallito:', err);
			this.actionError = msg;
			return false;
		} finally {
			this.loading = false;
		}
	}

	async setMachineName(machineName: string): Promise<boolean> {
		this.loading = true;
		this.actionError = null;
		try {
			const updated = await this.bridge.setMachineName(machineName);
			if (updated) this.status = updated;
			return true;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			console.error('[remote] setMachineName fallito:', err);
			this.actionError = msg;
			return false;
		} finally {
			this.loading = false;
		}
	}

	async pair(relayUrl: string, code: string, machineName: string): Promise<boolean> {
		this.loading = true;
		this.actionError = null;
		const cleanCode = normalizePairingCode(code);
		if (!cleanCode) {
			this.actionError = m.l10n_lab_remote_pairing_code_invalid();
			this.loading = false;
			return false;
		}
		try {
			const updated = await this.bridge.pair(relayUrl.trim(), cleanCode, machineName.trim());
			if (updated) this.status = updated;
			return true;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			console.error('[remote] pair fallito:', err);
			this.actionError = msg;
			return false;
		} finally {
			this.loading = false;
		}
	}

	async unpair(): Promise<boolean> {
		this.loading = true;
		this.actionError = null;
		try {
			const updated = await this.bridge.unpair();
			if (updated) this.status = updated;
			return true;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			console.error('[remote] unpair fallito:', err);
			this.actionError = msg;
			return false;
		} finally {
			this.loading = false;
		}
	}

	/**
	 * Codice per un nuovo telefono generato da qui (R-REM-25): il relay lo
	 * accetta solo con la credenziale di un host abbinato.
	 */
	async createPhoneCode(): Promise<PhoneCode | null> {
		this.actionError = null;
		try {
			return await invoke<PhoneCode>('remote_create_phone_code');
		} catch (err) {
			this.actionError = err instanceof Error ? err.message : String(err);
			return null;
		}
	}

	/** R-REM-37: QR monouso per il punto della chat (non è un codice di abbinamento). */
	async createHandoff(projectId: string, laneId: string, messageId: string): Promise<HandoffCode | null> {
		this.actionError = null;
		try {
			return await this.bridge.createHandoff(projectId, laneId, messageId);
		} catch (err) {
			this.actionError = err instanceof Error ? err.message : String(err);
			return null;
		}
	}

	/** R-REM-39: cattura la sola finestra di Studio per il telefono indicato. */
	async captureStudioWindow(deviceId: string): Promise<RemoteCaptureResult> {
		return this.bridge.captureStudioWindow(deviceId);
	}

	/** R-REM-39: telefoni abbinati a questo host con il permesso di cattura locale. */
	async listPhones(): Promise<HostPhone[] | null> {
		this.actionError = null;
		try {
			return await this.bridge.listPhones();
		} catch (err) {
			this.actionError = err instanceof Error ? err.message : String(err);
			return null;
		}
	}

	/** R-REM-39: abilita o revoca la cattura della finestra per un singolo telefono. */
	async setCapturePermission(deviceId: string, allowed: boolean): Promise<boolean> {
		this.actionError = null;
		try {
			await this.bridge.setCapturePermission(deviceId, allowed);
			return true;
		} catch (err) {
			this.actionError = err instanceof Error ? err.message : String(err);
			return false;
		}
	}

	/** Disconnette un telefono abbinato a questo computer (R-MI-52). */
	async revokeDevice(id: string): Promise<boolean> {
		this.actionError = null;
		try {
			await invoke('remote_revoke_device', { id });
			// Il relay toglie il dispositivo dall'elenco: si rilegge lo stato
			// invece di indovinare quale riga sparisce.
			const updated = await this.bridge.status();
			if (updated) this.status = updated;
			return true;
		} catch (err) {
			this.actionError = err instanceof Error ? err.message : String(err);
			return false;
		}
	}

	async openMachinesWindow(): Promise<boolean> {
		this.actionError = null;
		try {
			await this.bridge.openMachinesWindow();
			return true;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			this.actionError = message;
			return false;
		}
	}

	destroy(): void {
		// Invalida qualsiasi init() in volo per impedire l'installazione di ascoltatori orfani
		this.initGeneration++;
		if (this.unlisten) {
			this.unlisten();
			this.unlisten = null;
		}
		this.initialized = false;
	}
}

export const remoteStore = new RemoteStore();
