import { invoke } from '#lib/backend/ipc.ts';
import { getLocale } from '#lib/paraglide/runtime.js';

export type DoctorCategory = 'omp' | 'shell_git' | 'pty' | 'sqlite' | 'providers' | 'permissions';
export type DoctorStatus = 'ok' | 'warn' | 'error';

export interface DoctorItem {
	id: string;
	category: DoctorCategory;
	name: string;
	status: DoctorStatus;
	value: string;
	recommendation?: string | null;
}

export interface SystemInfo {
	os: string;
	arch: string;
	osVersion: string;
	/** Versione del sistema come la conosce chi lo usa: assente fuori da macOS. */
	productVersion?: string | null;
	studioVersion: string;
	timestamp: string;
}

export interface DoctorReport {
	system: SystemInfo;
	items: DoctorItem[];
	overallStatus: DoctorStatus;
	elapsedMs: number;
	markdownReport: string;
}

/** Stato di un permesso di macOS, letto dal sistema. */
export type PermissionState = 'granted' | 'denied' | 'ask' | 'unknown';

export interface PermissionItem {
	id: string;
	state: PermissionState;
}

class DoctorStore {
	report = $state<DoctorReport | null>(null);
	/** Lingua in cui il backend ha scritto il referto. */
	reportLocale = '';
	loading = $state(false);
	error = $state<string | null>(null);
	copiedToast = $state(false);
	/** Timer del riscontro «copiato»: uno solo, riarmato a ogni copia. */
	private copiedTimer: ReturnType<typeof setTimeout> | null = null;
	/** Permessi di macOS; vuoto sulle altre piattaforme. */
	permissions = $state.raw<PermissionItem[]>([]);
	permissionsLoaded = $state(false);
	/**
	 * Permessi chiesti adesso: macOS li applica dopo il riavvio di Studio.
	 * Sta qui e non nel referto perche' il referto non sa cosa hai appena premuto.
	 */
	restartNeeded = $state<string[]>([]);

	get issuesCount(): number {
		return this.report?.items.filter((item) => item.status !== 'ok').length ?? 0;
	}

	get errorsCount(): number {
		return this.report?.items.filter((item) => item.status === 'error').length ?? 0;
	}

	get warningsCount(): number {
		return this.report?.items.filter((item) => item.status === 'warn').length ?? 0;
	}

	async runDoctor(projectPath?: string): Promise<DoctorReport | null> {
		const locale = getLocale();
		this.loading = true;
		this.error = null;
		try {
			const res = await invoke<DoctorReport>('run_studio_doctor', {
				projectPath: projectPath || null
			});
			this.reportLocale = locale;
			this.report = res;
			return res;
		} catch (err) {
			this.error = String(err);
			return null;
		} finally {
			this.loading = false;
		}
	}

	async loadPermissions(): Promise<void> {
		try {
			const items = await invoke<PermissionItem[]>('macos_permissions');
			this.permissions = items;
			this.permissionsLoaded = true;
		} catch (err) {
			console.warn('Permessi di macOS non leggibili:', err);
		}
	}

	/** Apre il pannello di Sistema del permesso e ricorda che va riavviato. */
	async openPermissionPane(id: string): Promise<void> {
		await invoke('open_permission_pane', { id });
		if (!this.restartNeeded.includes(id)) this.restartNeeded = [...this.restartNeeded, id];
	}

	/** Chi ha detto «Non mi serve»: resta com'è fino al prossimo avvio. */
	skipped = $state<string[]>([]);

	async copyReport(): Promise<boolean> {
		if (!this.report) return false;
		try {
			await navigator.clipboard.writeText(this.report.markdownReport);
			this.copiedToast = true;
			// Un solo timer alla volta: copie ravvicinate non devono spegnere
			// il riscontro della copia appena fatta.
			clearTimeout(this.copiedTimer ?? undefined);
			this.copiedTimer = setTimeout(() => {
				this.copiedTimer = null;
				this.copiedToast = false;
			}, 2500);
			return true;
		} catch (err) {
			console.error('Impossibile copiare il report del doctor negli appunti', err);
			return false;
		}
	}
}

export const doctorStore = new DoctorStore();
