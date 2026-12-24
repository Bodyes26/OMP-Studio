import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	splitSentences,
	isOpenCodeFence,
	isTailComplete,
	parseReveal,
	computeGhostLines,
	announcementText
} from '../src/lib/agent/reveal.ts';
import {
	RevealEngine,
	REVEAL_SETTLE_MS,
	REVEAL_UNIT_GAP_MS
} from '../src/lib/agent/revealEngine.ts';

describe('reveal: motore puro di rivelazione del testo (Gate R32 - C05)', () => {
	describe('splitSentences', () => {
		it('spezza correttamente le frasi standard', () => {
			const res = splitSentences('Ecco la prima frase. Seconda frase.');
			assert.deepEqual(res, ['Ecco la prima frase.', 'Seconda frase.']);
		});

		it('spezza su fine frase con marcatore di grassetto (sentence ends with bold)', () => {
			const res = splitSentences('Hai ragione, **molto bene!** Possiamo procedere.');
			assert.deepEqual(res, ['Hai ragione, **molto bene!**', 'Possiamo procedere.']);
		});

		it('spezza su fine frase con codice inline (sentence ends with inline code)', () => {
			const res = splitSentences('Hai ragione, vedi `foo.bar()`. Possiamo procedere.');
			assert.deepEqual(res, ['Hai ragione, vedi `foo.bar()`.', 'Possiamo procedere.']);
		});

		it('NON spezza dentro codice inline (no split inside inline code)', () => {
			const res = splitSentences('Esegui `echo "Hello! World"` per iniziare.');
			assert.deepEqual(res, ['Esegui `echo "Hello! World"` per iniziare.']);
		});

		it('NON spezza dentro marcatori di grassetto (no split inside bold)', () => {
			const res = splitSentences("Questo e' **un testo con punto. Ma continua** qui.");
			assert.deepEqual(res, ["Questo e' **un testo con punto. Ma continua** qui."]);
		});

		it('NON spezza su abbreviazioni seguite da minuscola (abbreviation followed by lowercase)', () => {
			const res1 = splitSentences('Ad es. questo non deve dividere.');
			assert.deepEqual(res1, ['Ad es. questo non deve dividere.']);

			const res2 = splitSentences("Il dott. rossi e' arrivato.");
			assert.deepEqual(res2, ["Il dott. rossi e' arrivato."]);
		});
	});

	describe('isOpenCodeFence', () => {
		it('rileva un blocco di codice non chiuso', () => {
			const text = 'Ecco il codice:\n```ts\nconst x = 1;\n';
			assert.equal(isOpenCodeFence(text), true);
		});

		it('rileva un blocco di codice chiuso', () => {
			const text = 'Ecco il codice:\n```ts\nconst x = 1;\n```\n';
			assert.equal(isOpenCodeFence(text), false);
		});
	});

	describe('tail completeness', () => {
		it('incompleto se non termina con newline durante lo streaming', () => {
			const text = 'Prima frase. Seconda fra';
			assert.equal(isTailComplete(text, false), false);
			const parsed = parseReveal(text, false);
			assert.equal(parsed.tailComplete, false);
			assert.equal(parsed.totalUnits, 2);
			assert.equal(parsed.completeUnits, 1);
		});

		it('completo se termina con newline fuori da code fence durante lo streaming', () => {
			const text = 'Prima frase. Seconda frase.\n';
			assert.equal(isTailComplete(text, false), true);
			const parsed = parseReveal(text, false);
			assert.equal(parsed.tailComplete, true);
			assert.equal(parsed.totalUnits, 2);
			assert.equal(parsed.completeUnits, 2);
		});

		it('incompleto se termina con newline ma c’è un code fence aperto', () => {
			const text = 'Ecco:\n```ts\nconst a = 1;\n';
			assert.equal(isTailComplete(text, false), false);
			const parsed = parseReveal(text, false);
			assert.equal(parsed.tailComplete, false);
			assert.equal(parsed.totalUnits, 2);
			assert.equal(parsed.completeUnits, 1); // solo il paragrafo precedente è completo
		});

		it('tutte le unità sono complete a stream finito (done = true)', () => {
			const text = 'Prima frase. Seconda fra';
			assert.equal(isTailComplete(text, true), true);
			const parsed = parseReveal(text, true);
			assert.equal(parsed.tailComplete, true);
			assert.equal(parsed.totalUnits, 2);
			assert.equal(parsed.completeUnits, 2);
		});
	});

	describe('elenchi numerati (numbered lists)', () => {
		it('suddivide gli elenchi numerati in unità con numerazione preservata', () => {
			const text = '1. Primo elemento\n2. Secondo elemento\n3. Terzo elemento';
			const parsed = parseReveal(text, true);
			assert.equal(parsed.totalUnits, 3);
			assert.equal(parsed.blocks.length, 3);
			assert.equal(parsed.blocks[0].kind, 'oli');
			assert.equal(parsed.blocks[0].num, '1');
			assert.equal(parsed.blocks[1].num, '2');
			assert.equal(parsed.blocks[2].num, '3');
			assert.equal(parsed.units[0].text, 'Primo elemento');
			assert.equal(parsed.units[1].text, 'Secondo elemento');
			assert.equal(parsed.units[2].text, 'Terzo elemento');
		});
	});

	describe('annunci per frasi', () => {
		it("annuncia solo le unita' richieste pulendo i marcatori inline", () => {
			const parsed = parseReveal('**Prima** frase. Seconda `x` frase.', true);
			assert.equal(announcementText(parsed.units, 0, 1), 'Prima frase.');
			assert.equal(announcementText(parsed.units, 1, 2), 'Seconda x frase.');
			assert.equal(announcementText(parsed.units, 0, 0), '');
		});
	});

	describe('coda di rivelazione a fine stream', () => {
		function fakeTimers() {
			let now = 0;
			let sequence = 0;
			const pending = new Map<number, { at: number; cb: () => void }>();
			return {
				timers: {
					setTimeout(cb: () => void, ms: number) {
						const id = ++sequence;
						pending.set(id, { at: now + Math.max(0, ms), cb });
						return id;
					},
					clearTimeout(handle: unknown) {
						pending.delete(handle as number);
					},
					now: () => now
				},
				advance(ms: number) {
					const target = now + ms;
					for (;;) {
						let nextId: number | null = null;
						let nextAt = Number.POSITIVE_INFINITY;
						for (const [id, item] of pending) {
							if (item.at <= target && item.at < nextAt) {
								nextId = id;
								nextAt = item.at;
							}
						}
						if (nextId === null) break;
						const item = pending.get(nextId)!;
						pending.delete(nextId);
						now = item.at;
						item.cb();
					}
					now = target;
				}
			};
		}

		it("non salta alla fine: la coda gia' completa esce a una unita' alla volta", () => {
			const clock = fakeTimers();
			const engine = new RevealEngine(clock.timers);
			engine.update('k', 'Prima frase. Seconda frase. Terza', true, 'blur');
			clock.advance(0);
			assert.equal(engine.revealedCount, 1);
			clock.advance(REVEAL_UNIT_GAP_MS);
			assert.equal(engine.revealedCount, 2);
			assert.equal(engine.settled, false);

			engine.update('k', 'Prima frase. Seconda frase. Terza frase.', false, 'blur');
			assert.equal(engine.revealedCount, 2);
			assert.equal(engine.settled, false);
			clock.advance(REVEAL_UNIT_GAP_MS);
			assert.equal(engine.revealedCount, 3);
			assert.equal(engine.settled, false);
			clock.advance(REVEAL_SETTLE_MS);
			assert.equal(engine.settled, true);
		});

		it('cancella i timer passando a stream e riprende in blur senza congelarsi', () => {
			const clock = fakeTimers();
			const engine = new RevealEngine(clock.timers);
			engine.update('k', 'Prima frase. Seconda frase.', true, 'blur');
			engine.update('k', 'Prima frase. Seconda frase.', true, 'stream');
			assert.equal(engine.settled, true);
			clock.advance(REVEAL_UNIT_GAP_MS * 3);
			assert.equal(engine.revealedCount, 0);

			engine.update('k', 'Prima frase. Seconda frase.', true, 'blur');
			assert.equal(engine.settled, false);
			clock.advance(0);
			assert.equal(engine.revealedCount, 1);
		});
	});

	describe('chat nascosta (PERF-020)', () => {
		const text = 'Una frase. Due frasi. Tre frasi. Quattro frasi. Cinque';
		function manualTimers() {
			const jobs = new Map<number, () => void>();
			let next = 1;
			return {
				jobs,
				timers: {
					setTimeout: (cb: () => void) => { jobs.set(next, cb); return next++; },
					clearTimeout: (id: unknown) => { jobs.delete(id as number); },
					now: () => 0
				}
			};
		}

		it('sospesa non lascia scatti in volo; al ritorno il testo arrivato compare intero', () => {
			const { jobs, timers } = manualTimers();
			const engine = new RevealEngine(timers);
			engine.update('k', 'Una frase. Due', true, 'blur');
			engine.suspend();
			assert.equal(jobs.size, 0);
			engine.update('k', text, true, 'blur');
			assert.equal(engine.catchUp(), 4, 'le quattro frasi chiuse sono gia\' a schermo');
			assert.equal(engine.settled, false, 'la quinta continua a rivelarsi');
			engine.update('k', `${text} frasi. Sei`, true, 'blur');
			assert.equal(jobs.size, 1);
		});

		it('conclusa mentre e\' nascosta passa subito alla resa statica', () => {
			const { jobs, timers } = manualTimers();
			const engine = new RevealEngine(timers);
			engine.update('k', text, true, 'blur');
			engine.update('k', text, false, 'blur');
			engine.suspend();
			assert.equal(engine.settled, true);
			assert.equal(engine.revealedCount, 5);
			assert.equal(jobs.size, 0);
		});
	});

	describe('ghost lines', () => {
		it('calcola le linee ghost in base ai caratteri in attesa', () => {
			const linesZero = computeGhostLines(0);
			assert.equal(linesZero.length, 1);
			assert.equal(linesZero[0].width >= 5, true);

			const linesShort = computeGhostLines(50);
			assert.equal(linesShort.length, 1);
			assert.equal(linesShort[0].width > 50 && linesShort[0].width <= 100, true);

			const linesMulti = computeGhostLines(220);
			assert.equal(linesMulti.length, 3);
			assert.equal(linesMulti[0].width, 100);
			assert.equal(linesMulti[1].width, 100);
			assert.equal(linesMulti[2].width > 0 && linesMulti[2].width <= 100, true);
		});
	});
});
