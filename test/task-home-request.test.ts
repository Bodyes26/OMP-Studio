import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mergeTasksRequest, prepareMergedTask, taskHomeRequest } from '../src/lib/agent/taskHomeRequest.ts';
import { mergedRequestsBlock } from '../src/lib/stores/mergedTasks.ts';
import { splitMessageAndEditorContext } from '../src/lib/editor/editorContextParsing.ts';
import { promptHash, taskLabel } from '../src/lib/stores/taskTitle.ts';
import { nextAutoDispatchTask, nextDueScheduledTask } from '../src/lib/quota/scheduleQueue.ts';
import type { StudioTask } from '../src/lib/stores/taskSerialization.ts';
import { findReferences } from '../src/lib/agent/referenceSyntax.ts';

const note = (id: string, prompt: string, ...data: string[]): StudioTask => ({
	projectPath: '/demo', id, prompt, status: 'queued', position: 0, createdAt: 1, updatedAt: 1,
	images: data.map(data => ({type: 'image', data, mimeType: 'image/png'}))
});
const label = (n: number) => `Immagine ${n}`;

it('una sintesi attende anche con auto-avvio attivo, ma rispetta reset e orario espliciti', () => {
	const merged = note('sintesi', 'Rivedi la fattura');
	prepareMergedTask(merged, { title: 'Fattura e altre 2', sources: [{ text: 'Rivedi' }] });
	assert.equal(nextAutoDispatchTask([merged], new Set()), null);
	for (const kind of ['at', 'reset'] as const) {
		merged.schedule = {kind, origin:'user', setAt:1, notBefore:10};
		assert.equal(nextDueScheduledTask([merged], () => 'due', new Set())?.id, merged.id);
		delete merged.schedule;
		assert.equal(nextAutoDispatchTask([merged], new Set()), null);
	}
});
const first = note('uno', 'Allinea @src/header.ts', 'A');
const second = note('due', 'Correggi i margini\n[Editor Context]\nFile: x', 'B', 'C');

it('prepara una richiesta in ordine di selezione con fonti, file e numeri coerenti anche per screenshot senza testo', () => {
	const result = taskHomeRequest([first, second, note('tre', '', 'D')], ['due', 'tre', 'uno'], label);
	assert.ok(result);
	assert.deepEqual(findReferences(result.text).map(ref => ref.locator), ['due', 'tre', 'uno']);
	assert.deepEqual(result.images.map(image => image.data), ['B', 'C', 'D', 'A']);
	const blocks = result.text.split('\n\n');
	assert.match(blocks[0], /Immagine 1, Immagine 2\nCorreggi i margini$/);
	assert.match(blocks[1], /Immagine 3$/);
	assert.match(blocks[2], /Immagine 4\nAllinea @src\/header.ts$/);
	assert.ok(!result.text.includes('[Editor Context]'));
});

const mergedTitle = (first: string | null, others: number) => `${first} +${others}`;

it('CMP-088: il testo unito non ha ID, usa i titoli e rinumera le immagini citate', () => {
	const titled = note('id-a', 'Il testo copre Invia, vedi Immagine 1', 'A');
	titled.title = 'Pulsante coperto';
	titled.titleHash = promptHash(titled.prompt);
	const result = mergeTasksRequest([titled, note('id-b', 'Cursore: Immagine 1 e immagine 2', 'B', 'C'), note('id-c', 'Margini', 'D')],
		['id-a', 'id-b', 'id-c'], label, mergedTitle);
	assert.ok(result);
	assert.equal(result.text, [
		'1. Pulsante coperto\nIl testo copre Invia, vedi Immagine 1',
		'2. Cursore: Immagine 2 e immagine 3',
		'3. Immagine 4\nMargini'
	].join('\n\n'));
	assert.deepEqual(result.images.map(image => image.data), ['A', 'B', 'C', 'D']);
	assert.equal(result.merge.from.title, 'Pulsante coperto +2');
	assert.deepEqual(result.merge.originals.map(original => original.id), ['id-a', 'id-b', 'id-c']);
	assert.equal(taskLabel({ prompt: result.text, mergedFrom: result.merge.from }), 'Pulsante coperto +2');
});

it('CMP-088: dopo la riscrittura gli originali arrivano all’agente e non alla chat', () => {
	const result = mergeTasksRequest([first, second], ['uno', 'due'], label, mergedTitle);
	assert.ok(result);
	const { from } = result.merge;
	// Testo invariato: serve solo il contesto editor, che il testo unito non ha.
	assert.equal(mergedRequestsBlock(result.text, from, false), '');
	assert.match(mergedRequestsBlock(result.text, from, true), /\[Editor Context\]\nFile: x$/);
	const sent = `Allinea tutto\n\n${mergedRequestsBlock('Allinea tutto', from, true)}`;
	assert.ok(sent.includes('Correggi i margini') && sent.includes('Allinea @src/header.ts'));
	assert.equal(splitMessageAndEditorContext(sent).userMessage, 'Allinea tutto');
});

it('CMP-088: un’unione di unioni conserva le richieste di partenza', () => {
	const nested = note('n', 'Testo riscritto', 'B');
	nested.mergedFrom = { title: 'Vecchia', sources: [{ text: 'Richiesta con Immagine 1' }] };
	const result = mergeTasksRequest([first, nested], ['uno', 'n'], label, mergedTitle);
	assert.ok(result?.merge.from.sources.some(source => source.text === 'Richiesta con Immagine 2'));
});

it('non prepara una bozza parziale se una fonte sparisce, parte o è selezionata due volte', () => {
	assert.equal(taskHomeRequest([first], ['uno', 'due'], label), null);
	assert.equal(taskHomeRequest([first, {...second, status:'dispatching'}], ['uno','due'], label), null);
	assert.equal(taskHomeRequest([first], ['uno','uno'], label), null);
});
