import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	browserStepText,
	browserTurnPath,
	joinBrowserCells,
	repeatRequest,
	reportRequest,
	safeUrl,
	shotForStep,
	type BrowserPathEntry
} from '../src/lib/agent/tools/browserPath.ts';
import { categorizeTool } from '../src/lib/agent/tools/categories.ts';
import { useLocale } from './locale.ts';

type Event = { detail?: string; error?: string };

let calls = 0;

/** Cella `eval` nella forma che arriva da omp 19.8. */
function cell(events: Event[], images: string[] = [], details: Record<string, unknown> = {}): BrowserPathEntry {
	return {
		kind: 'tool',
		toolName: 'eval',
		toolCallId: `call-${++calls}`,
		result: {
			content: images.map((data) => ({ type: 'image' as const, data, mimeType: 'image/webp' })),
			details: { cells: [{ statusEvents: events.map((event) => ({ op: 'browser', ...event })) }], ...details }
		}
	};
}

const user: BrowserPathEntry = { kind: 'user' };

describe('Percorso nel browser (BRW-006…BRW-011)', () => {
	beforeEach(() => useLocale('it'));

	it('ricostruisce i passi in ordine e mette ogni screenshot al suo passo', () => {
		const { steps } = joinBrowserCells([
			cell(
				[
					{ detail: 'open Smoke test http://127.0.0.1:5179/' },
					{ detail: 'Smoke test.screenshot()' },
					{ detail: 'Smoke test.click("text/Salva")' },
					{ detail: 'Smoke test.screenshot({"fullPage":true})' }
				],
				['prima', 'dopo']
			)
		]);
		assert.deepEqual(steps.map((step) => [step.kind, step.target, step.shot?.data]), [
			['open', 'http://127.0.0.1:5179/', undefined],
			['screenshot', undefined, 'prima'],
			['click', '«Salva»', undefined],
			['screenshot', undefined, 'dopo']
		]);
		assert.ok(steps.every((step) => step.tab === 'Smoke test' && step.page === 'http://127.0.0.1:5179/'));
	});

	it('uno scatto silenzioso non ruba l’immagine a quello dopo', () => {
		const { steps } = joinBrowserCells([
			cell([{ detail: 't.screenshot({"silent":true})' }, { detail: 't.screenshot({"silent":false})' }], ['vera'])
		]);
		assert.deepEqual(steps.map((step) => step.shot?.data), [undefined, 'vera']);
	});

	it('immagini e scatti che non tornano restano senza passo, invece che al passo sbagliato', () => {
		const { steps } = joinBrowserCells([
			cell([{ detail: 't.screenshot()' }, { detail: 't.run(fn)' }], ['a', 'b'])
		]);
		assert.equal(steps[0].shot, undefined);
		assert.deepEqual(steps.slice(2).map((step) => [step.shot?.data, step.unplaced]), [['a', true], ['b', true]]);
	});

	it('un’immagine persa su disco lascia il passo senza scatto e non sposta le altre', () => {
		const { steps } = joinBrowserCells([
			cell([{ detail: 't.screenshot()' }, { detail: 't.screenshot()' }], ['blob:sha256:abc', 'vera'])
		]);
		assert.deepEqual(steps.map((step) => step.shot?.data), [undefined, 'vera']);
	});

	it('mostra il passo fallito con il motivo e senza ripetere la chiamata', () => {
		const { steps } = joinBrowserCells([
			cell([
				{ detail: 't.click("text/Modifica")' },
				{ error: 'tab.click("text/Esegui (tutto)") timed out after 8000ms; selector currently matches 1 element(s)' },
				{ error: 'Browser code execution timed out after 30000ms' }
			])
		]);
		assert.equal(steps[1].kind, 'click');
		assert.equal(steps[1].target, '«Esegui (tutto)»');
		assert.equal(steps[1].error, 'timed out after 8000ms; selector currently matches 1 element(s)');
		assert.equal(steps[1].tab, 't');
		assert.deepEqual([steps[2].kind, steps[2].error], ['error', 'Browser code execution timed out after 30000ms']);
	});

	it('copre password, token e codici ovunque possano comparire', () => {
		const secret = 'S3greta-lunga';
		const path = joinBrowserCells([
			cell([
				{ detail: `open t https://mario:${secret}@example.com/?access_token=${secret}&pagina=2` },
				{ detail: `t.fill("#password", "${secret}")` },
				{ detail: `t.fill("label/Codice di verifica", "${secret}")` },
				{ detail: `t.id(5).fill("${secret}")` },
				{ detail: `t.id(5).select("${secret}-scelta")` },
				{ detail: 't.fill("#campo", "ghp_0123456789abcdefghij")' },
				{ detail: 't.type("#nome", <hidden>)' },
				{ detail: `t.setCookies("sessione=${secret}")` },
				{ detail: `t.evaluate("login('${secret}')")` },
				{ error: `tab.fill("#password", "${secret}") timed out after 8000ms` }
			])
		]);
		assert.doesNotMatch(JSON.stringify(path), /S3greta|ghp_/);
		assert.match(path.steps[0].target ?? '', /pagina=2/);
		assert.ok(path.steps.filter((step) => step.kind === 'fill').every((step) => step.hidden));
		assert.ok(path.steps.filter((step) => step.kind === 'select').every((step) => step.hidden && step.value === undefined));
		assert.doesNotMatch(repeatRequest(path.steps).text, /S3greta|ghp_/);
	});

	it('lascia leggibile un valore normale, anche con virgole e virgolette', () => {
		const { steps } = joinBrowserCells([cell([{ detail: 't.fill("textarea", "ciao, \\"mondo\\" (1)")' }])]);
		assert.equal(browserStepText(steps[0]), 'Scrive in textarea "ciao, "mondo" (1)"');
	});

	it('entra nei riquadri e riunisce le letture ripetute', () => {
		const { steps } = joinBrowserCells([
			cell([
				{ detail: 't.frame("#anteprima").click("text/Avanti")' },
				{ detail: 't.text()' },
				{ detail: 't.observe()' },
				{ detail: 't.toString("x")' }
			])
		]);
		assert.deepEqual(steps.map((step) => [step.kind, step.target, step.count]), [
			['click', '«Avanti»', 1],
			['read', undefined, 2],
			['other', undefined, 1]
		]);
	});

	it('unisce le celle dello stesso turno e solo quelle', () => {
		const before = cell([{ detail: 'open t http://localhost:1/' }]);
		const first = cell([{ detail: 'open t http://localhost:2/' }]);
		const second = cell([{ detail: 't.click("#ok")' }], [], { statusEventsElided: 46 });
		const entries = [before, user, first, { kind: 'assistant' }, second, user, cell([{ detail: 't.reload()' }])];
		const path = browserTurnPath(entries, second.toolCallId!);
		assert.deepEqual(path.steps.map((step) => step.kind), ['open', 'click']);
		assert.equal(path.steps[1].page, 'http://localhost:2/');
		assert.equal(path.omitted, 46);
		assert.equal(new Set(path.steps.map((step) => step.id)).size, 2);
	});

	it('su un passo senza scatto propone la prima schermata dopo, poi quella prima, della stessa scheda', () => {
		const { steps } = joinBrowserCells([
			cell(
				[
					{ detail: 'a.click("#1")' },
					{ detail: 'b.screenshot()' },
					{ detail: 'a.screenshot()' },
					{ detail: 'a.click("#2")' },
					{ detail: 'c.click("#3")' }
				],
				['b', 'a']
			)
		]);
		assert.deepEqual(shotForStep(steps, 0), { index: 2, when: 'after' });
		assert.deepEqual(shotForStep(steps, 3), { index: 2, when: 'before' });
		assert.equal(shotForStep(steps, 4), null);
	});

	it('la richiesta di ripetere elenca le azioni, il fallimento e il limite sugli effetti reali', () => {
		const { steps } = joinBrowserCells([
			cell(
				[
					{ detail: 'open t http://localhost:2/' },
					{ detail: 't.text()' },
					...Array.from({ length: 6 }, () => ({ detail: 't.screenshot()' })),
					{ error: 'tab.click("text/Invia") blocked: covered by <div>' }
				],
				['1', '2', '3', '4', '5', '6']
			)
		]);
		const { text, shots } = repeatRequest(steps);
		assert.match(text, /^1\. Apre http:\/\/localhost:2\/$/m);
		assert.match(text, /Clicca «Invia» \(la volta precedente è fallito: blocked: covered by <div>\)/);
		assert.match(text, /fermati e chiedimi conferma/);
		assert.doesNotMatch(text, /Legge la pagina/);
		assert.deepEqual(shots.map((shot) => shot.data), ['3', '4', '5', '6']);
	});

	it('la segnalazione dice l’ultima azione della stessa scheda prima dello scatto', () => {
		const { steps } = joinBrowserCells([
			cell(
				[
					{ detail: 'open a http://localhost:2/' },
					{ detail: 'a.click("text/Entra")' },
					{ detail: 'b.click("text/Altro")' },
					{ detail: 'a.evaluate("1")' },
					{ detail: 'a.screenshot()' }
				],
				['x']
			)
		]);
		assert.equal(
			reportRequest(steps, 4),
			'Screenshot del browser allegato:\n- Scattato dopo: Clicca «Entra»\n- Ultima pagina aperta: http://localhost:2/\n\nProblema: '
		);
	});

	it('nel gruppo di strumenti una cella col browser si distingue dal codice', () => {
		const browser = categorizeTool({ toolName: 'eval', args: {}, result: cell([{ detail: 't.reload()' }]).result });
		assert.deepEqual([browser.category, browser.label, browser.meta], ['web', 'Browser', '1 passo']);
		const plain = categorizeTool({ toolName: 'eval', args: { code: '1+1' }, result: { details: { cells: [{}] } } });
		assert.equal(plain.category, 'run');
	});

	it('non tocca i parametri innocui di un indirizzo', () => {
		assert.equal(safeUrl('http://localhost/?keyword=a&code=123#x'), 'http://localhost/?keyword=a&code=•••#x');
	});
});
