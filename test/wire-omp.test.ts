import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	StreamBatcher,
	type DeltaBatchItem
} from '../src/lib/agent/wire.ts';
import {
	STUDIO_SLASH_COMMANDS,
	mergeCommands
} from '../src/lib/agent/commands.ts';
import { formatTokens } from '../src/lib/utils/format.ts';

describe('Wire OMP e comandi', () => {
	describe('Comandi slash e cataloghi', () => {
		it('il catalogo STUDIO_SLASH_COMMANDS contiene i comandi essenziali', () => {
			const names = STUDIO_SLASH_COMMANDS.map((c) => c.name);
			assert.ok(names.includes('new'));
			assert.ok(names.includes('resume'));
			assert.ok(names.includes('compact'));
			assert.ok(names.includes('thinking'));
			assert.ok(names.includes('model'));
			assert.ok(names.includes('role'));
		});

		describe('mergeCommands', () => {
			it('dà precedenza ai comandi nativi di Studio su quelli di OMP', () => {
				const ompCmds = [
					{ name: 'new', description: 'OMP version', source: 'omp' },
					{ name: 'custom_tool', description: 'Tool extra', source: 'omp' }
				];
				const merged = mergeCommands(STUDIO_SLASH_COMMANDS, ompCmds);
				const newCmd = merged.find((c) => c.name === 'new');
				assert.equal(newCmd?.source, 'studio');
				const customCmd = merged.find((c) => c.name === 'custom_tool');
				assert.ok(customCmd);
				assert.equal(customCmd.source, 'omp');
			});

			it('ripulisce i prefissi skill: e imposta source: skill', () => {
				const ompCmds = [
					{ name: 'skill:review', description: 'Review skill' }
				];
				const merged = mergeCommands(STUDIO_SLASH_COMMANDS, ompCmds);
				const skillCmd = merged.find((c) => c.name === 'review');
				assert.ok(skillCmd);
				assert.equal(skillCmd.source, 'skill');
				assert.ok(skillCmd.aliases?.includes('skill:review'));
			});
		});
	});

	describe('Formattazione token (formatTokens)', () => {
		it('formatta numeri piccoli come stringa', () => {
			assert.equal(formatTokens(0), '0');
			assert.equal(formatTokens(450), '450');
			assert.equal(formatTokens(999), '999');
		});

		it('formatta migliaia con suffisso k', () => {
			assert.equal(formatTokens(1000), '1.0k');
			assert.equal(formatTokens(28877), '28.9k');
			assert.equal(formatTokens(25092), '25.1k');
		});

		it('formatta milioni con suffisso M', () => {
			assert.equal(formatTokens(1000000), '1.0M');
			assert.equal(formatTokens(2500000), '2.5M');
		});

		it('gestisce valori null o undefined', () => {
			assert.equal(formatTokens(undefined), '0');
		});
	});

	describe('StreamBatcher e classificazione delta', () => {
		it('raggruppa delta consecutivi con la stessa chiave', () => {
			const flushed: DeltaBatchItem[][] = [];
			let rafCb: (() => void) | null = null;
			Reflect.set(globalThis, 'window', {
				requestAnimationFrame: (cb: () => void) => {
					rafCb = cb;
					return 1;
				},
				setTimeout: () => 1,
				clearTimeout: () => {},
				cancelAnimationFrame: () => {}
			});
			try {
				const batcher = new StreamBatcher((items) => flushed.push(items), 100);
				batcher.push('text', 0, 'Ciao ');
				batcher.push('text', 0, 'mondo');
				assert.equal(flushed.length, 0);
				rafCb?.();
				assert.equal(flushed.length, 1);
				assert.equal(flushed[0].length, 1);
				assert.equal(flushed[0][0].kind, 'text');
				assert.equal(flushed[0][0].contentIndex, 0);
				assert.equal(flushed[0][0].delta, 'Ciao mondo');
			} finally {
				Reflect.deleteProperty(globalThis, 'window');
			}
		});

		it('distingue indici e tipologie diverse nello stesso ciclo di batch', () => {
			const flushed: DeltaBatchItem[][] = [];
			let rafCb: (() => void) | null = null;
			Reflect.set(globalThis, 'window', {
				requestAnimationFrame: (cb: () => void) => {
					rafCb = cb;
					return 1;
				},
				setTimeout: () => 1,
				clearTimeout: () => {},
				cancelAnimationFrame: () => {}
			});
			try {
				const batcher = new StreamBatcher((items) => flushed.push(items), 1000);
				batcher.push('thinking', 0, 'Sto pensando...');
				batcher.push('text', 1, 'Risposta parziale');
				rafCb?.();
				assert.equal(flushed.length, 1);
				assert.equal(flushed[0].length, 2);
				assert.equal(flushed[0][0].kind, 'thinking');
				assert.equal(flushed[0][0].contentIndex, 0);
				assert.equal(flushed[0][1].kind, 'text');
				assert.equal(flushed[0][1].contentIndex, 1);
			} finally {
				Reflect.deleteProperty(globalThis, 'window');
			}
		});

		it('a chat nascosta accumula e al ritorno a schermo consegna subito (PERF-020)', () => {
			const flushed: DeltaBatchItem[][] = [];
			const frames: Array<() => void> = [];
			const timers: Array<{ cb: () => void; ms: number }> = [];
			Reflect.set(globalThis, 'window', {
				requestAnimationFrame: (cb: () => void) => frames.push(cb),
				setTimeout: (cb: () => void, ms: number) => timers.push({ cb, ms }),
				clearTimeout: () => {},
				cancelAnimationFrame: () => {}
			});
			try {
				const batcher = new StreamBatcher((items) => flushed.push(items));
				batcher.setBackground(true);
				for (const piece of ['uno ', 'due ', 'tre ']) batcher.push('text', 0, piece);
				assert.equal(frames.length, 0, 'nessun frame richiesto');
				assert.deepEqual(timers.map((t) => t.ms), [StreamBatcher.BACKGROUND_FLUSH_MS]);
				assert.equal(flushed.length, 0);
				batcher.setBackground(false);
				assert.equal(flushed[0][0].delta, 'uno due tre ');
				batcher.push('text', 0, 'quattro');
				assert.equal(frames.length, 1, 'a schermo si torna al ritmo dei frame');
			} finally {
				Reflect.deleteProperty(globalThis, 'window');
			}
		});
	});
});
