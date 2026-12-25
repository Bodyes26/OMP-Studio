// Parcheggio dei messaggi programmati, una sola istanza per finestra.
// Sopravvive al ricaricamento della vista; non viaggia sulle altre macchine.

import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { trackUsage } from '#lib/usage/track.ts';
import {
	isParkedMessage,
	nextClock,
	parseWhenToken,
	stepParked,
	usageWindow,
	limitsForModel,
	type ParkedMessage,
	type UsageWindow
} from '#lib/agent/scheduledMessage.ts';
import { quotaStore } from '#lib/stores/quota.svelte.ts';
import { scheduleStore } from '#lib/stores/schedule.svelte.ts';

const STORAGE_KEY = 'studio.scheduled-messages.v1';
const MAX_TIMER_MS = 2_147_483_647;
const BUSY_RETRY_MS = 2_000;
const ABSENT_RETRY_MS = 30_000;

export type ScheduleMode = '30m' | '2h' | 'clock' | 'reset' | 'custom';

export interface ScheduleDraft {
	mode: ScheduleMode;
	custom: string;
	clock: string;
	text: string;
	/** Token che il comando non ha saputo leggere, mostrato nel pannello. */
	invalid: string;
}

export function emptyScheduleDraft(text = ''): ScheduleDraft {
	return { mode: '30m', custom: '', clock: '', text, invalid: '' };
}

export type ParkResult = { ok: true; item: ParkedMessage } | { ok: false; error: 'empty' | 'invalid' | 'no-session' };

function whenFromDraft(draft: ScheduleDraft, nowMs: number): { kind: 'at'; dueAt: number } | { kind: 'reset' } | null {
	if (draft.mode === '30m') return { kind: 'at', dueAt: nowMs + 30 * 60_000 };
	if (draft.mode === '2h') return { kind: 'at', dueAt: nowMs + 2 * 3_600_000 };
	if (draft.mode === 'reset') return { kind: 'reset' };
	if (draft.mode === 'clock') {
		const match = /^(\d{1,2}):(\d{2})$/.exec(draft.clock.trim());
		if (!match) return null;
		const hour = Number(match[1]);
		const minute = Number(match[2]);
		if (hour > 23 || minute > 59) return null;
		return { kind: 'at', dueAt: nextClock(hour, minute, nowMs) };
	}
	const token = parseWhenToken(draft.custom.trim());
	if (!token) return null;
	if (token.kind === 'reset') return { kind: 'reset' };
	if (token.kind === 'duration') return { kind: 'at', dueAt: nowMs + token.ms };
	return { kind: 'at', dueAt: nextClock(token.hour, token.minute, nowMs) };
}

class ScheduledMessages {
	items = $state<ParkedMessage[]>([]);
	panels = $state<Record<string, ScheduleDraft>>({});
	readonly appStartedAt = Date.now();

	private started = false;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private readonly inflight = new Set<number>();
	private nextId = 1;

	start(): void {
		if (this.started || typeof window === 'undefined') return;
		this.started = true;
		this.load();
		scheduleStore.init();
		scheduleStore.onTick(() => this.pump());
		this.pump();
	}

	panel(key: string): ScheduleDraft | null {
		return this.panels[key] ?? null;
	}

	open(key: string, draft?: Partial<ScheduleDraft>): void {
		this.start();
		const current = this.panels[key] ?? emptyScheduleDraft();
		this.panels = { ...this.panels, [key]: { ...current, ...draft } };
	}

	close(key: string): void {
		if (!this.panels[key]) return;
		const next = { ...this.panels };
		delete next[key];
		this.panels = next;
	}

	forSession(sessionId: string | null | undefined): ParkedMessage[] {
		if (!sessionId) return [];
		return this.items
			.filter((item) => item.sessionId === sessionId)
			.sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.id - b.id);
	}

	park(input: {
		sessionId: string | null | undefined;
		text: string;
		draft: ScheduleDraft;
		provider: string;
		modelId: string;
		now?: number;
	}): ParkResult {
		this.start();
		const text = input.text.trim();
		if (!text) return { ok: false, error: 'empty' };
		if (!input.sessionId) return { ok: false, error: 'no-session' };
		const now = input.now ?? Date.now();
		const when = whenFromDraft(input.draft, now);
		if (!when) return { ok: false, error: 'invalid' };
		const item: ParkedMessage = {
			id: this.nextId++,
			sessionId: input.sessionId,
			text,
			createdAt: now,
			kind: when.kind,
			dueAt: when.kind === 'at' ? when.dueAt : null,
			provider: input.provider,
			modelId: input.modelId,
			missed: false,
			graceUntil: null
		};
		this.items = [...this.items, item];
		this.persist();
		this.pump();
		trackUsage('chat_schedule');
		return { ok: true, item };
	}

	cancel(sessionId: string, target: 'all' | number): number {
		const before = this.items.length;
		this.items =
			target === 'all'
				? this.items.filter((item) => item.sessionId !== sessionId)
				: this.items.filter((item) => !(item.sessionId === sessionId && item.id === target));
		const removed = before - this.items.length;
		if (removed > 0) {
			this.persist();
			this.arm();
		}
		return removed;
	}

	/** Il perso parte adesso, come «Invia ora» del banner dei task. */
	sendMissedNow(sessionId: string, id: number): void {
		this.items = this.items.map((item) =>
			item.sessionId === sessionId && item.id === id
				? { ...item, missed: false, kind: 'at', dueAt: Date.now(), graceUntil: null }
				: item
		);
		this.persist();
		this.pump();
	}

	windowForModel(provider: string | undefined, modelId: string | undefined, now = Date.now()): UsageWindow {
		if (!provider) return { exhausted: false, known: false };
		return usageWindow(limitsForModel(quotaStore.reports, provider, modelId ?? ''), now);
	}

	pump(): void {
		if (typeof window === 'undefined') return;
		const now = Date.now();
		const stepped = stepParked(this.items, now, this.appStartedAt, (item) =>
			this.windowForModel(item.provider, item.modelId, now)
		);
		if (JSON.stringify(stepped.items) !== JSON.stringify(this.items)) {
			this.items = stepped.items;
			this.persist();
		}
		for (const id of stepped.sendIds) {
			if (this.inflight.has(id)) continue;
			const item = this.items.find((candidate) => candidate.id === id);
			if (!item || item.missed) continue;
			const session = sessionRegistry.findSessionById(item.sessionId);
			if (!session || !session.isReady || session.pendingUi || session.isCompacting) continue;
			this.inflight.add(id);
			void session
				.prompt(item.text, [], 'steer')
				.then((result) => {
					this.inflight.delete(id);
					if (result === 'sent' || result === 'deferred') {
						this.items = this.items.filter((candidate) => candidate.id !== id);
						this.persist();
					}
					this.arm();
				})
				.catch(() => {
					this.inflight.delete(id);
					this.arm();
				});
		}
		this.arm();
	}

	private load(): void {
		try {
			const raw = window.localStorage.getItem(STORAGE_KEY);
			if (!raw) return;
			const parsed = JSON.parse(raw) as { nextId?: unknown; items?: unknown };
			const items = Array.isArray(parsed.items) ? parsed.items.filter(isParkedMessage) : [];
			this.items = items;
			const highest = items.reduce((max, item) => Math.max(max, item.id), 0);
			this.nextId = typeof parsed.nextId === 'number' && parsed.nextId > highest ? parsed.nextId : highest + 1;
		} catch {
			this.items = [];
		}
	}

	private persist(): void {
		if (typeof window === 'undefined') return;
		window.localStorage.setItem(
			STORAGE_KEY,
			JSON.stringify({ version: 1, nextId: this.nextId, items: this.items })
		);
	}

	private arm(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		const now = Date.now();
		let delay: number | null = null;
		for (const item of this.items) {
			if (item.missed || item.dueAt === null) continue;
			const wait = item.dueAt - now;
			const retry =
				wait <= 0
					? sessionRegistry.findSessionById(item.sessionId)?.isReady
						? BUSY_RETRY_MS
						: ABSENT_RETRY_MS
					: wait;
			delay = delay === null ? retry : Math.min(delay, retry);
		}
		if (delay === null) return;
		this.timer = setTimeout(() => this.pump(), Math.min(MAX_TIMER_MS, Math.max(0, delay)));
	}
}

export const scheduledMessages = new ScheduledMessages();
