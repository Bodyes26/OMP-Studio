/**
 * Riproduzione ComposerText-01: rinomina, sostituzione dall'editor foto e
 * Annulla degli allegati non aggiornano i badge del composer, i riferimenti
 * ne' il testo wire.
 *
 * I componenti veri (ComposerCollection + ComposerEditor) sono compilati
 * lato client con le rune reali di Svelte 5 e montati sul mini-DOM; le
 * mutazioni passano dagli stessi gestori DOM/I/O del componente.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { installDom, makeEvent } from './mini-dom.mjs';

register('./svelte-client-loader.mjs', import.meta.url);

let dom: ReturnType<typeof installDom>;
let mount: typeof import('svelte').mount;
let flushSync: typeof import('svelte').flushSync;
let unmount: typeof import('svelte').unmount;
let state: typeof import('svelte/internal/client').state;
let proxy: typeof import('svelte/internal/client').proxy;
let get: typeof import('svelte/internal/client').get;
let set: typeof import('svelte/internal/client').set;
let Collection: any;
let Editor: any;
let photoEditor: any;

function attachment(overrides: Record<string, unknown> = {}) {
	return {
		id: 'img-1',
		kind: 'image',
		name: 'foto.png',
		size: 10,
		url: 'data:image/png;base64,AAAA',
		mimeType: 'image/png',
		base64: 'AAAA',
		tokens: 100,
		...overrides
	};
}

function mountPair(item = attachment()) {
	const source = state(proxy([item]));
	const bind = Object.getOwnPropertyDescriptor(
		{
			get attachments() {
				return get(source);
			},
			set attachments(v) {
				set(source, v, true);
			}
		},
		'attachments'
	)!;
	const collectionTarget = dom.document.createElement('div');
	const editorTarget = dom.document.createElement('div');
	dom.document.body.append(collectionTarget, editorTarget);
	const editor = mount(Editor, {
		target: editorTarget,
		intro: false,
		props: Object.defineProperties(
			{
				onMention() {},
				onAttachmentClick() {},
				onMissingImage() {},
				onSend() {},
				onFilesPaste() {},
				onTriggerChange() {},
				onKeydownFilter() {},
				onInput() {}
			},
			{ attachments: bind }
		)
	});
	const collection = mount(Collection, {
		target: collectionTarget,
		intro: false,
		props: Object.defineProperties(
			{ covered: false, onMention() {}, onInsert() {}, onError() {} },
			{ attachments: bind }
		)
	});
	flushSync();
	return { source, editor, collection, editorTarget, collectionTarget };
}

function cleanup(pair: ReturnType<typeof mountPair>) {
	void unmount(pair.editor);
	void unmount(pair.collection);
	pair.editorTarget.remove();
	pair.collectionTarget.remove();
}

function openAssetPopover(collectionTarget: HTMLElement) {
	collectionTarget
		.querySelector('.collection-toggle')!
		.dispatchEvent(makeEvent('click', { bubbles: true }));
	flushSync();
	collectionTarget
		.querySelector('.asset-name')!
		.dispatchEvent(makeEvent('click', { bubbles: true, detail: 1 }));
	flushSync();
}

before(async () => {
	dom = installDom();
	({ mount, flushSync, unmount } = await import('svelte'));
	({ state, proxy, get, set } = await import('svelte/internal/client'));
	Collection = (await import('../src/lib/agent/components/ComposerCollection.svelte')).default;
	Editor = (await import('../src/lib/agent/components/ComposerEditor.svelte')).default;
	({ photoEditor } = await import('../src/lib/agent/photoEditor.svelte.ts'));
});

after(() => {
	photoEditor.close();
	dom.uninstall();
});

describe('ComposerText-01: i badge seguono le mutazioni in place degli allegati', () => {
	it('la rinomina dal popover aggiorna badge, riferimento per nome e testo wire', () => {
		const pair = mountPair();
		try {
			pair.editor.setSegments([
				{ t: 'attachment', id: 'img-1', label: 'foto.png' },
				{ t: 'text', s: ' ' },
				{ t: 'attachmentRef', mode: 'ordinal', label: 'prima', id: 'img-1' },
				{ t: 'text', s: ' ' },
				{ t: 'attachmentRef', mode: 'name', label: 'foto', id: 'img-1' }
			]);
			flushSync();

			openAssetPopover(pair.collectionTarget);
			const input = pair.collectionTarget.querySelector('.asset-menu input') as HTMLInputElement;
			assert.ok(input, 'il popover di modifica deve mostrare il campo nome');
			input.value = 'Mac';
			input.dispatchEvent(makeEvent('change', { bubbles: true }));
			flushSync();

			assert.equal(get(pair.source)[0].name, 'Mac', 'la rinomina arriva all\'allegato in memoria');
			const badges = pair.editorTarget.querySelectorAll('.chat-badge');
			assert.equal(
				badges[0].dataset.label,
				'Mac',
				'dopo la rinomina il badge dell\'allegato deve mostrare il nuovo nome'
			);
			assert.equal(
				badges[2].dataset.label,
				'Mac',
				'dopo la rinomina il riferimento per nome deve seguire il nuovo nome'
			);
			assert.match(
				pair.editor.getWireText(),
				/Mac/,
				'il testo wire del composer deve riflettere il nuovo nome'
			);
		} finally {
			cleanup(pair);
		}
	});

	it('rimuovi e Annulla ripristina badge e riferimenti senza lasciarli mancanti', () => {
		const pair = mountPair();
		try {
			pair.editor.setSegments([
				{ t: 'attachment', id: 'img-1', label: 'foto.png' },
				{ t: 'text', s: ' ' },
				{ t: 'attachmentRef', mode: 'ordinal', label: 'prima', id: 'img-1' }
			]);
			flushSync();

			openAssetPopover(pair.collectionTarget);
			const menuButtons = pair.collectionTarget.querySelectorAll('.asset-menu button');
			(menuButtons[menuButtons.length - 1] as HTMLElement).dispatchEvent(
				makeEvent('click', { bubbles: true })
			);
			flushSync();
			assert.equal(get(pair.source).length, 0, 'Rimuovi toglie l\'allegato dalla raccolta');
			const missing = pair.editorTarget.querySelectorAll('.chat-badge');
			assert.equal(
				[...missing].every((badge) => badge.classList.contains('is-missing')),
				true,
				'dopo la rimozione i badge segnalano l\'allegato mancante'
			);

			const summaryButtons = pair.collectionTarget.querySelectorAll('.summary button');
			const undo = (pair.collectionTarget.querySelector('.summary button[title^="Undo"]') ??
				summaryButtons[summaryButtons.length - 1]) as HTMLElement;
			assert.ok(undo, 'Annulla deve comparire nella raccolta dopo la rimozione');
			undo.dispatchEvent(makeEvent('click', { bubbles: true }));
			flushSync();

			assert.equal(get(pair.source).length, 1, 'Annulla ripristina l\'allegato');
			const restored = pair.editorTarget.querySelectorAll('.chat-badge');
			for (const [index, badge] of [...restored].entries()) {
				assert.equal(
					badge.classList.contains('is-missing'),
					false,
					`dopo Annulla il badge ${index + 1} non deve restare segnato come mancante`
				);
			}
			assert.ok(
				restored[0].querySelector('img')?.getAttribute('src') === 'data:image/png;base64,AAAA',
				'dopo Annulla il badge deve mostrare di nuovo la miniatura'
			);
		} finally {
			cleanup(pair);
		}
	});

	it('la sostituzione dall\'editor foto aggiorna la miniatura del badge', async () => {
		photoEditor.close();
		const pair = mountPair();
		try {
			pair.editor.setSegments([
				{ t: 'attachment', id: 'img-1', label: 'foto.png' },
				{ t: 'text', s: ' ' },
				{ t: 'attachmentRef', mode: 'name', label: 'foto', id: 'img-1' }
			]);
			flushSync();

			await pair.collection.annotate('img-1');
			assert.equal(photoEditor.status, 'ready', 'l\'editor foto deve aprire l\'allegato');
			const updated = await photoEditor.save();
			assert.ok(updated, 'save() deve produrre la copia aggiornata');
			assert.notEqual(updated.url, 'data:image/png;base64,AAAA', 'la copia ha una nuova immagine');
			flushSync();

			const badges = pair.editorTarget.querySelectorAll('.chat-badge');
			assert.equal(
				badges[0].querySelector('img')?.getAttribute('src'),
				updated.url,
				'dopo la sostituzione dall\'editor il badge dell\'allegato deve mostrare la nuova miniatura'
			);
			assert.equal(
				badges[1].querySelector('img')?.getAttribute('src'),
				updated.url,
				'dopo la sostituzione dall\'editor anche il riferimento deve aggiornare la miniatura'
			);
		} finally {
			cleanup(pair);
			photoEditor.close();
		}
	});
});
