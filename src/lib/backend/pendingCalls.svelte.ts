/**
 * Registro delle chiamate in volo verso le altre macchine (R-MI-84, D-TM3).
 *
 * Una chiamata che aspetta un'altra macchina non deve restare invisibile: dopo
 * `PENDING_VISIBLE_AFTER_MS` il chip «Macchine» mostra un punto pulsante e, al
 * passaggio, macchina, numero di richieste, eta' della piu' vecchia e un nome
 * leggibile del comando. Le chiamate di fondo (`background: true`) non contano:
 * non sono un gesto dell'utente e non devono far lampeggiare la barra.
 *
 * Il registro vive qui e solo `ipc.invoke` lo modifica (`begin`/`end`); chip e
 * popover lo leggono. La lettura e' reattiva: mentre un gesto aspetta, un
 * battito aggiorna `revision` cosi' le eta' avanzano da sole.
 */

import { m } from '#lib/paraglide/messages.js';

/** Sotto questa soglia il gesto e' «immediato» e non merita un indicatore (D-TM3). */
export const PENDING_VISIBLE_AFTER_MS = 400;
/** Oltre questa soglia un gesto lungo lo si dice «ancora in corso» (D-TM1). */
export const PENDING_STILL_RUNNING_MS = 5_000;

const TICK_MS = 100;

/** Attesa visibile di una macchina: solo gesti oltre la soglia. */
export interface PendingWait {
	count: number;
	oldestStartedAt: number | null;
	oldestCommand: string | null;
}

/** Attesa di una macchina, con l'id per chi deve risalire al nome. */
export interface PendingMachineWait extends PendingWait {
	machine: string;
}

interface PendingEntry {
	machine: string;
	command: string;
	background: boolean;
	startedAt: number;
}

class PendingCalls {
	private nextId = 1;
	private entries = $state<Record<number, PendingEntry>>({});
	/** Cambia a ogni battito: rende reattive le eta' calcolate da `waitingOn`. */
	private revision = $state(0);
	private ticker: number | null = null;

	/** Registra una chiamata e restituisce l'id da passare a `end`. */
	begin(machine: string, command: string, background = false): number {
		const id = this.nextId++;
		this.entries[id] = { machine, command, background, startedAt: Date.now() };
		this.ensureTicker();
		return id;
	}

	/** Toglie la chiamata, con esito positivo o negativo (il chiamante usa `finally`). */
	end(id: number): void {
		if (this.entries[id] === undefined) return;
		delete this.entries[id];
		if (!this.hasGestures()) this.stopTicker();
	}

	/**
	 * Attesa visibile verso `machine`: conta solo i gesti piu' vecchi della
	 * soglia. `now` esiste per i test, che non devono dormire 400 ms.
	 */
	waitingOn(machine: string, now = Date.now()): PendingWait {
		// La lettura di `revision` e' cio' che fa ripartire il calcolo a ogni battito.
		void this.revision;
		let count = 0;
		let oldestStartedAt: number | null = null;
		let oldestCommand: string | null = null;
		for (const entry of Object.values(this.entries)) {
			if (entry.machine !== machine || entry.background) continue;
			if (now - entry.startedAt < PENDING_VISIBLE_AFTER_MS) continue;
			count += 1;
			if (oldestStartedAt === null || entry.startedAt < oldestStartedAt) {
				oldestStartedAt = entry.startedAt;
				oldestCommand = entry.command;
			}
		}
		return { count, oldestStartedAt, oldestCommand };
	}

	/** Tutte le macchine con almeno un gesto oltre la soglia, la piu' vecchia prima. */
	waitingMachines(now = Date.now()): PendingMachineWait[] {
		const machines = new Set<string>();
		for (const entry of Object.values(this.entries)) {
			if (!entry.background) machines.add(entry.machine);
		}
		const waits: PendingMachineWait[] = [];
		for (const machine of machines) {
			const wait = this.waitingOn(machine, now);
			if (wait.count > 0) waits.push({ machine, ...wait });
		}
		return waits.sort((a, b) => (a.oldestStartedAt ?? 0) - (b.oldestStartedAt ?? 0));
	}

	/** C'e' almeno un gesto in volo? Serve a chi decide il ritmo di aggiornamento. */
	hasGestures(): boolean {
		for (const entry of Object.values(this.entries)) {
			if (!entry.background) return true;
		}
		return false;
	}

	private ensureTicker(): void {
		if (this.ticker !== null) return;
		// Fuori dalla finestra (test, avvio) nessuno deve restare in vita: le eta'
		// si leggono al momento e basta.
		if (typeof window === 'undefined' || typeof window.setInterval !== 'function') return;
		this.ticker = window.setInterval(() => { this.revision += 1; }, TICK_MS);
	}

	private stopTicker(): void {
		if (this.ticker === null) return;
		clearInterval(this.ticker);
		this.ticker = null;
	}
}

export const pendingCalls = new PendingCalls();

/** Eta' della richiesta piu' vecchia in secondi, minimo 1 per non dire «0 s». */
export function pendingSeconds(wait: PendingWait, now = Date.now()): number {
	if (wait.oldestStartedAt === null) return 0;
	return Math.max(1, Math.round((now - wait.oldestStartedAt) / 1000));
}

/**
 * Nome leggibile di un comando: il nome del backend resta nel registro per il
 * log, ma al popover si mostra «sincronizzazione copie», «stato Git»… Un
 * comando che non conosciamo resta il suo nome: meglio del silenzio.
 */
export function pendingCommandLabel(command: string): string {
	if (command.startsWith('copy_sync')) return m.tm_pending_cmd_copies();
	if (command.startsWith('usage_') || command === 'provider_hosts') return m.tm_pending_cmd_quota();
	if (command.startsWith('git_')) return m.tm_pending_cmd_git();
	if (command.startsWith('rpc_') || command.startsWith('pty_')) return m.tm_pending_cmd_session();
	if (command === 'link_host_action') return m.tm_pending_cmd_action();
	return command;
}
