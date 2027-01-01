/**
 * Unico confine IPC della finestra (Gate R49).
 *
 * Le chiamate locali restano IPC Tauri. Quelle remote passano dal backend
 * nativo su iroh, compresi i canali RPC/PTY e gli allegati binari. Non si
 * ripiega mai sul disco o sui processi locali quando una macchina manca.
 */
import {
	Channel,
	invoke as tauriInvoke,
	isTauri,
	type InvokeArgs,
	type InvokeOptions
} from '@tauri-apps/api/core';
import { emit, listen, type Event, type EventCallback, type UnlistenFn } from '@tauri-apps/api/event';
import { commandPermission, commandScope, type BackendCommand } from './commands.ts';
import { m } from '#lib/paraglide/messages.js';
import { studioLog } from '#lib/diagnostics/studioLog.ts';
import { linkErrorText } from '#lib/remote/linkErrors.ts';
import { perfSpan } from '#lib/perf.ts';
import { COMMAND_FEATURES } from '#lib/usage/catalog.ts';
import { trackUsage } from '#lib/usage/track.ts';
import { pendingCalls } from './pendingCalls.svelte.ts';

export { Channel, emit, isTauri, listen };
export type { BackendCommand, Event, EventCallback, InvokeArgs, UnlistenFn };

/** Identificativo di una macchina con Studio; `LOCAL_MACHINE` e' questa. */
export type MachineId = string;
export const LOCAL_MACHINE: MachineId = 'local';
/**
 * Comandi che passano anche verso una macchina con una versione di Studio
 * incompatibile: servono ad aggiornarla (R-MI-10, R-MI-38). Stesso elenco di
 * `UPDATE_COMMANDS` in `src-tauri/src/link/mod.rs`.
 */
export const UPDATE_COMMANDS: readonly string[] = [
	'get_studio_version', 'check_studio_update', 'studio_update_remote_start', 'studio_update_remote_status'
];

/**
 * Capacita' annunciate all'hello dalla macchina (PF-L1). Stessa stringa di
 * `CAPABILITY_GIT_STATE` in `src-tauri/src/link/protocol.rs`.
 */
export const GIT_STATE_CAPABILITY = 'git-state/1';
/** Stessa stringa di `CAPABILITY_GIT_STATE_BEAT` (RV11-03). */
export const GIT_STATE_BEAT_CAPABILITY = 'git-state-beat/1';
/** Stessa stringa di `CAPABILITY_STATE_DELTA` (PERF-029). */
export const STATE_DELTA_CAPABILITY = 'state-delta/1';
/** Stessa stringa di `CAPABILITY_GIT_PANEL` (PERF-029). */
export const GIT_PANEL_CAPABILITY = 'git-panel-read/1';

const linkedMachines = new Map<
	MachineId,
	{ online: boolean; compatible: boolean; name: string; capabilities: readonly string[] }
>();

export function updateLinkedMachines(
	machines: readonly {
		id: MachineId;
		name?: string;
		online: boolean;
		compatible: boolean;
		capabilities?: readonly string[];
	}[]
): void {
	linkedMachines.clear();
	for (const machine of machines) {
		linkedMachines.set(machine.id, {
			...machine,
			name: machine.name ?? machine.id,
			capabilities: machine.capabilities ?? []
		});
	}
}

/**
 * La macchina sa annunciare lo stato Git da sola (PF-L1)? Con `false` — una
 * macchina spenta, o con una versione che non conosce la capacita' — il
 * chiamante continua a chiedere le cime come oggi (R-MI-10, D-P5).
 */
export function supportsGitState(machine: MachineId): boolean {
	if (machine === LOCAL_MACHINE) return false;
	return linkedMachines.get(machine)?.capabilities.includes(GIT_STATE_CAPABILITY) === true;
}

/**
 * La gemella annuncia l'impronta dei file Git nel battito (RV11-03)? Allora
 * il controllo di sicurezza dei suoi progetti non manda richieste: arriva
 * `link:git-state-beat` quando qualcosa cambia.
 */
export function supportsGitStateBeat(machine: MachineId): boolean {
	if (machine === LOCAL_MACHINE) return false;
	return linkedMachines.get(machine)?.capabilities.includes(GIT_STATE_BEAT_CAPABILITY) === true;
}

/**
 * La gemella manda lo stato desktop per differenze (PERF-029)? Una macchina
 * vecchia, spenta o con `Legacy::LinkDelta` riceve e manda lo stato intero.
 */
export function supportsStateDelta(machine: MachineId): boolean {
	if (machine === LOCAL_MACHINE) return false;
	return linkedMachines.get(machine)?.capabilities.includes(STATE_DELTA_CAPABILITY) === true;
}

/**
 * La macchina sa rispondere a `git_panel_read` (PERF-029)? In locale si', a
 * una gemella vecchia si resta sulle letture singole (PERF-001).
 */
export function supportsGitPanelRead(machine: MachineId): boolean {
	if (machine === LOCAL_MACHINE) return true;
	return linkedMachines.get(machine)?.capabilities.includes(GIT_PANEL_CAPABILITY) === true;
}

export interface BackendCallOptions extends Partial<InvokeOptions> {
	/** Macchina che deve eseguire il comando: quella del progetto. Assente = locale. */
	machine?: MachineId;
	/**
	 * Chiamata di fondo (polling): viaggia con priorita' bassa sull'host e non
	 * conta come attesa dell'utente nel chip «Macchine» (R-MI-89, R-MI-84).
	 */
	background?: boolean;
}

/** Scadenza delle letture instradate (R-MI-83, D-TM1), oltre la quale l'host chiude. */
export const READ_DEADLINE_MS = 15_000;

/** Intestazioni decise per una chiamata instradata: nessuna per i gesti, salvo la lettura. */
export interface LinkHeaderPlan {
	priority: 'background' | null;
	deadlineMs: number | null;
}

/**
 * Priorita' e scadenza di una chiamata instradata (R-MI-83, R-MI-89): i gesti
 * non mandano `x-studio-priority`, le letture hanno sempre la scadenza breve.
 * Puro, cosi' il contratto delle intestazioni si prova senza aprire iroh.
 */
export function linkHeaderPlan(command: BackendCommand, background = false): LinkHeaderPlan {
	return {
		priority: background ? 'background' : null,
		deadlineMs: commandPermission(command) === 'read' ? READ_DEADLINE_MS : null
	};
}

/** Intestazioni complete di `link_invoke`, sia per l'involucro JSON sia per i byte grezzi. */
function linkHeaders(
	command: BackendCommand,
	machine: MachineId,
	background: boolean,
	base?: HeadersInit
): Headers {
	const headers = new Headers(base);
	headers.set('x-studio-machine', machine);
	headers.set('x-studio-command', command);
	const plan = linkHeaderPlan(command, background);
	if (plan.priority !== null) headers.set('x-studio-priority', plan.priority);
	if (plan.deadlineMs !== null) headers.set('x-studio-deadline-ms', String(plan.deadlineMs));
	return headers;
}

/** Esito compatto per la riga `link` di `perf-trace.log`. */
function linkOutcome(error: unknown): string {
	if (typeof error === 'string') {
		const code = error.split(':', 1)[0].trim();
		return code ? `err ${code}` : 'err';
	}
	return error instanceof Error && error.name === 'BackendRouteError' ? 'err route' : 'err';
}

/**
 * - `local_only`: il comando appartiene alla macchina di chi guarda;
 * - `incompatible_version`: la macchina richiede un aggiornamento di Studio;
 * - `machine_unreachable`: nessun collegamento attivo con quella macchina.
 */
export type BackendRouteRefusal = 'local_only' | 'incompatible_version' | 'machine_unreachable';

export type BackendRoute =
	| { kind: 'local' }
	| { kind: 'machine'; machine: MachineId }
	| { kind: 'refused'; reason: 'local_only' };

export class BackendRouteError extends Error {
	readonly command: BackendCommand;
	readonly machine: MachineId;
	readonly reason: BackendRouteRefusal;

	constructor(command: BackendCommand, machine: MachineId, reason: BackendRouteRefusal) {
		super(`Backend command ${command} not routed to machine ${machine}: ${reason}`);
		this.name = 'BackendRouteError';
		this.command = command;
		this.machine = machine;
		this.reason = reason;
	}
}

/**
 * Testo per le superfici d'errore di un errore qualunque (S3-link-front-08,
 * contratto C5): un rifiuto di instradamento diventa una frase con il nome
 * della macchina, un codice del collegamento (R-MI-79) diventa la sua frase
 * tradotta, il resto resta il messaggio dell'errore. L'id della macchina non
 * arriva mai all'utente.
 *
 * Il rifiuto va nel registro a INFO, non sulla console come errore: o la
 * macchina e' spenta (l'utente lo vede gia' nel chip e nel popover), o il
 * comando non appartiene a quella macchina, e succede a ogni giro di polling.
 */
export function routeErrorText(error: unknown): string {
	if (error instanceof BackendRouteError) {
		// Fuori dalla finestra (test, avvio) il registro non esiste: il testo per
		// l'utente non deve dipendere da lui.
		if (typeof window !== 'undefined') {
			studioLog.info('link', `comando ${error.command} non instradato: ${error.reason} -> ${error.machine}`);
		}
		const name = linkedMachines.get(error.machine)?.name ?? error.machine;
		switch (error.reason) {
			case 'machine_unreachable': return m.machines_error_unreachable({ machine: name });
			case 'incompatible_version': return m.machines_error_incompatible({ machine: name });
			case 'local_only': return m.machines_error_local_only({ machine: name });
		}
	}
	// R-MI-79: il backend del collegamento parla per codici; qui diventano una
	// frase nella lingua attiva. Un errore sconosciuto resta il suo testo.
	return linkErrorText(error);
}

/** Decide dove gira `command` chiesto per `machine`; puro, non apre collegamenti. */
export function routeCommand(command: BackendCommand, machine: MachineId = LOCAL_MACHINE): BackendRoute {
	if (machine === LOCAL_MACHINE) return { kind: 'local' };
	switch (commandScope(command)) {
		case 'routed':
		case 'stream':
		case 'adapt':
			return { kind: 'machine', machine };
		case 'local':
			return { kind: 'refused', reason: 'local_only' };
	}
}

export async function invoke<T>(
	command: BackendCommand,
	args?: InvokeArgs,
	options?: BackendCallOptions
): Promise<T> {
	const feature = COMMAND_FEATURES[command];
	if (!feature || options?.background === true) return dispatchCommand<T>(command, args, options);
	const result = await dispatchCommand<T>(command, args, options);
	// Solo dopo la riuscita: un gesto rifiutato non e' un uso (USO-002).
	trackUsage(feature);
	return result;
}

async function dispatchCommand<T>(
	command: BackendCommand,
	args?: InvokeArgs,
	options?: BackendCallOptions
): Promise<T> {
	const machine = options?.machine ?? LOCAL_MACHINE;
	const route = routeCommand(command, machine);
	switch (route.kind) {
		case 'local':
			return tauriInvoke<T>(command, args, options?.headers === undefined ? undefined : { headers: options.headers });
		case 'machine': {
			const status = linkedMachines.get(machine);
			if (!status?.online) throw new BackendRouteError(command, machine, 'machine_unreachable');
			if (!status.compatible && !UPDATE_COMMANDS.includes(command)) {
				throw new BackendRouteError(command, machine, 'incompatible_version');
			}
			const background = options?.background === true;
			// D-TM3: ogni chiamata instradata entra nel registro. Le chiamate di
			// fondo ci stanno ma non contano come attesa dell'utente.
			const pendingId = pendingCalls.begin(machine, command, background);
			try {
				if (commandScope(command) === 'stream') {
					const { onEvent, onOutput, ...body } = (args ?? {}) as Record<string, unknown>;
					if (command === 'pty_open') {
						return await tauriInvoke<T>('link_open_pty', { machine, args: body, onOutput });
					}
					return await tauriInvoke<T>('link_open_rpc', { machine, command, args: body, onEvent });
				}
				const headers = linkHeaders(command, machine, background, options?.headers);
				// TM-1 (R-MI-82): una riga `link` per ogni chiamata instradata, con
				// macchina, comando, durata ed esito.
				const endSpan = perfSpan('link', `${machine} ${command}`);
				try {
					const raw = args instanceof ArrayBuffer || ArrayBuffer.isView(args) || Array.isArray(args);
					const result = raw
						? await tauriInvoke<T>('link_invoke', args, { headers })
						: await tauriInvoke<T>('link_invoke', {
							machine, command, args: args ?? {}, headers: Object.fromEntries(headers)
						});
					endSpan('ok');
					return result;
				} catch (error) {
					endSpan(linkOutcome(error));
					throw error;
				}
			} finally {
				pendingCalls.end(pendingId);
			}
		}
		case 'refused':
			throw new BackendRouteError(command, machine, route.reason);
	}
}
