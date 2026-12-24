import { invoke } from '#lib/backend/ipc.ts';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
	isPermissionGranted,
	requestPermission,
	sendNotification,
	createChannel,
	Importance,
	Visibility
} from '@tauri-apps/plugin-notification';
import { projectStore, type Project } from './projects.svelte';
import { settingsStore } from './settings.svelte';
import { m } from '#lib/paraglide/messages.js';
import { IS_MAC, IS_WINDOWS } from '#lib/utils/platform.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { usedLast } from './notificationPresence.ts';
import { projectOrder } from './projectOrder.svelte';
import { copyNeedsAttention, groupAgentState, notificationGroupKey } from './projectActivity.ts';
import { relayActionResult } from '#lib/github/relayActionResult.ts';
import type { GithubActionProjectPrefs } from './githubActions.ts';

/** Attesa massima della risposta di un'altra macchina prima di decidere comunque. */
const PRESENCE_TIMEOUT_MS = 1500;

/** Secondi di inattività di una macchina, o `null` se non risponde in tempo. */
export async function idleSecondsOn(machine?: string): Promise<number | null> {
	const { promise, resolve } = Promise.withResolvers<number | null>();
	const timer = setTimeout(() => resolve(null), PRESENCE_TIMEOUT_MS);
	invoke<number | null>('system_idle_seconds', undefined, machine ? { machine } : undefined)
		.then((seconds) => resolve(typeof seconds === 'number' ? seconds : null))
		.catch(() => resolve(null));
	const seconds = await promise;
	clearTimeout(timer);
	return seconds;
}

/**
 * Solo la macchina usata per ultima notifica (R-MI-31), e per la stessa regola
 * apre anteprime e diagrammi (R-MI-77, D-C2). La misura vive qui perché sa
 * invocare `system_idle_seconds`; la decisione è in `notificationPresence.ts`.
 */
async function shouldNotifyHere(): Promise<boolean> {
	return usedLast({
		machineId: linkStore.status.machineId,
		peers: linkStore.status.peers,
		idleSeconds: idleSecondsOn
	});
}

/** Identificativo delle notifiche di aggiornamento: non appartengono a un progetto. */
const UPDATE_NOTIFICATION = 'studio-update';

class NotificationManager {
	/** Progetti per cui l'utente ha preso visione portando il progetto a fuoco. */
	private acknowledgedIds = new Set<string>();
	/** Stato precedente per rilevare le transizioni effettive. */
	private previousStates = new Map<string, string>();
	/** Ultimo timestamp di notifica inviata per progetto per evitare spam. */
	private lastNotifiedTimestamps = new Map<string, number>();
	/** Testo dell'ultimo messaggio di ask per i progetti in GUI. */
	private askMessages = new Map<string, string>();
	/** Flag di inizializzazione listener. */
	private initialized = false;

	async init() {
		if (this.initialized) return;
		this.initialized = true;

		// Registra il canale notifiche per Windows e Android
		try {
			await createChannel({
				id: 'omp-studio-alerts',
				name: 'OMP Studio',
				description: m.notify_os_channel_desc(),
				importance: Importance.High,
				visibility: Visibility.Public,
				sound: 'default'
			});
		} catch (err) {
			// createChannel potrebbe non essere implementato su tutte le piattaforme desktop: non fatale
			console.debug('Inizializzazione canale notifiche:', err);
		}

		// Il click su una notifica di sistema non passa da `onAction`: su desktop
		// il plugin registra solo `notify`/`request_permission`/
		// `is_permission_granted` e `register_listener` vive solo su mobile, per
		// cui la sottoscrizione falliva con un errore ACL a ogni avvio senza mai
		// consegnare nulla (S8-13, S13-11). Su Windows il click passa da
		// `studio-focus-project`; la Companion apre il progetto con il suo
		// percorso. `handleNotificationClick` resta per quei percorsi.

		if (typeof window !== 'undefined') {
			window.addEventListener('focus', () => this.checkFocusAcknowledgement());
		}
	}

	/** Le copie della tessera unificata a cui appartiene un progetto (F8). */
	private groupOf(projectId: string): Project[] {
		const group = projectOrder.groups.find((members) => members.some((copy) => copy.id === projectId));
		if (group) return group;
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		return project ? [project] : [];
	}

	private keyOf(projectId: string): string {
		const group = this.groupOf(projectId);
		return group.length > 0 ? notificationGroupKey(group) : projectId;
	}

	/** «Silenzia questo progetto» vale per tutte le copie della tessera (CPN-005). */
	isMuted(projectId: string): boolean {
		const muted = settingsStore.notifications.mutedProjects;
		return muted.includes(projectId) || this.groupOf(projectId).some((copy) => muted.includes(copy.id));
	}

	setMuted(projectId: string, muted: boolean) {
		const ids = new Set([projectId, ...this.groupOf(projectId).map((copy) => copy.id)]);
		const others = settingsStore.notifications.mutedProjects.filter((id) => !ids.has(id));
		settingsStore.patchNotifications({ mutedProjects: muted ? [...others, ...ids] : others });
		if (muted) {
			// CPN-005: silenziare ferma anche gli avvisi gia' consegnati per P.
			for (const id of ids) void this.dismissProjectNotifications(id, false);
		}
		// Il conteggio del badge resta, ma il lampeggio nativo segue solo i
		// gruppi non silenziati ancora in attesa.
		void this.refreshNativeAttention();
	}

	private async refreshNativeAttention(): Promise<void> {
		const alert = projectOrder.groups.some((group) => {
			if (groupAgentState(group) !== 'attention') return false;
			if (this.acknowledgedIds.has(notificationGroupKey(group))) return false;
			return !group.some((copy) => this.isMuted(copy.id));
		});
		await this.syncNativeAttention(alert);
	}

	/** Imposta o aggiorna il messaggio dell'Ask per un progetto in modalita' GUI. */
	setProjectAskMessage(projectId: string, message: string) {
		this.askMessages.set(projectId, message);
	}

	/** Cancella il messaggio di Ask quando la richiesta e' stata risolta. */
	clearProjectAskMessage(projectId: string) {
		this.askMessages.delete(projectId);
	}

	/**
	 * Conta le tessere unificate in stato `attention` non ancora viste:
	 * una sola per gruppo, altrimenti due copie dello stesso progetto
	 * contavano due volte (F8).
	 */
	get unacknowledgedAttentionCount(): number {
		let count = 0;
		for (const group of projectOrder.groups) {
			if (groupAgentState(group) !== 'attention') continue;
			if (this.acknowledgedIds.has(notificationGroupKey(group))) continue;
			count += 1;
		}
		return count;
	}

	/**
	 * Elabora il cambio di stato di una tessera unificata (F8): la chiave e'
	 * il gruppo di copie, cosi' una domanda sul Mac e una su Windows sono un
	 * avviso solo e un ack spegne tutte le copie.
	 */
	async onProjectStateChanged(group: readonly Project[]) {
		if (group.length === 0) return;
		const key = notificationGroupKey(group);
		const newState = groupAgentState(group);

		const prev = this.previousStates.get(key) ?? 'unknown';
		if (prev === newState) return;
		this.previousStates.set(key, newState);

		if (newState !== 'attention') {
			this.acknowledgedIds.delete(key);
			this.lastNotifiedTimestamps.delete(key);
			for (const copy of group) this.askMessages.delete(String(copy.id));
			// Domanda chiusa, da qui o da un altro dispositivo: l'avviso non
			// serve piu' (CPN-004). Dopo un riavvio non c'e' transizione e lo
			// stato in memoria delle notifiche e' vuoto: la prima lettura dello
			// stato chiede comunque il ritiro, che il backend fa solo dove sa
			// ancora riconoscere una notifica di domanda.
			if (prev === 'attention' || (prev === 'unknown' && newState !== 'unknown')) {
				for (const copy of group) void this.dismissProjectNotifications(copy.id, true);
			}
			await this.syncNativeAttention(false);
			return;
		}

		// Transizione a 'attention': conta la copia in primo piano della tessera.
		const isAppFocused = typeof document !== 'undefined' && document.hasFocus();
		const isViewingGroup = group.some((project) => project.id === projectStore.activeId);

		if (isAppFocused && isViewingGroup) {
			// L'utente e' gia' davanti alla schermata di questo progetto: presa visione immediata
			this.acknowledgedIds.add(key);
			await this.syncNativeAttention(false);
			return;
		}

		// L'app e' in background/minimizzata OPPURE l'utente e' su un altro progetto
		this.acknowledgedIds.delete(key);

		// Notifica OS e lampeggio dell'icona solo sulla macchina usata per
		// ultima (R-MI-31); il conteggio sul badge resta, perché è stato.
		const here = !group.some((copy) => this.isMuted(copy.id)) && (await shouldNotifyHere());
		// Chiusa mentre si aspettava l'altra macchina: notificarla adesso
		// lascerebbe un avviso che nessuno ritira (CPN-004).
		if (this.previousStates.get(key) !== 'attention') return;
		if (here) await this.dispatchOsNotification(group);
		await this.syncNativeAttention(here);
	}

	/** `questionsOnly` lascia al loro posto Git, Actions e fine turno. */
	private async dismissProjectNotifications(projectId: string, questionsOnly = false) {
		if (!IS_WINDOWS && !IS_MAC) return;
		try {
			await invoke('dismiss_project_notifications', { projectId, questionsOnly });
		} catch (error) {
			console.warn('Ritiro notifiche progetto non riuscito:', error);
		}
	}

	/**
	 * Quando l'utente seleziona un progetto o l'app riprende il focus,
	 * azzera l'alert per la tessera unificata: una sola presa visione vale
	 * per tutte le copie (F8).
	 */
	acknowledge(projectId: string) {
		const key = this.keyOf(projectId);
		if (!this.acknowledgedIds.has(key)) {
			this.acknowledgedIds.add(key);
			void this.syncNativeAttention(false);
		}
	}

	/**
	 * Verifica se il progetto attivo e' in attention e, se la finestra ha il focus,
	 * lo marca come riconosciuto. Solo il terminale chiude anche "ha finito":
	 * la chat conferma la lettura dal transcript. Azzerarla qui contrasta con
	 * l'aggregazione dei risultati non letti e rischedula gli effetti senza fine.
	 */
	checkFocusAcknowledgement() {
		const isAppFocused = typeof document !== 'undefined' && document.hasFocus();
		if (!isAppFocused) return;

		const activeId = projectStore.activeId;
		if (!activeId) return;
		const group = this.groupOf(activeId);
		// Anche Git e heads-up vanno ritirati, non solo le richieste in attention:
		// la notifica e' una, ma il tag e' della copia che l'ha generata.
		for (const copy of group.length > 0 ? group : [{ id: activeId }]) {
			void this.dismissProjectNotifications(copy.id);
		}

		const activeProject = projectStore.projects.find((p) => p.id === activeId);
		if (group.length > 0 && groupAgentState(group) === 'attention') {
			this.acknowledge(activeId);
		}
		if (activeProject?.lane.surface === 'terminal') {
			projectStore.acknowledgeFinished(activeId);
		}
	}

	/**
	 * Gli aggiornamenti Git restano distinti dalle richieste dell'agente.
	 * `arrived` = i commit sono gia' stati applicati da soli (R-MI-58): la
	 * frase dice che sono arrivati invece di chiedere la pull. `blocked` e'
	 * il motivo per cui l'avanzamento automatico non e' avvenuto.
	 */
	async notifyGitUpdates(
		project: { id: string; name: string },
		count: number,
		arrived = false,
		blocked: string | null = null
	): Promise<void> {
		if (!settingsStore.notifications.enabled || this.isAppFocused() || this.isMuted(project.id)) return;
		if (!(await shouldNotifyHere())) return;
		try {
			await this.init();
			let granted = await isPermissionGranted();
			if (!granted) granted = (await requestPermission()) === 'granted';
			if (!granted) return;
			const body = arrived
				? m.git_remote_arrived_body({ name: project.name, count })
				: blocked
					? m.git_remote_blocked_body({ name: project.name, count, reason: blocked })
					: m.git_remote_notification_body({ name: project.name, count });
			await this.sendProjectNotification(
				project.id,
				settingsStore.notifications.style === 'detailed'
					? `OMP Studio · ${project.name}` : 'OMP Studio',
				body
			);
		} catch (error) {
			console.warn('Invio notifica Git non riuscito:', error);
		}
	}

	/**
	 * Esito di un workflow GitHub Actions (RAM-025). Riusa gli stessi canali
	 * delle altre notifiche Studio (canale `omp-studio-alerts` e toast Windows
	 * per progetto). Arriva anche con la colonna Git chiusa: non si sopprime
	 * solo perché l'app ha il fuoco. I controlli generali dell'utente restano
	 * quelli delle impostazioni Notifiche (interruttore, suono, permesso).
	 */
	async notifyActionsResult(
		project: { id: string; name: string },
		info: {
			workflowName: string;
			runNumber: number;
			branch: string;
			commit: string;
			outcome: 'success' | 'failure';
			failedJob: string | null;
			prefs: GithubActionProjectPrefs;
		}
	): Promise<void> {
		if (!settingsStore.notifications.enabled) return;
		if (!(await shouldNotifyHere())) return;
		try {
			await this.init();
			const params = {
				project: project.name,
				workflow: info.workflowName,
				branch: info.branch || '—',
				commit: info.commit || '—',
				job: info.failedJob ?? ''
			};
			const body =
				info.outcome === 'success'
					? m.github_actions_notify_success_body(params)
					: info.failedJob
						? m.github_actions_notify_failure_job_body(params)
						: m.github_actions_notify_failure_body(params);
			const title =
				settingsStore.notifications.style === 'detailed'
					? `OMP Studio · ${project.name}`
					: 'OMP Studio';
			// Canali Studio configurati per progetto (Companion / Remote), prima
			// dell'invio nativo; la funzione gestisce le sue superfici.
			await relayActionResult(project.id, title, body, info.prefs);
			if (this.isMuted(project.id)) return;
			let granted = await isPermissionGranted();
			if (!granted) granted = (await requestPermission()) === 'granted';
			if (!granted) return;
			await this.sendProjectNotification(project.id, title, body, { allowFocused: true });
		} catch (error) {
			console.warn('Invio notifica GitHub Actions non riuscito:', error);
		}
	}

	/**
	 * Heads-up di fine turno (Gate R40): la stessa frase della chat,
	 * solo se l'utente non sta gia' guardando quel progetto. Con lo stile
	 * compatto la frase resta fuori dalla notifica, come le domande.
	 */
	async notifyHeadsUp(project: { id: string; name: string }, text: string): Promise<void> {
		if (!settingsStore.notifications.enabled || this.isMuted(project.id)) return;
		if (this.isAppFocused()) return;
		if (!(await shouldNotifyHere())) return;
		try {
			await this.init();
			let granted = await isPermissionGranted();
			if (!granted) granted = (await requestPermission()) === 'granted';
			if (!granted) return;
			const isDetailed = settingsStore.notifications.style === 'detailed';
			await this.sendProjectNotification(
				project.id,
				isDetailed ? m.headsup_notification_title({ project: project.name }) : 'OMP Studio',
				isDetailed ? text : m.headsup_notification_compact({ project: project.name })
			);
		} catch (error) {
			console.warn('Invio notifica heads-up non riuscito:', error);
		}
	}

	/**
	 * Invia la notifica toast del sistema operativo (se abilitata nelle impostazioni).
	 * Il tag e' la copia che aspetta una risposta: aprire l'avviso apre il
	 * lavoro giusto della tessera unificata (R-MI-24).
	 */
	private async dispatchOsNotification(group: readonly Project[]) {
		if (!settingsStore.notifications.enabled) return;
		if (this.isAppFocused()) return;

		const target = group.find(copyNeedsAttention)
			?? group.find((copy) => copy.id === projectStore.activeId)
			?? group[0];
		if (!target) return;
		const key = notificationGroupKey(group);

		// Evita notifiche duplicate a raffica (minimo 5 secondi tra notifiche per lo stesso progetto)
		const now = Date.now();
		const last = this.lastNotifiedTimestamps.get(key) ?? 0;
		if (now - last < 5000) return;
		this.lastNotifiedTimestamps.set(key, now);

		try {
			let granted = await isPermissionGranted();
			if (!granted) {
				const status = await requestPermission();
				granted = status === 'granted';
			}
			if (!granted) return;

			const isDetailed = settingsStore.notifications.style === 'detailed';
			const askMsg = group
				.map((copy) => this.askMessages.get(String(copy.id))?.trim())
				.find((text) => Boolean(text)) ?? null;

			let title: string;
			let body: string;

			if (isDetailed) {
				title = `OMP Studio · ${target.name}`;
				body = askMsg || m.l10n_state_needs_you_body({ project: target.name });
			} else {
				title = 'OMP Studio';
				body = m.l10n_state_needs_you_body({ project: target.name });
			}
			// Il permesso puo' richiedere tempo: la domanda dev'essere ancora aperta.
			if (this.previousStates.get(key) !== 'attention') return;
			await this.sendProjectNotification(target.id, title, body, { question: true });
		} catch (err) {
			console.warn('Invio notifica OS non riuscito:', err);
		}
	}

	private isAppFocused(): boolean {
		return typeof document !== 'undefined' && document.hasFocus();
	}

	private async sendProjectNotification(
		projectId: string,
		title: string,
		body: string,
		opts: { allowFocused?: boolean; question?: boolean } = {}
	) {
		// Il permesso puo' arrivare dopo un cambio di focus: ricontrolla prima dell'invio.
		if (!opts.allowFocused && this.isAppFocused()) return;
		if (IS_WINDOWS || IS_MAC) {
			await invoke('send_project_notification', {
				projectId,
				title,
				body,
				silent: !settingsStore.notifications.sound,
				test: false,
				allowFocused: opts.allowFocused ?? false,
				question: opts.question ?? false
			});
		} else {
			sendNotification({
				title, body, channelId: 'omp-studio-alerts',
				extra: { projectId }, silent: !settingsStore.notifications.sound
			});
		}
	}

	/**
	 * Sincronizza lo stato di allerta dell'icona dell'applicazione (Taskbar Windows / Dock macOS).
	 */
	async syncNativeAttention(alert: boolean) {
		if (!settingsStore.notifications.appBadge) {
			try {
				await invoke('clear_app_attention');
			} catch {}
			return;
		}

		const count = this.unacknowledgedAttentionCount;
		try {
			if (count > 0) {
				await invoke('set_app_attention', { count, alert });
			} else {
				await invoke('clear_app_attention');
			}
		} catch (err) {
			console.warn('Sincronizzazione attenzione nativa non riuscita:', err);
		}
	}

	/**
	 * Gestisce il click su una notifica di sistema portando l'app in primo piano
	 * e selezionando il progetto di destinazione.
	 */
	async handleNotificationClick(projectId?: string) {
		try {
			const win = getCurrentWindow();
			await win.unminimize();
			await win.setFocus();
		} catch (e) {
			console.warn('Impossibile focalizzare la finestra:', e);
		}

		if (projectId === UPDATE_NOTIFICATION) {
			window.dispatchEvent(new Event('studio-open-updates'));
			return;
		}
		if (!projectId || !projectStore.projects.some(project => project.id === projectId)) return;
		// Come per la tastiera, la presa visione spetta a settledProject
		// (PERF-017), non al clic che precede il montaggio della destinazione.
		projectStore.setActive(projectId);
	}

	/** Il lavoro e' finito e l'aggiornamento aspetta solo il riavvio (AGG-006). */
	async notifyUpdateReady(): Promise<void> {
		if (!settingsStore.notifications.enabled || !(await shouldNotifyHere())) return;
		try {
			await this.init();
			if (!(await isPermissionGranted()) && (await requestPermission()) !== 'granted') return;
			await this.sendProjectNotification(UPDATE_NOTIFICATION, 'OMP Studio', m.updates_ready_notification(), { allowFocused: true });
		} catch (error) {
			console.warn('Notifica di riavvio non riuscita:', error);
		}
	}

	/**
	 * Invia una notifica di test del sistema operativo per verificare
	 * il corretto funzionamento di AUMID, icona e canale notifiche.
	 */
	async sendTestNotification(): Promise<{ ok: boolean; error?: string }> {
		try {
			let granted = await isPermissionGranted();
			if (!granted) {
				const status = await requestPermission();
				granted = status === 'granted';
			}
			if (!granted) {
				return { ok: false, error: m.notify_permission_denied() };
			}

			if (IS_WINDOWS) {
				await invoke('send_project_notification', {
					projectId: '__notification_test__',
					title: m.notify_test_title(),
					body: m.notify_test_body(),
					silent: !settingsStore.notifications.sound,
					test: true,
					allowFocused: false,
					question: false
				});
			} else {
				sendNotification({
					title: m.notify_test_title(),
					body: m.notify_test_body(),
					channelId: 'omp-studio-alerts',
					silent: !settingsStore.notifications.sound
				});
			}
			return { ok: true };
		} catch (err) {
			return { ok: false, error: String(err) };
		}
	}
}

export const notificationManager = new NotificationManager();
