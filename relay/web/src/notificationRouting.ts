/**
 * Instradamento delle notifiche Web Push (R-REM-16, R-REM-17): la notifica
 * porta alla copia esatta che ha generato la richiesta, per `hostId`, e apre
 * la chat del suo ramo (la Principale se non e' detto). Senza selettore di
 * macchina non c'e' niente da cambiare prima: la chat sa la sua macchina.
 */
import { navigation } from './navigation.svelte.ts';

export interface NotificationTarget {
	hostId?: string;
	projectId?: string;
	laneId?: string;
	requestId?: string;
	/** R-REM-37: messaggio esatto aperto dal QR. */
	messageId?: string;
}

export function navigateToNotificationTarget(target: NotificationTarget): void {
	if (!target.hostId) return;
	if (!target.projectId) return;
	navigation.openChat({
		hostId: target.hostId,
		projectId: target.projectId,
		laneId: target.laneId ?? 'main',
		...(target.messageId ? { messageId: target.messageId } : {})
	});
}

/**
 * Inizializza i listener per i messaggi dal Service Worker e gestisce i parametri di avvio in URL.
 */
export function initNotificationRouting(): void {
	if (typeof window === 'undefined') return;

	// 1. Gestione parametri in query string se la finestra e' stata aperta da un click su notifica
	const params = new URLSearchParams(window.location.search);
	const hostId = params.get('host') ?? undefined;
	const projectId = params.get('project') ?? undefined;
	const laneId = params.get('lane') ?? undefined;
	const requestId = params.get('request') ?? undefined;
	const messageId = params.get('message') ?? undefined;
	const handoff = params.get('handoff');
	if (handoff === 'expired' || handoff === 'unavailable') {
		navigation.handoffNotice = handoff;
	}

	if (hostId || projectId || requestId || laneId || messageId || handoff) {
		// Prima si pulisce l'indirizzo, poi si apre la chat: la voce di cronologia
		// della chat non deve essere sovrascritta.
		const cleanUrl = new URL(window.location.href);
		cleanUrl.searchParams.delete('host');
		cleanUrl.searchParams.delete('project');
		cleanUrl.searchParams.delete('lane');
		cleanUrl.searchParams.delete('request');
		cleanUrl.searchParams.delete('message');
		cleanUrl.searchParams.delete('handoff');
		window.history.replaceState(null, '', cleanUrl.pathname + cleanUrl.hash);
		navigateToNotificationTarget({ hostId, projectId, laneId, requestId, messageId });
	}

	// 2. Ascolto messaggi di focus inviati dal Service Worker a finestre gia' aperte
	if ('serviceWorker' in navigator) {
		navigator.serviceWorker.addEventListener('message', (event) => {
			if (event.data?.type === 'notification_focus') {
				navigateToNotificationTarget({
					hostId: event.data.hostId,
					projectId: event.data.projectId,
					laneId: event.data.laneId,
					requestId: event.data.requestId
				});
			}
		});
	}
}
