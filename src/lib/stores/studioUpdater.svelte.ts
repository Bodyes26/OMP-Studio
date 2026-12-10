import { invoke, listen, type UnlistenFn } from '#lib/backend/ipc.ts';
import type { Store } from '@tauri-apps/plugin-store';
import { loadSharedSettings } from './sharedSettings';
import { openExternalUrl } from '#lib/utils/openExternal.ts';
import { formatVersion, type FormatVersionOptions } from '#lib/utils/version.ts';
import { m as msg } from '#lib/paraglide/messages.js';
import { installOutcomeKeepsRunning, installOutcomeNotice } from './studioInstallOutcome';
import { newUpdateOperationId, progressBelongsTo, updateErrorText } from '#lib/backend/peerUpdateOperation.ts';
import { studioLog } from '#lib/diagnostics/studioLog.ts';
import { presenceStore } from '#lib/automations/presence.svelte.ts';

export { formatVersion, type FormatVersionOptions };

export interface StudioReleaseAsset {
	name: string;
	size: number;
	download_url: string;
	content_type?: string;
	sha256?: string | null;
}

export type StudioUpdateChannel = 'stable' | 'nightly';

/**
 * Esito di un'installazione avviata da qui. Serve a chi ha chiesto
 * l'aggiornamento da un'altra macchina: se l'app resta aperta (uscita
 * negata, pacchetto .deb) la fase remota non puo' restare «installing»
 * per sempre (S2-09, R-MI-38).
 */
export type InstallOutcome = 'restarting' | 'keeps-running' | 'declined' | 'failed';

export interface StudioUpdateInfo {
	current_version: string;
	latest_version: string;
	tag_name: string;
	release_name: string;
	release_notes: string;
	published_at?: string;
	html_url: string;
	has_update: boolean;
	asset?: StudioReleaseAsset | null;
	release_channel: StudioUpdateChannel;
	ahead_of_channel: boolean;
}

export interface StudioDownloadProgress {
	status: 'downloading' | 'finished' | 'error' | 'cancelled';
	downloaded_bytes: number;
	total_bytes: number;
	percentage: number;
	speed_bytes_per_sec: number;
	error?: string | null;
	/** Operazione che ha prodotto l'evento (S11-U1). */
	operation_id?: string | null;
}

export function formatBytes(bytes: number, decimals = 1): string {
	if (!bytes || bytes === 0) return '0 B';
	const k = 1024;
	const dm = decimals < 0 ? 0 : decimals;
	const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export function formatSpeed(bytesPerSec: number): string {
	if (!bytesPerSec || bytesPerSec <= 0) return '0 KB/s';
	return `${formatBytes(bytesPerSec, 1)}/s`;
}

function extractErrorMessage(error: unknown): string {
	if (typeof error === 'string') return error;
	if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
		return error.message;
	}
	return msg.ui_ts_studioupdater_errore_imprevisto_0405();
}

class StudioUpdaterStore {
	channel = $state<StudioUpdateChannel>('stable');
	currentVersion = $state<string | null>(null);
	isChecking = $state<boolean>(false);
	isDownloading = $state<boolean>(false);
	isInstalling = $state<boolean>(false);
	showModal = $state<boolean>(false);
	updateInfo = $state<StudioUpdateInfo | null>(null);
	hasUpdate = $state<boolean>(false);
	private normalBadge = $state<string | null>(null);
	private normalBadgeType = $state<'info' | 'success' | 'warn' | 'error'>('info');
	/**
	 * «Studio si riavviera' appena libero», chiesto da un'altra macchina. Vive
	 * in uno spazio suo e vince sul badge normale finche' la fase remota non
	 * e' conclusa: prima il controllo in background senza novita' lo azzerava
	 * e il download completato lo sostituiva per sei secondi, mentre l'attesa
	 * della macchina libera puo' durare ore (S3-link-front-13).
	 */
	remoteNotice = $state<string | null>(null);
	/** Il badge visibile: quello remoto, se c'e', altrimenti il badge normale. */
	get updateBadge(): string | null {
		return this.remoteNotice ?? this.normalBadge;
	}
	get badgeType(): 'info' | 'success' | 'warn' | 'error' {
		return this.remoteNotice !== null ? 'info' : this.normalBadgeType;
	}
	downloadProgress = $state<StudioDownloadProgress | null>(null);
	/**
	 * Operazione a cui appartengono il download in corso, il pacchetto
	 * verificato e l'installazione (S11-U1). Nasce con `startDownload` e
	 * sopravvive al download finito: senza, l'installazione non sa quale
	 * pacchetto sta installando.
	 */
	operationId = $state<string | null>(null);
	errorMessage = $state<string | null>(null);
	/** Esito informativo dell'installazione quando Studio resta aperto (pacchetti .deb). */
	installNotice = $state<string | null>(null);

	private unlistenProgress: UnlistenFn | null = null;
	private initialized = false;
	private badgeTimeout: number | null = null;
	private settingsStore: Store | null = null;

	async init() {
		if (this.initialized) return;
		this.initialized = true;

		try {
			this.settingsStore = await loadSharedSettings();
			const storedChannel = await this.settingsStore.get<unknown>('studioUpdateChannel');
			if (storedChannel === 'stable' || storedChannel === 'nightly') {
				this.channel = storedChannel;
			}
		} catch (e) {
			this.settingsStore = null;
			console.error('Impossibile caricare il canale aggiornamenti', e);
		}

		try {
			const ver = await invoke<string>('get_studio_version');
			this.currentVersion = ver;
		} catch (e) {
			console.error('Impossibile ottenere la versione di Studio', e);
		}

		try {
			this.unlistenProgress = await listen<StudioDownloadProgress>('studio_update_progress', (event) => {
				const data = event.payload;
				// Il progresso di un'altra richiesta (un'altra macchina, o una
				// finestra ricaricata) non cambia lo stato di questa (S11-U1).
				if (!progressBelongsTo(this.operationId, data.operation_id)) return;
				this.downloadProgress = data;

				if (data.status === 'downloading') {
					this.isDownloading = true;
				} else if (data.status === 'finished') {
					this.isDownloading = false;
					this.errorMessage = null;
					this.setBadge(msg.studio_update_badge_downloaded(), 'success', 6000);
				} else if (data.status === 'error') {
					this.isDownloading = false;
					this.operationId = null;
					this.errorMessage = data.error || msg.ui_ts_studioupdater_errore_sconosciuto_durante_il_download_dc0e();
					this.setBadge(msg.ui_ts_studioupdater_errore_download_ca1b(), 'error', 5000);
				} else if (data.status === 'cancelled') {
					this.isDownloading = false;
					this.operationId = null;
					this.downloadProgress = null;
					this.setBadge(null);
				}
			});
		} catch (e) {
			console.error('Impossibile registrare listener per download aggiornamenti', e);
		}

	}

	setBadge(text: string | null, type: 'info' | 'success' | 'warn' | 'error' = 'info', autoClearMs = 0) {
		clearTimeout(this.badgeTimeout ?? undefined);
		this.badgeTimeout = null;
		this.normalBadge = text;
		this.normalBadgeType = type;
		if (text && autoClearMs > 0) {
			this.badgeTimeout = window.setTimeout(() => {
				// L'avviso remoto non scade con il badge normale: lo toglie solo
				// la fine della fase remota (S3-link-front-13).
				if (!this.hasUpdate) {
					this.normalBadge = null;
				} else {
					this.normalBadge = formatVersion(this.updateInfo?.latest_version, { prefix: true, compact: true }) || null;
					this.normalBadgeType = 'warn';
				}
			}, autoClearMs);
		}
	}

	/**
	 * «Un'altra macchina aggiorna Studio qui»: spazio separato dal badge normale,
	 * che nessun controllo in background cancella (S3-link-front-13, R-MI-64).
	 */
	setRemoteNotice(text: string | null): void {
		this.remoteNotice = text;
	}


	get channelChangeDisabled(): boolean {
		return this.isChecking
			|| this.isDownloading
			|| this.isInstalling
			|| this.downloadProgress?.status === 'finished';
	}

	async setChannel(channel: StudioUpdateChannel) {
		if (channel === this.channel || this.channelChangeDisabled) return;

		this.channel = channel;
		this.updateInfo = null;
		this.hasUpdate = false;
		this.errorMessage = null;
		this.setBadge(null);

		try {
			await this.settingsStore?.set('studioUpdateChannel', channel);
			await this.settingsStore?.save();
		} catch (e) {
			console.error('Impossibile salvare il canale aggiornamenti', e);
		}

		await this.checkUpdate(true);
	}
	async checkUpdate(manual = true) {
		if (this.isChecking || this.isDownloading) return;
		this.isChecking = true;
		this.errorMessage = null;

		if (manual) {
			this.setBadge(msg.ui_ts_studioupdater_verifica_a26a(), 'info');
		}

		try {
			const info = await invoke<StudioUpdateInfo>('check_studio_update', { channel: this.channel });
			this.updateInfo = info;
			this.currentVersion = info.current_version;
			this.hasUpdate = info.has_update;

			if (info.has_update) {
				this.setBadge(formatVersion(info.latest_version, { prefix: true, compact: true }), 'warn');
				if (manual) {
					this.showModal = true;
				}
			} else {
				if (manual) {
					this.setBadge(msg.studio_update_badge_up_to_date(), 'success', 3500);
					this.showModal = true;
				} else {
					this.setBadge(null);
				}
			}
		} catch (e: unknown) {
			console.error(msg.ui_ts_studioupdater_verifica_aggiornamenti_studio_fallita_2dcd(), e);
			const errStr = extractErrorMessage(e);
			this.errorMessage = errStr;
			if (manual) {
				this.setBadge(msg.ui_ts_studioupdater_errore_5fe4(), 'error', 4000);
				this.showModal = true;
			}
		} finally {
			this.isChecking = false;
		}
	}

	async startDownload() {
		if (!this.updateInfo?.asset?.download_url) {
			this.errorMessage = msg.ui_ts_studioupdater_nessun_installer_scaricabile_trovato_negli_asset_di_eb53();
			return;
		}

		if (!this.updateInfo.asset.sha256) {
			this.errorMessage = msg.studio_update_sha_missing_error();
			this.setBadge(msg.studio_update_badge_unverified(), 'error', 4000);
			return;
		}

		const operationId = newUpdateOperationId();
		this.operationId = operationId;
		this.isDownloading = true;
		this.errorMessage = null;
		this.downloadProgress = {
			status: 'downloading',
			downloaded_bytes: 0,
			total_bytes: this.updateInfo.asset.size || 0,
			percentage: 0,
			speed_bytes_per_sec: 0,
			error: null,
			operation_id: operationId
		};

		try {
			await invoke('start_studio_update_download', {
				operationId,
				origin: 'local',
				downloadUrl: this.updateInfo.asset.download_url,
				filename: this.updateInfo.asset.name,
				expectedSha256: this.updateInfo.asset.sha256
			});
		} catch (e: unknown) {
			this.isDownloading = false;
			this.operationId = null;
			this.errorMessage = updateErrorText(e) ?? extractErrorMessage(e);
			this.downloadProgress = null;
			this.setBadge(msg.ui_ts_studioupdater_errore_5fe4(), 'error', 4000);
		}
	}

	async cancelDownload() {
		const operationId = this.operationId;
		if (!operationId) return;
		try {
			await invoke('cancel_studio_update_download', { operationId });
		} catch (e) {
			console.error(msg.ui_ts_studioupdater_errore_durante_cancellazione_download_7725(), e);
		}
		this.operationId = null;
		this.isDownloading = false;
		this.downloadProgress = null;
		this.setBadge(null);
	}
	async installAndRestart(operationId: string | null = this.operationId): Promise<InstallOutcome> {
		if (!operationId) {
			// Nessuna operazione: non si installa un pacchetto di un'altra
			// richiesta, ne' uno rimasto da una finestra precedente (S11-U1).
			this.errorMessage = msg.ui_ts_studioupdater_errore_imprevisto_0405();
			return 'failed';
		}
		this.isInstalling = true;
		this.errorMessage = null;
		this.installNotice = null;
		studioLog.info('update', `installazione dell'aggiornamento ${this.updateInfo?.tag_name ?? ''} e riavvio`);
		try {
			if (!await presenceStore.authorizeExit('studio_update')) {
				this.isInstalling = false;
				return 'declined';
			}
			const outcome = await invoke<unknown>('install_studio_update_and_restart', { operationId });
			if (installOutcomeKeepsRunning(outcome)) {
				await presenceStore.revokeExitAuthorization();
				// Studio resta aperto (es. .deb affidato al gestore pacchetti):
				// si mostra cosa resta da fare invece di attendere una chiusura.
				this.isInstalling = false;
				this.operationId = null;
				this.downloadProgress = null;
				this.installNotice = installOutcomeNotice(outcome) ?? msg.studio_update_install_pending_default();
				return 'keeps-running';
			}
			// Normalmente l'app si chiude subito dopo; se cosi' non e',
			// il pulsante torna utilizzabile invece di restare bloccato.
			window.setTimeout(() => {
				void presenceStore.revokeExitAuthorization();
				this.isInstalling = false;
			}, 10_000);
			return 'restarting';
		} catch (e: unknown) {
			await presenceStore.revokeExitAuthorization();
			this.isInstalling = false;
			const errStr = extractErrorMessage(e);
			studioLog.warn('update', `installazione non riuscita: ${errStr}`);
			this.errorMessage = errStr;
			// L'installazione non e' piu' legata a quel pacchetto: si torna a
			// poter scaricare, invece di riprovare a installare un pacchetto che
			// il backend ha potuto eliminare (S11-U1).
			this.operationId = null;
			this.downloadProgress = null;
			return 'failed';
		}
	}

	async openReleaseInBrowser() {
		if (this.updateInfo?.html_url) {
			await openExternalUrl(this.updateInfo.html_url);
		}
	}

	openModal() {
		this.showModal = true;
	}

	closeModal() {
		this.showModal = false;
	}

	destroy() {
		if (this.unlistenProgress) {
			this.unlistenProgress();
			this.unlistenProgress = null;
		}
		clearTimeout(this.badgeTimeout ?? undefined);
	}
}

export const studioUpdaterStore = new StudioUpdaterStore();
