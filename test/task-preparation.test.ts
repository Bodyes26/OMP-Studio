import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseProposal, preparationRevision, preparationKey, type TaskProposal } from '../src/lib/agent/taskPreparation.ts';
import type { StudioTask } from '../src/lib/stores/taskSerialization.ts';

const active = { id: 'existing', name: 'Test', description: '', order: 2, revision: 1, prompt: 'Verifica', tag: '/test', placement: 'after' as const };
const extra = { ...active, id: 'new', order: 1 };
const task: StudioTask = { projectPath: '/one', id: 'task', createdAt: 12, updatedAt: 12, status: 'queued', position: 0,
	prompt: 'Correggi', options: { directives: [active] } };
const proposal: TaskProposal = { prompt: 'Correggi il filtro', analysis: 'Solo per il confronto', targetModel: 'test', level: 'C',
	sources: [], skills: ['review', 'design'], directives: [extra, active] };

test('La revisione ignora riordino e titolo, non testo, modello e versione della direttiva', () => {
	const revision = preparationRevision(task);
	assert.equal(preparationRevision({ ...task, title: 'Filtro', position: 4 }), revision);
	assert.notEqual(preparationRevision({ ...task, prompt: 'Correggi\n' }), revision);
	assert.notEqual(preparationRevision({ ...task, options: { ...task.options, modelSelector: 'other' } }), revision);
	assert.notEqual(preparationRevision({ ...task, options: { directives: [{ ...active, revision: 2 }] } }), revision);
	assert.notEqual(preparationKey({ ...task, projectPath: '/two' }), preparationKey(task));
});

test('Scelta esplicita, senza duplicare skill o direttive e senza modificare il task originale', () => {
	assert.deepEqual(chooseProposal(task, proposal, 'Testo mio', [], []), { prompt: 'Testo mio', directives: [active] });
	assert.deepEqual(chooseProposal(task, proposal, '/skill:review Verifica', ['review', 'unknown'], ['new', 'existing']),
		{ prompt: '/skill:review Verifica', directives: [extra, active] });
	assert.equal(chooseProposal(task, proposal, proposal.prompt, ['design'], []).prompt, '/skill:design Correggi il filtro');
	assert.deepEqual(task.options?.directives, [active]);
	assert.equal(task.prompt, 'Correggi');
});
