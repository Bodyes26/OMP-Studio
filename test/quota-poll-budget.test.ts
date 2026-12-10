/**
 * Budget dei processi di quota (PERF-014, PF-015 parte TS).
 *
 * A riposo — finestra visibile ma senza fuoco — un'ora di quiete deve fare al
 * massimo 12 giri del poller, cioe' 12 coppie di letture
 * (`usage_snapshot` + `usage_reset_list`). Il poller e' quello vero
 * (`createAdaptivePoller`), con le cadenze che usa lo store: se qualcuno le
 * accorcia, questo test lo dice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./session-svelte-loader.mjs', import.meta.url);

// Import dinamici per necessita': il compilatore delle rune va registrato
// prima, un import statico lo precederebbe e `.svelte.ts` non si caricherebbe.
const { createAdaptivePoller } = await import('../src/lib/utils/windowActivity.svelte.ts');
const { QUOTA_POLL_MS, QUOTA_IDLE_POLL_MS, QUOTA_QUIET_AFTER_MS } = await import('../src/lib/quota/pollBudget.ts');

const HOUR_MS = 3_600_000;

function installWindow(documentStub: Record<string, unknown>): () => void {
	const target = globalThis as unknown as Record<string, unknown>;
	const previousWindow = target.window;
	const previousDocument = target.document;
	const noop = () => {};
	const windowStub = {
		setTimeout: (handler: () => void, delay?: number) => setTimeout(handler, delay),
		clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
		addEventListener: noop,
		removeEventListener: noop
	};
	target.window = windowStub;
	target.document = { addEventListener: noop, removeEventListener: noop, visibilityState: 'visible', hasFocus: () => false, ...documentStub };
	return () => {
		target.window = previousWindow;
		target.document = previousDocument;
	};
}

test('un ora a riposo fa dodici giri di quota, cioe dodici coppie di omp usage', (t) => {
	const restore = installWindow({});
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
	let ticks = 0;
	let lastTick = 0;
	try {
		const poller = createAdaptivePoller({
			focusedIntervalMs: QUOTA_POLL_MS,
			unfocusedIntervalMs: QUOTA_IDLE_POLL_MS,
			cooldownMs: 5_000,
			action: () => {
				ticks += 1;
				lastTick = Date.now();
			}
		});
		// Un tick per cadenza: i timer riprogrammati dall'azione nascono dentro
		// l'avanzamento e non vengono eseguiti dallo stesso `tick` (Node).
		for (let elapsed = 0; elapsed < HOUR_MS; elapsed += QUOTA_IDLE_POLL_MS) {
			t.mock.timers.tick(QUOTA_IDLE_POLL_MS);
		}
		poller.destroy();

		const pairs = ticks; // un giro = usage_snapshot + usage_reset_list
		assert.ok(pairs <= 12, `a riposo un'ora fa ${pairs} giri, il budget e' 12`);
		assert.ok(pairs >= 11, `il poll a riposo non deve fermarsi: ${pairs} giri`);
		// L'ultimo giro cade entro la cadenza dell'ora, non subito dopo l'avvio.
		assert.ok(HOUR_MS - lastTick <= QUOTA_IDLE_POLL_MS, `ultimo giro a ${lastTick} ms`);
	} finally {
		t.mock.timers.reset();
		restore();
	}
});

test('a fuoco il poll resta a 90 secondi e non bagna la cache del backend', (t) => {
	const restore = installWindow({ hasFocus: () => true });
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
	let ticks = 0;
	try {
		const poller = createAdaptivePoller({
			focusedIntervalMs: QUOTA_POLL_MS,
			unfocusedIntervalMs: QUOTA_IDLE_POLL_MS,
			cooldownMs: 5_000,
			action: () => {
				ticks += 1;
			}
		});
		// Tre minuti a fuoco: due giri (90 s e 180 s), esattamente la cadenza
		// del TTL della cache. Il terzo cadrebbe a 270 s.
		t.mock.timers.tick(QUOTA_POLL_MS);
		t.mock.timers.tick(QUOTA_POLL_MS);
		poller.destroy();
		assert.equal(ticks, 2);
	} finally {
		t.mock.timers.reset();
		restore();
	}
});

test('a fuoco ma non usata un ora resta entro 12 coppie, contando i veri miss', (t) => {
	// Perlomeno il fuoco non e' attivita': dopo `QUOTA_QUIET_AFTER_MS` senza
	// gesti il poller scende al ritmo di riposo. Il budget si conta sui miss
	// della cache (ogni giro a 5 minuti e' oltre il TTL di 90 s), non sui tick.
	const restore = installWindow({ hasFocus: () => true });
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
	const ttlMs = 90_000;
	let pairs = 0;
	let lastSpawnAt: number | null = null;
	const sessionStart = Date.now();
	try {
		const poller = createAdaptivePoller({
			focusedIntervalMs: QUOTA_POLL_MS,
			unfocusedIntervalMs: QUOTA_IDLE_POLL_MS,
			quietIntervalMs: QUOTA_IDLE_POLL_MS,
			isQuiet: () => Date.now() - sessionStart >= QUOTA_QUIET_AFTER_MS,
			cooldownMs: 5_000,
			action: () => {
				const now = Date.now();
				if (lastSpawnAt === null || now - lastSpawnAt >= ttlMs) {
					// Cache scaduta: il giro spawna davvero un `omp usage`.
					pairs += 1;
					lastSpawnAt = now;
				}
			}
		});
		// Un'ora avanzata a passi di 90 s (il ritmo minimo possibile).
		for (let elapsed = 0; elapsed < 3_600_000; elapsed += QUOTA_POLL_MS) {
			t.mock.timers.tick(QUOTA_POLL_MS);
		}
		poller.destroy();
		assert.ok(pairs <= 12, `a fuoco e inattiva un'ora fa ${pairs} coppie, il budget e' 12`);
	} finally {
		t.mock.timers.reset();
		restore();
	}
});
