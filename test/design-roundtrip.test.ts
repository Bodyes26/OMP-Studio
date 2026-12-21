// Studio Design (SD-002): cosa sopravvive al giro HTML -> PaperDocument -> HTML
// con il nucleo di OpenPaper non modificato (vendor/openpaper-core).
//
// Fixture copiate da OMP-Studio/proto/ (cartella locale, ignorata da Git):
// - ask-studio-v5d.html: il file della 5D come scritto dall'agente (guscio + script);
// - ask-studio-v5d.questionario.html: lo stesso file dopo l'esecuzione dello script,
//   in vista «Questionario» (DOM catturato con WebKit il 2026-12-21);
// - anelli-stato.html, button-variants.html: prototipi senza e con script.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { roundTrip } from '../src/lib/design/roundtrip.ts';
import { importPrototype, newDesign, frameDocumentHtml } from '../src/lib/design/document.ts';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', 'design', name), 'utf8');
const size = { width: 1365, height: 768 };

describe('Studio Design: ritorno HTML della 5D e di altri prototipi', () => {
	it('il file della 5D senza script si riduce al guscio: tutto cio\' che disegna lo script manca', () => {
		const r = roundTrip(fixture('ask-studio-v5d.html'), { name: '5D', ...size });
		assert.equal(r.source.scripts, 1);
		assert.ok(r.source.scriptBytes > 25_000, 'la 5D disegna quasi tutto da script');
		assert.equal(r.exported.scripts, 0);
		// Solo i testi del guscio statico: nessuna domanda della 5D.
		assert.deepEqual(r.missingTexts, []);
		assert.ok(!r.exportedHtml.includes('Come organizziamo la barra laterale?'));
		assert.ok(r.source.elements < 20);
	});

	it('la 5D renderizzata conserva testi, struttura e token; perde controlli, stati e script', () => {
		const r = roundTrip(fixture('ask-studio-v5d.questionario.html'), { name: '5D', ...size });
		// Testi: si perdono solo le <option> non scelte del selettore del tema.
		assert.deepEqual(r.missingTexts.sort(), ['Alabaster', 'Aurora']);
		for (const text of ['Come organizziamo la barra laterale?', 'Consigliata', 'Chiedi chiarimenti', 'Aggiungi nota o immagine', 'Vai a 3 · Sessioni', 'Riepilogo']) {
			assert.ok(r.exportedHtml.includes(text), `testo perso: ${text}`);
		}
		// Ogni elemento diventa un <div> (o resta <svg>): niente controlli nativi.
		assert.ok(r.source.controls >= 20);
		assert.equal(r.exported.controls, 0);
		assert.deepEqual(Object.keys(r.exported.byTag).sort(), ['div', 'svg']);
		// Stati ARIA, agganci data-* e regole con stati (:hover, :focus) non arrivano.
		assert.ok(r.source.ariaStates > 0 && r.source.dataHooks > 0 && r.source.css.stateRules > 0);
		assert.equal(r.exported.ariaStates, 0);
		assert.equal(r.exported.dataHooks, 0);
		assert.equal(r.exported.css.stateRules, 0);
		assert.equal(r.exported.css.conditionalBlocks, 0, '@media e @container si perdono');
		// I token di :root restano token: i livelli usano ancora var(--...).
		assert.ok(r.source.css.customProperties > 30);
		assert.ok(r.exported.css.varUses > 100, `var() conservati: ${r.exported.css.varUses}`);
		assert.ok(r.exportedHtml.includes('var(--bg-raised)'));
		// Le animazioni restano: i @keyframes passano al documento.
		assert.equal(r.keyframes.length, r.source.css.keyframes);
		assert.deepEqual(r.warnings, []);
	});

	it('la tavola importata prende lo sfondo di <body> e i token di :root (adattamenti di Studio, non del nucleo)', () => {
		const { doc, artboardId, tokensDefined } = importPrototype(newDesign('5D'), fixture('ask-studio-v5d.questionario.html'), { name: '5D', ...size });
		assert.equal(doc.nodes[artboardId]!.styles.background, 'var(--bg-sunken)');
		assert.ok(tokensDefined.includes('--bg-sunken') && tokensDefined.includes('--radius-2xl'));
		assert.equal(doc.tokens.find((t) => t.name === 'bg-sunken')?.value, 'oklch(.155 0 0)');
		// Ombre e color-mix non sono tipi di token di OpenPaper: restano risolti nei livelli.
		assert.ok(!tokensDefined.includes('--shadow-raise'));
		const page = frameDocumentHtml(doc, artboardId);
		assert.ok(page.includes(`data-op-id="${artboardId}"`));
		assert.ok(page.includes('--bg-sunken:oklch(.155 0 0)'), 'la tela definisce i token sul mondo');
		assert.ok(!/<script/i.test(page), 'la tela non esegue script');
	});

	it('anelli di stato: testi interi, ma il contenuto di ::before/::after sparisce', () => {
		const r = roundTrip(fixture('anelli-stato.html'), { name: 'Anelli', ...size });
		assert.deepEqual(r.missingTexts, []);
		assert.equal(r.source.css.pseudoElementRules, 3);
		assert.equal(r.exported.css.pseudoElementRules, 0);
	});

	it('varianti dei pulsanti: gestori onclick e :hover non sopravvivono', () => {
		const r = roundTrip(fixture('button-variants.html'), { name: 'Pulsanti', ...size });
		assert.equal(r.source.inlineHandlers, 4);
		assert.equal(r.exported.inlineHandlers, 0);
		assert.ok(r.source.css.stateRules > 0);
		assert.equal(r.exported.css.stateRules, 0);
		assert.deepEqual(r.missingTexts, []);
	});
});
