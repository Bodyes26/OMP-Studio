/**
 * Comandi locali del composer: interpretazione deterministica di modalita',
 * opzioni, programmazione e direttive di riscrittura senza chiamare modelli.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	extractTaskOptions,
	parsePromptIntent,
	parseRewriteDirective,
	promptSignals,
	shouldCheckPrompt
} from '../src/lib/agent/promptIntent.ts';

describe('Composer: comandi locali del task', () => {
	it('riconosce «Salva come task» solo ancorato e non in una spiegazione', () => {
		const lonely = parsePromptIntent('Salva come task');
		assert.equal(lonely.kind, 'task');
		assert.equal(lonely.command, true);
		assert.equal(lonely.body, '');

		const quoted = parsePromptIntent('Spiegami come funziona il comando Salva come task');
		assert.equal(quoted.kind, 'none');
		assert.equal(quoted.command, false);

		const explanation = parsePromptIntent('Salva come task non funziona');
		assert.equal(explanation.kind, 'none');
	});

	it('interpreta insieme modello, ragionamento e ricerca preservando la richiesta', () => {
		const parsed = parsePromptIntent(
			'Salva come task, usa Opus con ragionamento alto, fai una ricerca online sulle alternative a Monaco'
		);
		assert.equal(parsed.kind, 'task');
		assert.equal(parsed.seed.model, 'Opus');
		assert.equal(parsed.seed.thinking, 'high');
		assert.equal(parsed.seed.research, true);
		assert.equal(parsed.body, 'fai una ricerca online sulle alternative a Monaco');
		assert.equal(parsed.seed.text, parsed.body);
	});

	it('conserva la richiesta operativa completa nel task dettato', () => {
		const parsed = parsePromptIntent('Salvami un task per domani per correggere il login');
		assert.equal(parsed.kind, 'task');
		assert.equal(parsed.body, 'per domani per correggere il login');
	});

	it('estrae il ramo nominato e riconosce un nuovo ramo', () => {
		assert.equal(extractTaskOptions('lavora sul ramo feature/login').branch, 'feature/login');
		assert.equal(extractTaskOptions('su un nuovo ramo').branch, 'new');
		assert.equal(extractTaskOptions('su un ramo qualsiasi').branch, undefined);
		const withBranch = parsePromptIntent(
			'Salva come task, lavora sul ramo feature/login e correggi il bug'
		);
		assert.equal(withBranch.seed.branch, 'feature/login');
		assert.equal(withBranch.body, 'correggi il bug');
	});
});

describe('Composer: programmazione al reset', () => {
	it('riconosce il comando e isola il corpo da programmare', () => {
		const parsed = parsePromptIntent("Programma l'invio al reset, riprendi il lavoro sul composer");
		assert.equal(parsed.kind, 'schedule');
		assert.equal(parsed.command, true);
		assert.equal(parsed.body, 'riprendi il lavoro sul composer');
		assert.deepEqual(parsed.schedule, { when: 'reset', body: 'riprendi il lavoro sul composer' });
	});

	it('non interpreta il riferimento al reset dentro una frase normale', () => {
		const parsed = parsePromptIntent('ripassisci il messaggio sul bug del reset');
		assert.equal(parsed.kind, 'none');
	});
});

describe('Composer: attivazione del controllo intelligente', () => {
	it('breve e senza segnali non merita il controllo', () => {
		assert.deepEqual(promptSignals('sì, procedi'), []);
		assert.equal(shouldCheckPrompt('sì, procedi'), false);
	});

	it('un comando breve o un dettato lungo attivano il controllo', () => {
		assert.equal(shouldCheckPrompt('Task al reset con Opus'), true);
		const long = 'Allora, praticamente vorrei che quando stringo la finestra il player non perda il punto dove sono arrivato, '.repeat(2);
		assert.equal(shouldCheckPrompt(long), true);
	});
});

describe('Composer: direttive di riscrittura', () => {
	it('gli esempi CMP-052 scelgono A, C o il bypass', () => {
		assert.deepEqual(parseRewriteDirective('ripulisci soltanto'), {
			kind: 'level',
			level: 'A',
			body: '',
			matched: 'ripulisci soltanto'
		});
		const improveMax = parseRewriteDirective('Migliora al massimo');
		assert.equal(improveMax?.kind, 'level');
		assert.equal(improveMax.kind === 'level' ? improveMax.level : null, 'C');
		assert.equal(parseRewriteDirective('manda così')?.kind, 'bypass');
	});

	it('una richiesta normale che inizia con «migliora» non viene rubata', () => {
		assert.equal(parseRewriteDirective('Migliora il login'), null);
		assert.equal(parseRewriteDirective('Ripulisci il file di configurazione'), null);
	});
});
