import { it } from 'node:test';
import assert from 'node:assert/strict';
import { prepareMergedTask, taskHomeRequest } from '../src/lib/agent/taskHomeRequest.ts';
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
	prepareMergedTask(merged);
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
	assert.match(result.sources[0].text, /Immagine 1, Immagine 2\nCorreggi i margini$/);
	assert.match(result.sources[1].text, /Immagine 3$/);
	assert.match(result.sources[2].text, /Immagine 4\nAllinea @src\/header.ts$/);
	assert.ok(!result.text.includes('[Editor Context]'));
});

it('non prepara una bozza parziale se una fonte sparisce, parte o è selezionata due volte', () => {
	assert.equal(taskHomeRequest([first], ['uno', 'due'], label), null);
	assert.equal(taskHomeRequest([first, {...second, status:'dispatching'}], ['uno','due'], label), null);
	assert.equal(taskHomeRequest([first], ['uno','uno'], label), null);
});
