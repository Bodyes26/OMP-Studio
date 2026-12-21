/**
 * Rilevatore di eventi trigger per le notifiche Web Push a partire da istantanee consecutive degli host.
 * - Nuova richiesta di attenzione (domanda / conferma; non quota): "<machine> · <project>: domanda"
 * - Blocco di quota apparso: notifica quota con nome macchina
 * - Agente corsia da working/background a idle: "<lane.title>: ha finito" (con debounce di qualche secondo)
 * - Nessuna notifica al riavvio del relay (confronto con l'ultimo stato persistito in SQLite)
 * - Deduplicazione per requestId
 *
 * Il testo non e' cablato qui: ogni notifica porta il contenuto strutturato
 * (`data.text`) e una resa inglese predefinita; `PushSender` la ricompone nella
 * lingua dichiarata dalla sottoscrizione (`pushText.ts`).
 */

import type {
	HostState,
	PushNotificationPayload,
	PushNotificationText,
	RemoteAttention,
	RemoteLane,
	RemoteProject
} from './protocol.ts';
import { renderPushText } from './pushText.ts';
import type { RelayStore } from './store.ts';

export interface TriggerContext {
	hostId: string;
	state: HostState;
}

export interface TriggerDetectorOptions {
	debounceMs?: number;
	onNotification: (payload: PushNotificationPayload, context: TriggerContext) => void;
}

export const DEFAULT_LANE_IDLE_DEBOUNCE_MS = 3_000;

export class HostSnapshotTriggerDetector {
	private readonly hostStates = new Map<string, HostState>();
	private readonly seenRequestIds = new Set<string>();
	private readonly idleDebounceTimers = new Map<string, Timer>();
	private readonly debounceMs: number;
	private readonly onNotification: (payload: PushNotificationPayload, context: TriggerContext) => void;

	constructor(
		private readonly store: RelayStore,
		options: TriggerDetectorOptions
	) {
		this.debounceMs = options.debounceMs ?? DEFAULT_LANE_IDLE_DEBOUNCE_MS;
		this.onNotification = options.onNotification;
	}

	/**
	 * Elabora una nuova istantanea di stato per una macchina.
	 * Confronta lo stato con quello precedente (o con l'ultimo stato salvato al riavvio)
	 * per rilevare transizioni ed emettere le notifiche necessarie.
	 */
	processSnapshot(hostId: string, hostName: string, newState: HostState): void {
		let prevState = this.hostStates.get(hostId);

		// Al riavvio del relay, carica lo stato persistito per evitare notifiche spurie
		if (!prevState) {
			const persistedHost = this.store.getHost(hostId);
			if (persistedHost?.lastState) {
				prevState = persistedHost.lastState;
				// Pre-popola le richieste gia' pendenti nello stato persistito per non ri-notificarle
				for (const p of prevState.projects) {
					for (const att of p.attention) {
						this.seenRequestIds.add(att.requestId);
					}
				}
			}
		}

		// Se non c'e' stato precedente (nuovo host o primo snapshot mai visto), inizializza senza sparare eventi passati
		if (!prevState) {
			this.hostStates.set(hostId, newState);
			for (const p of newState.projects) {
				for (const att of p.attention) {
					this.seenRequestIds.add(att.requestId);
				}
			}
			return;
		}

		// Confronto transizioni tra prevState e newState
		this.checkAttentionRequests(hostId, hostName, prevState, newState);
		for (const project of newState.projects) {
			if (!Array.isArray(project.actionNotices)) continue;
			const previous = prevState.projects.find(p => p.id === project.id)?.actionNotices;
			const seen = new Set(Array.isArray(previous) ? previous.map(n => n?.id) : []);
			for (const notice of project.actionNotices) {
				if (!notice || typeof notice.id !== 'string' || seen.has(notice.id) ||
					typeof notice.title !== 'string' || typeof notice.body !== 'string') continue;
				seen.add(notice.id);
				this.onNotification({
					title: `${hostName} · ${notice.title}`,
					body: notice.body,
					tag: `actions-${hostId}-${notice.id}`,
					data: { type: 'actions', hostId, projectId: project.id }
				}, { hostId, state: newState });
			}
		}
		this.checkQuotaBlocks(hostId, hostName, prevState, newState);
		this.checkLaneIdleTransitions(hostId, hostName, prevState, newState);

		// Aggiorna stato corrente in memoria
		this.hostStates.set(hostId, newState);
	}

	/**
	 * Rileva nuove richieste di attenzione (domanda o conferma, escluse quelle di quota).
	 */
	private checkAttentionRequests(
		hostId: string,
		hostName: string,
		prevState: HostState,
		newState: HostState
	): void {
		const prevAttention = new Map<string, { quota: boolean }>();
		for (const p of prevState.projects) {
			for (const att of p.attention) {
				prevAttention.set(att.requestId, { quota: Boolean(att.quotaBlocked) });
			}
		}
		const currentAttentionIds = new Set<string>();
		for (const p of newState.projects) {
			for (const att of p.attention) {
				currentAttentionIds.add(att.requestId);
			}
		}
		// R-REM-38: una richiesta risolta altrove (Mac, altro telefono) ritira
		// l'avviso se il dispositivo lo riceve; se è offline resta la notifica,
		// ma quando riapre Remote lo stato corrente non ha più la richiesta.
		for (const [requestId, info] of prevAttention) {
			if (currentAttentionIds.has(requestId)) continue;
			const tag = `${info.quota ? 'quota' : 'att'}-${requestId}`;
			this.onNotification(
				{
					title: 'Studio',
					body: '',
					tag,
					data: { hostId, type: 'dismiss', dismissTag: tag }
				},
				{ hostId, state: newState }
			);
		}

		for (const project of newState.projects) {
			for (const att of project.attention) {
				// Ignora blocchi di quota (hanno un gestore dedicato)
				if (att.quotaBlocked) continue;

				// Transizione: deve essere una richiesta non presente nello snapshot precedente e non ancora notificata
				if (!prevAttention.has(att.requestId) && !this.seenRequestIds.has(att.requestId)) {
					this.seenRequestIds.add(att.requestId);

					// R-REM-38: sul blocco schermo solo «Studio richiede una risposta»;
					// domanda, progetto e azioni arrivano in Remote dopo lo sblocco.
					const text: PushNotificationText = {
						kind: 'attention',
						hostName
					};
					const payload: PushNotificationPayload = {
						...renderPushText(text, 'en'),
						tag: `att-${att.requestId}`,
						data: {
							hostId,
							projectId: project.id,
							laneId: att.laneId ?? undefined,
							requestId: att.requestId,
							type: 'attention',
							text
						}
					};

					this.onNotification(payload, { hostId, state: newState });
				}
			}
		}
	}

	/**
	 * Rileva la comparsa di un blocco di quota (da att.quotaBlocked o stato fornitore 'exhausted').
	 */
	private checkQuotaBlocks(
		hostId: string,
		hostName: string,
		prevState: HostState,
		newState: HostState
	): void {
		const prevHadQuotaBlock = new Set<string>();
		for (const p of prevState.projects) {
			for (const att of p.attention) {
				if (att.quotaBlocked) {
					prevHadQuotaBlock.add(att.requestId);
				}
			}
		}

		for (const project of newState.projects) {
			for (const att of project.attention) {
				if (att.quotaBlocked) {
					if (!prevHadQuotaBlock.has(att.requestId) && !this.seenRequestIds.has(att.requestId)) {
						this.seenRequestIds.add(att.requestId);

						const text: PushNotificationText = {
							kind: 'quota_blocked',
							hostName,
							projectName: project.name,
							reason: att.quotaBlocked.reason,
							provider: att.quotaBlocked.provider ?? null
						};

						const payload: PushNotificationPayload = {
							...renderPushText(text, 'en'),
							tag: `quota-${att.requestId}`,
							data: {
								hostId,
								projectId: project.id,
								laneId: att.laneId ?? undefined,
								requestId: att.requestId,
								type: 'quota',
								text
							}
						};

						this.onNotification(payload, { hostId, state: newState });
					}
				}
			}
		}

		// Rilascia le richieste di attenzione risolte cosi' che nuove richieste future possano notificare
		const currentAttIds = new Set<string>();
		for (const p of newState.projects) {
			for (const att of p.attention) {
				currentAttIds.add(att.requestId);
			}
		}
		for (const p of prevState.projects) {
			for (const att of p.attention) {
				if (!currentAttIds.has(att.requestId)) {
					this.seenRequestIds.delete(att.requestId);
				}
			}
		}

		// Verifica anche fornitori quota passati da stato non exhausted a exhausted
		const prevExhausted = new Set<string>();
		if (prevState.quota?.providers) {
			for (const prov of prevState.quota.providers) {
				if (prov.status === 'exhausted') {
					prevExhausted.add(prov.account ? `${prov.provider}:${prov.account}` : prov.provider);
				}
			}
		}

		if (newState.quota?.providers) {
			for (const prov of newState.quota.providers) {
				const provKey = prov.account ? `${prov.provider}:${prov.account}` : prov.provider;
				if (prov.status === 'exhausted' && !prevExhausted.has(provKey)) {
					const quotaKey = `quota-prov-${hostId}-${provKey}`;
					if (!this.seenRequestIds.has(quotaKey)) {
						this.seenRequestIds.add(quotaKey);

						const text: PushNotificationText = {
							kind: 'quota_provider_exhausted',
							hostName,
							provider: prov.provider,
							account: prov.account ?? null
						};

						const payload: PushNotificationPayload = {
							...renderPushText(text, 'en'),
							tag: quotaKey,
							data: {
								hostId,
								type: 'quota',
								text
							}
						};

						this.onNotification(payload, { hostId, state: newState });
					}
				}
			}
		}

		// Rilascia i fornitori quota tornati disponibili (exhausted -> ok/warning -> exhausted puo' notificare di nuovo)
		if (newState.quota?.providers) {
			for (const prov of newState.quota.providers) {
				const provKey = prov.account ? `${prov.provider}:${prov.account}` : prov.provider;
				if (prov.status !== 'exhausted') {
					const quotaKey = `quota-prov-${hostId}-${provKey}`;
					this.seenRequestIds.delete(quotaKey);
				}
			}
		}
	}

	/**
	 * Rileva il passaggio di un agente corsia da working/background a idle con debounce anti-flapping.
	 */
	private checkLaneIdleTransitions(
		hostId: string,
		hostName: string,
		prevState: HostState,
		newState: HostState
	): void {
		// Mappa delle corsie precedenti
		const prevLanes = new Map<string, { lane: RemoteLane; projectName: string }>();
		for (const p of prevState.projects) {
			for (const lane of p.lanes) {
				const key = `${hostId}:${p.id}:${lane.id}`;
				prevLanes.set(key, { lane, projectName: p.name });
			}
		}

		for (const project of newState.projects) {
			for (const currentLane of project.lanes) {
				const key = `${hostId}:${project.id}:${currentLane.id}`;
				const prevEntry = prevLanes.get(key);

				if (!prevEntry) continue;

				const prevState = prevEntry.lane.agent.state;
				const currentState = currentLane.agent.state;

				// Transizione da working o background a idle
				if ((prevState === 'working' || prevState === 'background') && currentState === 'idle') {
					// Cancella eventuale timer pendente
					clearTimeout(this.idleDebounceTimers.get(key));

					// Avvia il debounce
					const timer = setTimeout(() => {
						this.idleDebounceTimers.delete(key);

						const text: PushNotificationText = {
							kind: 'lane_idle',
							hostName,
							projectName: project.name,
							laneTitle: currentLane.title || null
						};
						const payload: PushNotificationPayload = {
							...renderPushText(text, 'en'),
							tag: `idle-${key}`,
							data: {
								hostId,
								projectId: project.id,
								laneId: currentLane.id,
								type: 'idle',
								text
							}
						};

						this.onNotification(payload, { hostId, state: newState });
					}, this.debounceMs);

					timer.unref?.();
					this.idleDebounceTimers.set(key, timer);
				} else if (currentState === 'working' || currentState === 'background') {
					// Se l'agente e' tornato al lavoro prima della scadenza del debounce, annulla la notifica
					clearTimeout(this.idleDebounceTimers.get(key));
					this.idleDebounceTimers.delete(key);
				}
			}
		}
	}

	/**
	 * Pulisce i timer pendenti alla chiusura.
	 */
	destroy(): void {
		for (const timer of this.idleDebounceTimers.values()) {
			clearTimeout(timer);
		}
		this.idleDebounceTimers.clear();
		this.hostStates.clear();
	}
}
