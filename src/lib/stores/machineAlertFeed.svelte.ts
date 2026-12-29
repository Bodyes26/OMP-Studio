/**
 * Avvisi brevi sugli eventi delle macchine (R-MI-51, IMP-008).
 *
 * Ponte fra la deduplica pura degli avvisi (`machineAlerts.ts`) e la finestra:
 * - gli esiti (commit arrivati, unioni, blocchi) vanno nel mazzo degli avvisi;
 * - `outages` sono le macchine cadute mentre un agente ci lavorava: uno stato,
 *   mostrato solo nelle chat di quella macchina e tolto quando torna.
 *
 * Una macchina che cade o torna senza lavoro in corso non produce avvisi
 * (scelta dell'utente del 2026-12-29): lo stato si legge gia' nella barra di
 * stato, nelle schede e nel composer.
 */

import { m } from '#lib/paraglide/messages.js';
import { NOTICE_MS, noticeDeck, type NoticeDeckStore } from '#lib/ui/notices.svelte.ts';
import {
	emptyAlertsState,
	reduceMachineAlerts,
	type MachineAlert,
	type MachineAlertsState,
	type OutcomeSample,
	type PresenceSample
} from './machineAlerts.ts';

export type MachineNoticeTone = 'info' | 'error';

/** Un salto piu' breve di cosi' non si mostra: la rete si riprende da sola. */
export const OUTAGE_GRACE_MS = 30_000;

export interface MachineOutage {
	name: string;
	/** Istante della caduta. */
	since: number;
}

/** Esportata per i test: esiti e cadute si provano senza finestra. */
export class MachineAlertFeed {
	private state: MachineAlertsState = emptyAlertsState();
	private readonly deck: NoticeDeckStore;
	/** Macchine cadute mentre un agente ci lavorava, per id. */
	outages = $state.raw<Readonly<Record<string, MachineOutage>>>({});

	constructor(deck: NoticeDeckStore = noticeDeck) {
		this.deck = deck;
	}

	/**
	 * Un campione: presenza ed esiti dei giri. `working` sono le macchine con
	 * una sessione al lavoro da questa finestra.
	 */
	update(
		machines: readonly PresenceSample[],
		outcomes: readonly OutcomeSample[],
		working: ReadonlySet<string> = new Set(),
		now: number = Date.now()
	): void {
		const result = reduceMachineAlerts(this.state, { machines, outcomes });
		this.state = result.state;
		for (const alert of result.alerts) {
			if (alert.kind === 'presence') {
				if (alert.online) this.dismissOutage(alert.machine);
				else if (working.has(alert.machine)) {
					this.outages = { ...this.outages, [alert.machine]: { name: alert.name, since: now } };
				}
				continue;
			}
			// Un blocco vero (non «cartella occupata», non un conflitto da
			// risolvere) e' un errore e si annuncia come tale (S3-link-front-22).
			const error = alert.kind === 'blocked' && alert.reason !== 'busy' && !alert.reason.startsWith('conflict:');
			this.announce(noticeText(alert), error ? 'error' : 'info', alert.kind === 'blocked' ? NOTICE_MS.read : undefined);
		}
		// Una macchina revocata non torna in linea: nessuno ritirerebbe l'avviso.
		for (const id of Object.keys(this.outages)) {
			if (!machines.some((machine) => machine.id === id)) this.dismissOutage(id);
		}
	}

	/**
	 * Un avviso gia' pronto, fuori dalla deduplica degli eventi delle macchine:
	 * lo usa il giro delle copie quando fallisce tre volte di fila (R-MI-57).
	 * Chi chiama ha gia' deciso che va detto una volta sola.
	 */
	announce(
		text: string,
		tone: MachineNoticeTone = 'info',
		duration: number = tone === 'error' ? NOTICE_MS.read : NOTICE_MS.brief
	): void {
		this.deck.show({ tone, text, duration });
	}

	/** La macchina e' tornata, o l'utente ha letto: vale fino alla caduta successiva. */
	dismissOutage(machine: string): void {
		if (!(machine in this.outages)) return;
		const { [machine]: _closed, ...rest } = this.outages;
		this.outages = rest;
	}
}

/** Una frase sola per avviso, come gli heads-up di fine turno. */
function noticeText(alert: Exclude<MachineAlert, { kind: 'presence' }>): string {
	switch (alert.kind) {
		case 'advanced':
			return m.machines_alert_advanced({ count: alert.count, name: alert.name });
		case 'merged':
			return m.machines_alert_merged({ name: alert.name });
		case 'journal':
			return m.machines_alert_journal({ name: alert.name });
		case 'blocked':
			if (alert.reason === 'busy') return m.machines_alert_blocked_busy({ project: alert.project });
			if (alert.reason.startsWith('conflict:')) {
				const files = alert.reason.slice('conflict:'.length).split(',').filter(Boolean).join(', ');
				return m.machines_alert_blocked_conflict({ project: alert.project, files });
			}
			return m.machines_alert_blocked_other({ project: alert.project, reason: alert.reason });
	}
}

export const machineAlertFeed = new MachineAlertFeed();
