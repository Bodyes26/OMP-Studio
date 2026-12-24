/**
 * CMP-010..014: le bozze del progetto si aggiornano solo per id esplicito,
 * restano distinte per la stessa conversazione e conservano testo e allegati
 * nell'ordine in cui sono stati lasciati.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildDraftRecord,
	draftTitle,
	PROJECT_DRAFT_RESTORE_EVENT,
	restoreProjectDraft,
	type ProjectDraft,
	type ProjectDraftInput
} from '../src/lib/agent/projectDrafts.svelte.ts';

function input(overrides: Partial<ProjectDraftInput> = {}): ProjectDraftInput {
	return {
		projectId: 'proj-a',
		sessionKey: 'lane:proj-a:main',
		text: 'primo messaggio',
		attachments: [],
		segments: [],
		...overrides
	};
}

describe('Bozze persistenti del progetto (CMP-010..014)', () => {
	it('due prime bozze nella stessa conversazione restano voci distinte senza id', () => {
		const first = buildDraftRecord(null, input({ text: 'prima' }), { newId: 'draft-1', now: 100 });
		const second = buildDraftRecord(null, input({ text: 'seconda' }), { newId: 'draft-2', now: 200 });
		assert.notEqual(first.id, second.id);
		assert.equal(first.sessionKey, second.sessionKey);
		assert.equal(first.projectId, second.projectId);
	});

	it('con id esistente aggiorna la stessa voce preservando creazione e allegati nuovi', () => {
		const existing = buildDraftRecord(
			null,
			input({
				text: 'vecchia',
				attachments: [
					{ id: 'img-1', kind: 'image', name: 'uno.png', size: 10, base64: 'AAA', mimeType: 'image/png', tokens: 10 }
				]
			}),
			{ newId: 'draft-1', now: 100 }
		);
		const updated = buildDraftRecord(
			existing,
			input({
				id: 'draft-1',
				text: 'nuova',
				attachments: [
					{ id: 'img-2', kind: 'image', name: 'due.png', size: 20, base64: 'BBB', mimeType: 'image/png', tokens: 10 },
					{ id: 'img-1', kind: 'image', name: 'uno.png', size: 10, base64: 'AAA', mimeType: 'image/png', tokens: 10 }
				]
			}),
			{ newId: 'ignorato', now: 200 }
		);
		assert.equal(updated.id, 'draft-1');
		assert.equal(updated.createdAt, 100);
		assert.equal(updated.updatedAt, 200);
		assert.equal(updated.text, 'nuova');
		assert.deepEqual(
			updated.attachments.map((attachment) => attachment.name),
			['due.png', 'uno.png']
		);
	});

	it('un id passato ma non ancora salvato crea la voce con quello stesso id', () => {
		const record = buildDraftRecord(null, input({ id: 'draft-ripristinata' }), {
			newId: 'altro',
			now: 300
		});
		assert.equal(record.id, 'draft-ripristinata');
		assert.equal(record.createdAt, 300);
		assert.equal(record.updatedAt, 300);
	});

	it('un id di un altro progetto non sposta ne sovrascrive la bozza esistente', () => {
		const existing = buildDraftRecord(null, input({ projectId: 'proj-a' }), {
			newId: 'draft-1',
			now: 100
		});
		const record = buildDraftRecord(
			existing,
			input({ id: 'draft-1', projectId: 'proj-b' }),
			{ newId: 'draft-nuova', now: 200 }
		);
		assert.equal(record.id, 'draft-nuova');
		assert.equal(record.projectId, 'proj-b');
		assert.notEqual(record.id, existing.id);
	});

	it('un id di una conversazione diversa non sovrascrive la bozza esistente', () => {
		const existing = buildDraftRecord(null, input({ sessionKey: 'lane:proj-a:main' }), {
			newId: 'draft-1',
			now: 100
		});
		const record = buildDraftRecord(
			existing,
			input({ id: 'draft-1', sessionKey: 'lane:proj-a:altra' }),
			{ newId: 'draft-nuova', now: 200 }
		);
		assert.equal(record.id, 'draft-nuova');
		assert.equal(record.sessionKey, 'lane:proj-a:altra');
		assert.notEqual(record.id, existing.id);
	});

	it('rifiuta bozze senza progetto o senza conversazione', () => {
		assert.throws(() => buildDraftRecord(null, input({ projectId: '  ' })));
		assert.throws(() => buildDraftRecord(null, input({ sessionKey: '' })));
	});

	it('il data URL di una immagine con base64 non viene duplicato nel record salvato', () => {
		const record = buildDraftRecord(
			null,
			input({
				attachments: [
					{
						id: 'img-1',
						kind: 'image',
						name: 'foto.png',
						size: 12,
						url: 'data:image/png;base64,AAAA',
						base64: 'AAAA',
						mimeType: 'image/png',
						tokens: 10
					}
				]
			}),
			{ newId: 'draft-1', now: 100 }
		);
		assert.equal(record.attachments[0].base64, 'AAAA');
		assert.equal(record.attachments[0].url, undefined);
	});

	it('conserva segmenti ricchi oltre a testo e badge senza perdere campi', () => {
		type RichSegment = { t: string; [key: string]: unknown };
		const richSegments: RichSegment[] = [
			{ t: 'text', s: 'guarda ' },
			{ t: 'image', attachmentId: 'img-1', label: 'prima immagine' },
			{ t: 'reference', kind: 'file', path: 'src/lib/App.svelte', fromLine: 12, toLine: 27 },
			{ t: 'quote', text: 'passaggio citato', source: 'risposta' }
		];
		// I segmenti ricchi arrivano da ComposerSegment esteso in parallelo:
		// qui si prova che il deposito non perda i campi che non conosce.
		const segments = richSegments as unknown as ProjectDraftInput['segments'];
		const record = buildDraftRecord(null, input({ segments }), {
			newId: 'draft-1',
			now: 100
		});
		assert.deepEqual(record.segments, richSegments);
		// La copia non condivide gli oggetti con l'input del chiamante.
		const storedSegments = record.segments as unknown as RichSegment[];
		storedSegments[0].t = 'mutato';
		assert.equal(richSegments[0].t, 'text');
	});

	it('il ripristino emette studio-restore-draft con una copia del dettaglio', () => {
		const host = new EventTarget();
		const scope = globalThis as { window?: EventTarget };
		const previous = scope.window;
		scope.window = host;
		try {
			const draft: ProjectDraft = buildDraftRecord(
				null,
				input({
					text: 'da riprendere',
					attachments: [
						{ id: 'img-1', kind: 'image', name: 'foto.png', size: 1, base64: 'AAA', tokens: 1 }
					]
				}),
				{ newId: 'draft-1', now: 100 }
			);
			const received: CustomEvent<ProjectDraft>[] = [];
			host.addEventListener(PROJECT_DRAFT_RESTORE_EVENT, (event) => {
				received.push(event as CustomEvent<ProjectDraft>);
			});
			restoreProjectDraft(draft);
			const detail = received[0]?.detail;
			assert.ok(detail, 'evento emesso');
			assert.equal(detail.id, draft.id);
			assert.deepEqual(detail.segments, draft.segments);
			detail.attachments[0].name = 'cambiato.png';
			assert.equal(draft.attachments[0].name, 'foto.png', 'il dettaglio e una copia');
		} finally {
			if (previous === undefined) delete scope.window;
			else scope.window = previous;
		}
	});

	it('il titolo usa la prima riga utile e ripiega sul primo allegato', () => {
		assert.equal(
			draftTitle({
				text: '\n  Quando trascino   un brano\nseconda riga',
				attachments: []
			}),
			'Quando trascino un brano'
		);
		assert.equal(
			draftTitle({
				text: '   ',
				attachments: [
					{ id: 'f-1', kind: 'file', name: 'appunti.pdf', size: 1, path: '/tmp/appunti.pdf', tokens: 1 }
				]
			}),
			'appunti.pdf'
		);
		assert.equal(draftTitle({ text: '', attachments: [] }), '');
	});
});
