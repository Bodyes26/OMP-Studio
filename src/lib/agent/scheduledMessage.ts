// Messaggio parcheggiato nella chat GUI (`/schedule`).
//
// omp 19.4 ha `/schedule` solo nel terminale: in rpc-ui il testo arriverebbe
// al modello. Studio lo intercetta, lo tiene qui e lo invia come turno normale
// quando scade. Non e' un task della coda: non parte un lavoro, non cambia
// macchina. Se Studio era chiuso allo scadere, il messaggio non parte da solo.

import { familyLimits, modelFamilyFor, remainingFractionOf } from '#lib/quota/resolve.ts';
import { providersMatch } from '#lib/quota/providers.ts';
import type { QuotaLimit, QuotaReport } from '#lib/stores/quota.svelte.ts';

/** Come omp: il primo invio dopo il reset non rincorre l'orologio del provider. */
export const RESET_GRACE_MS = 30_000;
/** Sotto questa residua la finestra conta come finita (non il 10% dei task). */
export const WINDOW_EXHAUSTED_FRACTION = 0.001;

const DURATION = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i;
const CLOCK = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i;

export type ScheduleWhen =
	| { kind: 'duration'; ms: number }
	| { kind: 'clock'; hour: number; minute: number }
	| { kind: 'reset' };

export type ScheduleWhenError = 'zero' | 'invalid' | 'unknown-reset';

export type ParsedSchedule =
	| { kind: 'open' }
	| { kind: 'list' }
	| { kind: 'cancel'; target: 'all' | number }
	| { kind: 'draft'; when: ScheduleWhen; text: string; token: string }
	| { kind: 'invalid'; token: string; text: string };

/** `/schedule` con il resto della riga, a capo compresi. `null` se non e' questo comando. */
export function routeScheduleSlash(raw: string): ParsedSchedule | null {
	const trimmed = raw.trim();
	const [command = ''] = trimmed.split(/\s+/);
	if (command.toLowerCase() !== '/schedule') return null;
	return parseScheduleArgument(trimmed.slice(command.length).trim());
}

/** Argomento gia' staccato dal comando. */
export function parseScheduleArgument(args: string): ParsedSchedule {
	const trimmed = args.trim();
	const split = trimmed.search(/\s/);
	const head = split === -1 ? trimmed : trimmed.slice(0, split);
	const rest = split === -1 ? '' : trimmed.slice(split).trim();
	if (!head) return { kind: 'open' };
	const lower = head.toLowerCase();
	if (lower === 'list') return { kind: 'list' };
	if (lower === 'cancel') {
		if (rest.toLowerCase() === 'all') return { kind: 'cancel', target: 'all' };
		const id = Number(rest.replace(/^#/, ''));
		if (!rest || !Number.isSafeInteger(id)) return { kind: 'invalid', token: rest || head, text: '' };
		return { kind: 'cancel', target: id };
	}
	const when = parseWhenToken(head);
	if (!when) return { kind: 'invalid', token: head, text: rest };
	return { kind: 'draft', when, text: rest, token: head };
}

/** Durata (`2h30m`), orario (`14:05`, `9pm`) o `reset`/`limit`. Un numero nudo no. */
export function parseWhenToken(token: string): ScheduleWhen | null {
	const text = token.trim().toLowerCase();
	if (!text) return null;
	if (text === 'reset' || text === 'limit') return { kind: 'reset' };
	const duration = DURATION.exec(text);
	if (duration && (duration[1] || duration[2] || duration[3] || duration[4])) {
		const ms =
			Number(duration[1] ?? 0) * 86_400_000 +
			Number(duration[2] ?? 0) * 3_600_000 +
			Number(duration[3] ?? 0) * 60_000 +
			Number(duration[4] ?? 0) * 1_000;
		if (ms <= 0) return null;
		return { kind: 'duration', ms };
	}
	const clock = CLOCK.exec(text);
	if (!clock || (clock[2] === undefined && clock[3] === undefined)) return null;
	let hour = Number(clock[1]);
	const minute = Number(clock[2] ?? 0);
	const meridiem = clock[3]?.toLowerCase();
	if (meridiem) {
		if (hour < 1 || hour > 12) return null;
		hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
	}
	if (hour > 23 || minute > 59) return null;
	return { kind: 'clock', hour, minute };
}

/** Prossima occorrenza locale. Il giorno si sposta prima dell'ora, cosi' il cambio d'ora resta quello di parete. */
export function nextClock(hour: number, minute: number, nowMs: number): number {
	const at = new Date(nowMs);
	at.setHours(hour, minute, 0, 0);
	if (at.getTime() <= nowMs) {
		at.setDate(at.getDate() + 1);
		at.setHours(hour, minute, 0, 0);
	}
	return at.getTime();
}

export function dueAtFor(when: ScheduleWhen, nowMs: number, resetAt?: number): number | ScheduleWhenError {
	if (when.kind === 'duration') {
		if (when.ms <= 0) return 'zero';
		return nowMs + when.ms;
	}
	if (when.kind === 'clock') return nextClock(when.hour, when.minute, nowMs);
	if (resetAt === undefined || resetAt <= nowMs) return 'unknown-reset';
	return resetAt + RESET_GRACE_MS;
}

export interface UsageWindow {
	/** Almeno un limite applicabile e' finito. Senza limiti noti resta false. */
	exhausted: boolean;
	known: boolean;
	/** Se finita: l'ultimo reset fra le finestre finite. Altrimenti il piu' vicino. */
	resetsAt?: number;
}

function resetOf(limit: QuotaLimit): number | undefined {
	const value = limit.window?.resetsAt ?? limit.resetsAt;
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Limiti del provider, ristretti alla famiglia del modello quando il report la distingue. */
export function limitsForModel(
	reports: readonly QuotaReport[],
	provider: string,
	modelId: string
): QuotaLimit[] {
	const family = modelFamilyFor(modelId);
	const limits: QuotaLimit[] = [];
	for (const report of reports) {
		if (!providersMatch(report.provider, provider)) continue;
		limits.push(...familyLimits(report.limits ?? [], family));
	}
	return limits;
}

export function usageWindow(limits: readonly QuotaLimit[], nowMs: number): UsageWindow {
	if (limits.length === 0) return { exhausted: false, known: false };
	let exhausted = false;
	let blocked: number | undefined;
	let soonest: number | undefined;
	for (const limit of limits) {
		const at = resetOf(limit);
		const finished =
			limit.status === 'exhausted' || remainingFractionOf(limit) <= WINDOW_EXHAUSTED_FRACTION;
		if (finished) {
			exhausted = true;
			if (at !== undefined && at > nowMs && (blocked === undefined || at > blocked)) blocked = at;
		} else if (at !== undefined && at > nowMs && (soonest === undefined || at < soonest)) {
			soonest = at;
		}
	}
	return { exhausted, known: true, resetsAt: exhausted ? blocked : soonest };
}

export interface ParkedMessage {
	id: number;
	sessionId: string;
	text: string;
	createdAt: number;
	kind: 'at' | 'reset';
	/** `at`: invio. `reset`: stima mostrata, l'invio aspetta la finestra libera piu' la grazia. */
	dueAt: number | null;
	provider: string;
	modelId: string;
	missed: boolean;
	/** Istante in cui la finestra e' risultata libera: l'invio aspetta fino a qui. */
	graceUntil: number | null;
}

export interface ParkStep {
	items: ParkedMessage[];
	/** Id da inviare adesso. Il chiamante li toglie solo se la sessione li accetta. */
	sendIds: number[];
}

/**
 * Un giro dell'orologio. Non invia nulla: segna i persi (Studio chiuso) e
 * dice quali sono dovuti. La finestra di un `reset` si rilegge a ogni giro.
 */
export function stepParked(
	items: readonly ParkedMessage[],
	nowMs: number,
	appStartedAt: number,
	windowFor: (item: ParkedMessage) => UsageWindow
): ParkStep {
	const sendIds: number[] = [];
	const next = items.map((item) => ({ ...item }));
	for (const item of next) {
		if (item.missed) continue;
		if (item.kind === 'reset') {
			if (item.graceUntil !== null && item.graceUntil < appStartedAt) {
				item.missed = true;
				item.graceUntil = null;
				continue;
			}
			const window = windowFor(item);
			// Parcheggiato prima di questo avvio e la finestra e' gia' libera:
			// il reset e' passato mentre Studio era chiuso.
			if (
				item.createdAt < appStartedAt &&
				item.graceUntil === null &&
				window.known &&
				!window.exhausted
			) {
				item.missed = true;
				continue;
			}
			if (!window.known || window.exhausted) {
				item.graceUntil = null;
				item.dueAt = window.resetsAt !== undefined ? window.resetsAt + RESET_GRACE_MS : item.dueAt;
				continue;
			}
			if (item.graceUntil === null) item.graceUntil = nowMs + RESET_GRACE_MS;
			item.dueAt = item.graceUntil;
			if (nowMs >= item.graceUntil) sendIds.push(item.id);
			continue;
		}
		if (item.dueAt === null) continue;
		if (item.dueAt < appStartedAt) {
			item.missed = true;
			continue;
		}
		if (item.dueAt <= nowMs) sendIds.push(item.id);
	}
	return { items: next, sendIds };
}

export function isParkedMessage(value: unknown): value is ParkedMessage {
	if (!value || typeof value !== 'object') return false;
	const item = value as Partial<ParkedMessage>;
	return (
		typeof item.id === 'number' &&
		Number.isSafeInteger(item.id) &&
		typeof item.sessionId === 'string' &&
		item.sessionId.length > 0 &&
		typeof item.text === 'string' &&
		typeof item.createdAt === 'number' &&
		(item.kind === 'at' || item.kind === 'reset') &&
		(item.dueAt === null || typeof item.dueAt === 'number') &&
		typeof item.provider === 'string' &&
		typeof item.modelId === 'string' &&
		typeof item.missed === 'boolean' &&
		(item.graceUntil === null || typeof item.graceUntil === 'number')
	);
}
