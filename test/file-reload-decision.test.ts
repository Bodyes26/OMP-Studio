import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFileReadFailure, decideFileReload } from '../src/lib/editor/fileReloadDecision.ts';
import { MTIME_GRANULARITY_MS, previewFileChanged } from '../src/lib/prototype/focusReload.ts';

test('EXT-011: baseline uguale al contenuto su disco -> ignora', () => {
	// Caso file pulito: baseline e disco identici
	const resClean = decideFileReload({
		diskContent: 'const a = 1;\n',
		baselineContent: 'const a = 1;\n',
		currentContent: 'const a = 1;\n'
	});
	assert.deepEqual(resClean, { action: 'ignore' });

	// Caso file con modifiche locali non salvate, ma il disco non e' cambiato rispetto alla baseline
	// (es. evento di filesystem ritardato o tocco di mtime senza modifiche di contenuto)
	const resDirty = decideFileReload({
		diskContent: 'baseline',
		baselineContent: 'baseline',
		currentContent: 'baseline con modifiche'
	});
	assert.deepEqual(resDirty, { action: 'ignore' });
});

test('EXT-011: file pulito con disco modificato -> ricarica automatica', () => {
	const res = decideFileReload({
		diskContent: 'nuovo testo dal blocco note\n',
		baselineContent: 'vecchio testo\n',
		currentContent: 'vecchio testo\n'
	});
	assert.deepEqual(res, {
		action: 'reload',
		content: 'nuovo testo dal blocco note\n'
	});
});

test('EXT-011: file sporco con disco modificato -> conflitto e avviso', () => {
	const res = decideFileReload({
		diskContent: 'modifica esterna su disco',
		baselineContent: 'testo originale',
		currentContent: 'modifica locale non salvata'
	});
	assert.deepEqual(res, {
		action: 'conflict',
		diskContent: 'modifica esterna su disco'
	});
});

test('EXT-011: file sporco ma contenuto su disco identico alle modifiche locali -> ricarica/allinea', () => {
	const res = decideFileReload({
		diskContent: 'stesso testo',
		baselineContent: 'testo precedente',
		currentContent: 'stesso testo'
	});
	assert.deepEqual(res, {
		action: 'reload',
		content: 'stesso testo'
	});
});

test('EXT-011: file cancellato sul disco -> stato deleted', () => {
	// File pulito cancellato
	const resClean = decideFileReload({
		diskContent: null,
		baselineContent: 'testo',
		currentContent: 'testo'
	});
	assert.deepEqual(resClean, { action: 'deleted' });

	// File sporco cancellato
	const resDirty = decideFileReload({
		diskContent: null,
		baselineContent: 'testo',
		currentContent: 'testo modificato'
	});
	assert.deepEqual(resDirty, { action: 'deleted' });
});

test('EXT-011: attivazione tab in cache / rientro su progetto con disco modificato', () => {
	// File in cache rimasto pulito: il disco e' stato modificato mentre il progetto/tab non era attivo
	const resClean = decideFileReload({
		diskContent: 'aggiornato da git pull mentre ero su un altro progetto',
		baselineContent: 'vecchia versione in cache',
		currentContent: 'vecchia versione in cache'
	});
	assert.deepEqual(resClean, {
		action: 'reload',
		content: 'aggiornato da git pull mentre ero su un altro progetto'
	});

	// File in cache con modifiche non salvate: il disco e' stato modificato esternamente nel frattempo
	const resDirty = decideFileReload({
		diskContent: 'aggiornato esternamente',
		baselineContent: 'baseline originale',
		currentContent: 'modifiche locali non salvate'
	});
	assert.deepEqual(resDirty, {
		action: 'conflict',
		diskContent: 'aggiornato esternamente'
	});
});

test("EXT-011 / F11-E3: solo il file inesistente e' \"cancellato\", gli altri errori non si possono verificare", () => {
	// Un file mancante arriva come ENOENT con il codice del sistema, su ogni lingua.
	assert.equal(classifyFileReadFailure('No such file or directory (os error 2)'), 'missing');
	assert.equal(classifyFileReadFailure(new Error('Impossibile trovare il file specificato. (os error 2)')), 'missing');
	assert.equal(classifyFileReadFailure('File non trovato'), 'missing');
	assert.equal(classifyFileReadFailure('The file does not exist'), 'missing');

	// Macchina spenta, collegamento caduto, file bloccato o percorso rifiutato:
	// non e' una cancellazione e non si puo' verificare.
	assert.equal(classifyFileReadFailure('link_not_responding'), 'unreachable');
	assert.equal(classifyFileReadFailure(new Error('Permission denied (os error 13)')), 'unreachable');
	assert.equal(classifyFileReadFailure('path_outside_roots:path'), 'unreachable');
	assert.equal(classifyFileReadFailure(''), 'unreachable');

	// La decisione non marca «cancellato» ne' apre un conflitto vuoto quando
	// la lettura non ha potuto dire se il file c'e' ancora (EXT-011, F11-E3).
	assert.deepEqual(
		decideFileReload({ diskContent: null, readFailure: 'unreachable', baselineContent: 'testo', currentContent: 'testo' }),
		{ action: 'unverified' }
	);
	assert.deepEqual(
		decideFileReload({
			diskContent: null,
			readFailure: 'unreachable',
			baselineContent: 'testo',
			currentContent: 'modifiche non salvate'
		}),
		{ action: 'unverified' },
		'senza verifica non si propone un conflitto con un disco vuoto'
	);
	// Il file davvero inesistente resta «cancellato», anche con il motivo esplicito.
	assert.deepEqual(
		decideFileReload({ diskContent: null, readFailure: 'missing', baselineContent: 'testo', currentContent: 'testo' }),
		{ action: 'deleted' }
	);
});

test('PERF-012/PF-P6: al fuoco l\'anteprima rilegge solo se mtime o dimensione cambiano', () => {
	// Stessa impronta: nessuna lettura del contenuto (su una macchina remota
	// vorrebbe dire trasferire il file a ogni passaggio di finestra).
	const later = 1000 + MTIME_GRANULARITY_MS + 1;
	assert.equal(
		previewFileChanged({ exists: true, modified: 1000, size: 42 }, { exists: true, modified: 1000, size: 42 }, later),
		false
	);
	// Modifica recente (dentro la grana dell'mtime): stessa stampa ma si rilegge.
	assert.equal(
		previewFileChanged({ exists: true, modified: 1000, size: 42 }, { exists: true, modified: 1000, size: 42 }, 1500),
		true
	);
	// Tocco del file (mtime nuovo) o contenuto diverso della stessa dimensione.
	assert.equal(
		previewFileChanged({ exists: true, modified: 1000, size: 42 }, { exists: true, modified: 1001, size: 42 }),
		true
	);
	assert.equal(
		previewFileChanged({ exists: true, modified: 1000, size: 42 }, { exists: true, modified: 1000, size: 43 }),
		true
	);
	// File sparito, oppure impronta mai letta: si rilegge.
	assert.equal(previewFileChanged({ exists: true, modified: 1, size: 1 }, { exists: false, modified: 0, size: 0 }), true);
	assert.equal(previewFileChanged(null, { exists: true, modified: 1, size: 1 }), true);
	assert.equal(previewFileChanged({ exists: true, modified: 1, size: 1 }, null), true);
});
