/**
 * R-MI-92: mentre si scrive un task o si sceglie il modello, la bozza non si
 * azzera ne' sovrascrive la scelta dell'utente; gli aggiornamenti legittimi
 * dell'altra copia entrano solo nei gruppi non ancora modificati qui.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	DEFAULT_TASK_OPTIONS,
	changedDraftGroups,
	copyTaskImages,
	copyTaskOptions,
	directiveSuggestions,
	shouldApplyRoleDefault,
	syncEditorDraft,
	type TaskEditorDraft,
	type TaskEditorDraftBaseline
} from '../src/lib/components/taskEditorDraft.ts';
import type { StudioTaskOptions } from '../src/lib/stores/taskSerialization.ts';

function draft(over: Partial<TaskEditorDraft> = {}): TaskEditorDraft {
	return {
		prompt: 'testo iniziale',
		images: [],
		options: copyTaskOptions(DEFAULT_TASK_OPTIONS),
		...over
	};
}

describe('CMP-081: direttive nel menu /', () => {
	it('trova anche tag e descrizione e distingue le azioni senza inserire il prompt', () => {
		const directive = {
			id: 'custom', name: 'Verifiche', description: 'Controlli mirati', tag: '/prove',
			prompt: 'istruzioni riservate al task', placement: 'after' as const, order: 1, revision: 1
		};
		const [add] = directiveSuggestions([directive], [], 'PROV');
		const [remove] = directiveSuggestions([directive], [directive], 'mirati');
		assert.ok(add?.kind === 'directive' && remove?.kind === 'directive');
		assert.equal(add.value, 'custom');
		assert.equal(remove.value, 'custom');
		assert.notEqual(remove.hint, add.hint);
		assert.deepEqual(directiveSuggestions([directive], [], 'verif'), [add]);
		assert.deepEqual(directiveSuggestions([directive], [], 'riservate'), []);
	});
});

describe('R-MI-92: sincronizzazione della bozza del TaskEditor', () => {
	it('una replica dopo il salvataggio non sostituisce il testo e il modello scelti durante la modifica', () => {
		const local = draft({ prompt: 'in scrittura', options: { role: 'custom', modelSelector: 'local' } });
		const remote = draft({ options: { role: 'default', modelSelector: 'remote' } });
		const result = syncEditorDraft(local, local, remote, { content: true, options: true });
		assert.deepEqual(result.local, local);
		assert.deepEqual(result.baseline, remote);
		assert.equal(changedDraftGroups(result.local, result.baseline).options, true);
	});
	it('adotta il modello cambiato altrove se l utente non ha toccato le opzioni', () => {
		const baseline = draft();
		const local = draft();
		const remoteOptions: StudioTaskOptions = { ...baseline.options, modelSelector: 'anthropic/claude-opus' };
		const result = syncEditorDraft(local, baseline, {
			prompt: baseline.prompt,
			images: [],
			options: remoteOptions
		});
		assert.equal(result.optionsAdopted, true);
		assert.equal(result.local.options.modelSelector, 'anthropic/claude-opus');
		assert.equal(result.baseline.options.modelSelector, 'anthropic/claude-opus');
		assert.equal(result.contentAdopted, false, 'il testo non e cambiato');
	});

	it('mentre si scrive non azzera il testo ne sovrascrive un modello scelto qui', () => {
		const baseline = draft();
		const local = draft({
			prompt: 'sto scrivendo',
			options: { ...baseline.options, modelSelector: 'openai-codex/gpt-5.6' }
		});
		const result = syncEditorDraft(local, baseline, {
			prompt: 'testo rimandato da un altra copia',
			images: [],
			options: { ...baseline.options, modelSelector: 'modello remoto' }
		});
		assert.equal(result.contentAdopted, false, 'il testo sporco resta locale');
		assert.equal(result.local.prompt, 'sto scrivendo');
		assert.equal(result.optionsAdopted, false, 'la scelta locale resta');
		assert.equal(result.local.options.modelSelector, 'openai-codex/gpt-5.6');
		assert.equal(result.baseline.prompt, 'testo iniziale', 'la baseline sporca resta finche non si salva');
	});

	it('un aggiornamento al testo arriva mentre l utente ha appena scelto il modello', () => {
		const baseline = draft();
		const local = draft({ options: { ...baseline.options, modelSelector: 'modello locale' } });
		const result = syncEditorDraft(local, baseline, {
			prompt: 'testo arrivato dall altra copia',
			images: [],
			options: baseline.options
		});
		assert.equal(result.contentAdopted, true);
		assert.equal(result.local.prompt, 'testo arrivato dall altra copia');
		assert.equal(result.optionsAdopted, false);
		assert.equal(result.local.options.modelSelector, 'modello locale');
	});

	it('dopo un salvataggio i tasti successivi non ritimbrerebbero le opzioni', () => {
		const baseline = draft();
		const local = draft({ options: { ...baseline.options, modelSelector: 'scelto' } });
		assert.equal(changedDraftGroups(local, baseline).options, true);
		const savedBaseline: TaskEditorDraftBaseline = {
			prompt: local.prompt,
			images: copyTaskImages(local.images),
			options: copyTaskOptions(local.options)
		};
		local.prompt = 'altra frase';
		const changed = changedDraftGroups(local, savedBaseline);
		assert.equal(changed.content, true);
		assert.equal(changed.options, false, 'le opzioni non sono cambiate di nuovo');
	});

	it('le copie non condividono direttive o oggetti con la sorgente', () => {
		const options: StudioTaskOptions = {
			role: 'default',
			directives: [{
				id: 'd1',
				name: 'Direttiva',
				description: '',
				tag: '/direttiva',
				prompt: 'fai',
				placement: 'before',
				order: 1,
				revision: 1
			}]
		};
		const copy = copyTaskOptions(options);
		copy.directives![0]!.name = 'cambiata';
		assert.equal(options.directives![0]!.name, 'Direttiva');
		const images = copyTaskImages([{ type: 'image', data: 'abc', mimeType: 'image/png' } as never]);
		assert.notEqual(images[0], undefined);
	});

	it('il default asincrono del ruolo non batte una scelta esplicita', () => {
		assert.equal(
			shouldApplyRoleDefault({ role: 'default' }, false),
			true,
			'un ruolo ancora senza modello aspetta il default'
		);
		assert.equal(
			shouldApplyRoleDefault({ role: 'default', modelSelector: 'local' }, false),
			false,
			'un modello gia scelto resta'
		);
		assert.equal(
			shouldApplyRoleDefault({ role: 'default' }, true),
			false,
			'dopo una scelta esplicita il default non torna'
		);
		assert.equal(shouldApplyRoleDefault({ role: 'custom' }, false), false);
	});
});
