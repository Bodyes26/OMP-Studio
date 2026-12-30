import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { changePercent, tableView } from '../src/lib/agent/intelligent-ui/tableView.ts';

describe('tableView: regole locali senza risposta', () => {
	it('riconosce domande con ?', () => {
		assert.equal(
			tableView(
				['Domanda', 'Risposta'],
				[
					['Perché si usa la cache?', 'Per evitare ricalcoli ripetuti.'],
					['Come si svuota?', 'Con il comando di pulizia.']
				]
			),
			'questions'
		);
	});

	it('riconosce interventi con ID', () => {
		assert.equal(
			tableView(
				['ID', 'Intervento'],
				[
					['OMP-01', 'Aggiunge la vista tabella'],
					['OMP-02', 'Corregge il menu']
				]
			),
			'jobs'
		);
	});

	it('riconosce controlli con esiti misti', () => {
		assert.equal(
			tableView(
				['Controllo', 'Esito'],
				[
					['Test unitari', 'superato'],
					['Lint', 'fallito'],
					['Build', '⚠'],
					['Documentazione', 'incluso'],
					['Deploy', 'n/d']
				]
			),
			'checks'
		);
	});

	it('riconosce il confronto stretto Soluzione/Vantaggio/Limite', () => {
		assert.equal(
			tableView(
				['Soluzione', 'Vantaggio', 'Limite'],
				[
					['Cache in memoria', 'Molto veloce', 'Consuma memoria'],
					['Compressione', 'Spazio ridotto', 'Costo CPU']
				]
			),
			'comparison'
		);
	});

	it('riconosce quote Contenuto/Tabelle/Quota', () => {
		assert.equal(
			tableView(
				['Contenuto', 'Tabelle', 'Quota'],
				[
					['Testo', '12', '40%'],
					['Codice', '9', '30,5%'],
					['Log', '9', '29,5%']
				]
			),
			'shares'
		);
	});

	it('riconosce variazioni Operazione/Prima/Dopo', () => {
		assert.equal(
			tableView(
				['Operazione', 'Prima', 'Dopo'],
				[
					['Avvio', '120 ms', '90 ms'],
					['Memoria', '2,5 GB', '2,0 GB'],
					['Righe', '100', '150']
				]
			),
			'changes'
		);
	});

	it('riconosce scorciatoie Tasto/Azione', () => {
		assert.equal(
			tableView(
				['Tasto', 'Azione'],
				[
					['⌘K', 'Apri ricerca'],
					['Ctrl+S', 'Salva'],
					['?', 'Mostra aiuto'],
					['F2', 'Rinomina']
				]
			),
			'shortcuts'
		);
	});

	it('riconosce descrizioni termine/spiegazione', () => {
		assert.equal(
			tableView(
				['Termine', 'Descrizione'],
				[
					['Cache', 'Memoria temporanea usata per evitare ricalcoli'],
					['Lazy', 'Calcolo rimandato al primo utilizzo effettivo']
				]
			),
			'description'
		);
	});

	it('riconosce le stesse viste con intestazioni inglesi', () => {
		assert.equal(tableView(['Question', 'Answer'], [['Why cache?', 'Speed']]), 'questions');
		assert.equal(tableView(['ID', 'Work'], [['OMP-01', 'Table view']]), 'jobs');
		assert.equal(
			tableView(['Check', 'Result'], [['Unit tests', 'passed'], ['Lint', 'failed'], ['Build', 'skipped']]),
			'checks'
		);
		assert.equal(
			tableView(['Solution', 'Pros', 'Cons'], [['Memory cache', 'Fast', 'RAM']]),
			'comparison'
		);
		assert.equal(tableView(['Item', 'Count', 'Share'], [['Text', '2', '50%'], ['Code', '2', '50%']]), 'shares');
		assert.equal(tableView(['Operation', 'Before', 'After'], [['Boot', '120 ms', '90 ms']]), 'changes');
		assert.equal(tableView(['Key', 'Action'], [['Ctrl+C', 'Copy']]), 'shortcuts');
		assert.equal(
			tableView(['Term', 'Description'], [['Cache', 'Temporary memory used to avoid recalculations']]),
			'description'
		);
	});

	it('toglie markdown da intestazioni e celle', () => {
		assert.equal(
			tableView(['**Tasto**', '**Azione**'], [['`Ctrl+S`', '*Salva*']]),
			'shortcuts'
		);
	});

	it('resta null su tabelle dubbie o non valide', () => {
		assert.equal(tableView(['A', 'B'], [['1', '2'], ['3', '4']]), null);
		assert.equal(tableView(['File', 'Righe'], [['a.ts', '10'], ['b.ts', '20']]), null);
		assert.equal(tableView(['Domanda', 'Risposta'], [['Perché?', 'Sì'], ['Senza punto', 'No']]), null);
		assert.equal(tableView(['Simbolo', 'Azione'], [['?', 'Aiuto']]), null);
		assert.equal(tableView(['Contenuto', 'Tabelle', 'Quota'], [['Testo', '12', '120%']]), null);
		assert.equal(tableView(['Operazione', 'Prima', 'Dopo'], [['Quota', '40%', '50%']]), null);
		assert.equal(tableView(['Operazione', 'Prima', 'Dopo'], [['Tempo', '120 ms', '2 s']]), null);
		assert.equal(tableView(['ID', 'Data'], [['2026-12-30', 'Oggi']]), null);
		assert.equal(tableView(['A'], [['1']]), null);
		assert.equal(tableView(['A', 'B'], []), null);
		assert.equal(tableView(['A', 'B'], [['1'], ['2', '3']]), null);
	});
});

describe('tableView: risposta del modello e validazione strutturale', () => {
	const twoCols = [
		['x', 'Descrizione lunga che non serve'],
		['y', 'Altra descrizione']
	];
	const threeColsNumbers = [
		['a', '10', '20'],
		['b', '30', '45']
	];

	it('accetta le lettere del contratto', () => {
		assert.equal(tableView(['Voce', 'Descrizione'], twoCols, 'D'), 'description');
		assert.equal(tableView(['ID', 'Intervento'], [['OMP-01', 'Fatto']], 'L'), 'jobs');
		assert.equal(tableView(['Soluzione', 'Vantaggio', 'Limite'], [['A', 'B', 'C']], 'C'), 'comparison');
		assert.equal(tableView(['Controllo', 'Esito'], [['Test', 'ok']], 'E'), 'checks');
		assert.equal(tableView(['Tasto', 'Azione'], [['Ctrl+S', 'Salva']], 'K'), 'shortcuts');
		assert.equal(tableView(['Voce', 'Prima', 'Dopo'], [['Tempo', '120 ms', '90 ms']], 'V'), 'changes');
		assert.equal(tableView(['Voce', 'Descrizione'], twoCols, 'G'), 'grid');
	});

	it('accetta anche i nomi completi delle viste e la punteggiatura', () => {
		assert.equal(tableView(['A', 'B'], twoCols, 'questions'), 'questions');
		assert.equal(tableView(['A', 'B'], twoCols, 'description'), 'description');
		assert.equal(tableView(['A', 'B'], twoCols, 'shortcuts'), 'shortcuts');
		assert.equal(tableView(['Voce', 'Conteggio', 'Quota'], [['A', '1', '50%']], 'shares'), 'shares');
		assert.equal(tableView(['A', 'B', 'C'], [['a', 'b', 'c']], 'comparison'), 'comparison');
		assert.equal(tableView(['Voce', 'Prima', 'Dopo'], [['A', '1', '2']], 'V.'), 'changes');
		assert.equal(tableView(['ID', 'Intervento'], [['OMP-01', 'Fatto']], 'L - lavori'), 'jobs');
	});

	it('ripiega su grid quando la forma non è compatibile', () => {
		assert.equal(tableView(['A', 'B', 'C'], twoCols.map(([_a, b]) => ['x', b, 'z']), 'D'), 'grid');
		assert.equal(tableView(['A', 'B', 'C'], [['1', '2', '3']], 'K'), 'grid');
		assert.equal(tableView(['A', 'B'], [['1', '2']], 'V'), 'grid');
		assert.equal(tableView(['A', 'B'], [['1', '2']], 'shares'), 'grid');
		assert.equal(tableView(['A', 'B', 'C'], [['1', '2']], 'E'), 'grid');
	});

	it('rifiuta variazioni su percentuali o valori non confrontabili', () => {
		assert.equal(tableView(['Voce', 'Prima', 'Dopo'], [['A', '40%', '50%']], 'V'), 'grid');
		assert.equal(tableView(['Voce', 'Prima', 'Dopo'], [['A', '120 ms', '2 s']], 'V'), 'grid');
		assert.equal(tableView(['Voce', 'Prima', 'Dopo'], [['A', 'testo', '2']], 'V'), 'grid');
	});

	it('rifiuta quote con conteggi o percentuali non validi', () => {
		assert.equal(tableView(['Voce', 'Conteggio', 'Quota'], [['A', 'molti', '50%']], 'shares'), 'grid');
		assert.equal(tableView(['Voce', 'Conteggio', 'Quota'], [['A', '1', '150%']], 'shares'), 'grid');
	});

	it('grid sempre grid e risposta sconosciuta o vuota diventa grid', () => {
		assert.equal(tableView(['A', 'B'], [['1', '2']], 'G'), 'grid');
		assert.equal(tableView(['A', 'B'], [['1', '2']], 'griglia'), 'grid');
		assert.equal(tableView(['A', 'B'], [['1', '2']], 'X'), 'grid');
		assert.equal(tableView(['A', 'B'], [['1', '2']], ''), 'grid');
	});

	it('con risposta ma tabella malformata restituisce grid', () => {
		assert.equal(tableView(['A', 'B'], [], 'D'), 'grid');
		assert.equal(tableView(['A', 'B'], [['1']], 'D'), 'grid');
		assert.equal(tableView([], [], 'G'), 'grid');
	});
});

describe('changePercent', () => {
	it('calcola variazioni su valori comparabili', () => {
		assert.equal(changePercent('100', '150'), 50);
		assert.equal(changePercent('150', '100'), -33.3);
		assert.equal(changePercent('120 ms', '90 ms'), -25);
		assert.equal(changePercent('1,5 s', '3 s'), 100);
		assert.equal(changePercent('2,5 GB', '2,0 GB'), -20);
		assert.equal(changePercent('100', '110'), 10);
		assert.equal(changePercent('10', '10'), 0);
		assert.equal(changePercent('-100', '-50'), 50);
		assert.equal(changePercent('**100** ms', '150 ms'), 50);
		assert.equal(changePercent('100MS', '150 ms'), 50);
	});

	it('restituisce null per unità diverse, percentuali, base zero o valori non numerici', () => {
		assert.equal(changePercent('100 ms', '100 s'), null);
		assert.equal(changePercent('40%', '50%'), null);
		assert.equal(changePercent('40%', '50'), null);
		assert.equal(changePercent('0', '5'), null);
		assert.equal(changePercent('0 ms', '5 ms'), null);
		assert.equal(changePercent('abc', '5'), null);
		assert.equal(changePercent('10', 'circa 20'), null);
		assert.equal(changePercent('', '10'), null);
	});
});
