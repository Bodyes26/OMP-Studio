/**
 * Editor foto del composer (CMP-045..048):
 * - geometria normalizzata, ritaglio, spostamento e legenda ordinata;
 * - menzioni `@foto[nome#n]` che non vengono scambiate per file;
 * - numerazione stabile, annullamento, censura non rimovibile e percorso
 *   sorgente omesso nelle copie censurate.
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Le coordinate normalizzate sono somme in virgola mobile: si confrontano a 1e-9.
const rounded = <T>(value: T): T =>
	JSON.parse(JSON.stringify(value, (_key, n) => (typeof n === 'number' ? Math.round(n * 1e9) / 1e9 : n)));
import { matchFileMentionAt } from '../src/lib/agent/fileMentionSyntax.ts';
import {
	FULL_RECT,
	clampAnnotationToBounds,
	formatPhotoMention,
	formatPhotoNotesBlock,
	findPhotoMentions,
	findSpokenPhotoReferences,
	hasPhotoMention,
	intersectRects,
	moveAnnotation,
	normalizeDragRect,
	orderedLegend,
	photoMentionNumbersFor,
	remapAnnotationsToCrop,
	wrapTextLines,
	type PhotoAnnotation,
	type PhotoNoteLabels
} from '../src/lib/agent/photoEditorModel.ts';
import {
	buildUpdatedPhotoAttachment,
	photoEditor,
	registerPhotoDesignBridge,
	type PhotoEditSession
} from '../src/lib/agent/photoEditor.svelte.ts';
import type { ComposerAttachment } from '../src/lib/agent/components/AttachmentThumb.svelte';
import type { ImageContent } from '../src/lib/agent/wire.ts';

const ATTACHMENT: ComposerAttachment = {
	id: 'img-1',
	kind: 'image',
	name: 'schermata app.png',
	size: 1200,
	url: 'data:image/png;base64,AAAA',
	mimeType: 'image/png',
	base64: 'AAAA',
	path: '/tmp/originale/schermata.png',
	tokens: 1600
};

function seedSession(): PhotoEditSession {
	photoEditor.close();
	photoEditor.active = true;
	photoEditor.status = 'ready';
	photoEditor.session = {
		attachment: { ...ATTACHMENT },
		sourceDataUrl: ATTACHMENT.url!,
		width: 1000,
		height: 500,
		crop: { ...FULL_RECT },
		annotations: [],
		nextN: 1,
		redacted: false,
		history: [],
		seq: 0
	};
	return photoEditor.session as PhotoEditSession;
}

beforeEach(() => {
	photoEditor.close();
});

describe('foto: menzioni e riferimenti', () => {
	it('la menzione @foto non viene scambiata per un file dal parser del composer', () => {
		for (const name of ['schermata.png', 'la mia foto.jpg', 'senza spazi.png']) {
			const token = formatPhotoMention(name, 2);
			assert.ok(token.startsWith('@foto['));
			assert.equal(matchFileMentionAt(token), null, `file parser non deve leggere ${token}`);
			const spans = findPhotoMentions(`guarda ${token} e correggi`);
			assert.equal(spans.length, 1);
			assert.equal(spans[0].n, 2);
			assert.equal(spans[0].raw, token);
		}
	});

	it('riconosce i richiami anche con testo scritto prima e filtra per foto', () => {
		const text =
			'prima ' +
			formatPhotoMention('schermata app.png', 2) +
			' poi ' +
			formatPhotoMention('schermata app.png', 1) +
			' e ' +
			formatPhotoMention('altra.png', 3) +
			' ancora 1';
		assert.deepEqual(photoMentionNumbersFor(text, 'schermata app.png'), [1, 2]);
		assert.deepEqual(photoMentionNumbersFor(text, 'altra.png'), [3]);
		assert.equal(hasPhotoMention(text, 'schermata app.png', 2), true);
		assert.equal(hasPhotoMention(text, 'schermata app.png', 3), false);
		assert.equal(findPhotoMentions(text)[0].start, text.indexOf('@'));
	});

	it('riconosce i riferimenti pronunciati punto/area/ellisse', () => {
		const refs = findSpokenPhotoReferences('sul punto 1 e area 2, poi ellisse 3 e riquadro 4');
		assert.deepEqual(
			refs.map((r) => [r.kind, r.n]),
			[
				['point', 1],
				['area', 2],
				['area', 3],
				['area', 4]
			]
		);
	});
});

describe('foto: geometria e ritaglio', () => {
	it('normalizza il rettangolo trascinato e lo limita all immagine', () => {
		assert.deepEqual(rounded(normalizeDragRect(0.8, 0.9, 0.2, -0.1)), {
			x: 0.2,
			y: 0,
			width: 0.6,
			height: 0.9
		});
		assert.equal(rounded(intersectRects({ x: 0, y: 0, width: 0.5, height: 0.5 }, { x: 0.4, y: 0.4, width: 0.5, height: 0.5 })?.width), 0.1);
		assert.equal(intersectRects({ x: 0, y: 0, width: 0.1, height: 0.1 }, { x: 0.5, y: 0.5, width: 0.1, height: 0.1 }), null);
	});

	it('sposta le annotazioni restando nei limiti del ritaglio', () => {
		const bounds = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
		const point: PhotoAnnotation = { id: 'p', kind: 'point', n: 1, x: 0.3, y: 0.3, text: '' };
		const movedPoint = moveAnnotation(point, -0.5, 2, bounds);
		assert.deepEqual(movedPoint, { ...point, x: 0.2, y: 0.7 });
		const box: PhotoAnnotation = { id: 'r', kind: 'rect', n: 2, x: 0.4, y: 0.4, width: 0.2, height: 0.2, text: '' };
		const movedBox = moveAnnotation(box, 1, -1, bounds);
		assert.deepEqual(rounded(movedBox), { ...box, x: 0.5, y: 0.2 });
		const arrow: PhotoAnnotation = { id: 'a', kind: 'arrow', x1: 0.3, y1: 0.3, x2: 0.4, y2: 0.4, text: '' };
		const movedArrow = moveAnnotation(arrow, 1, 0, bounds);
		// La freccia arriva al bordo destro (0.7) mantenendo la sua lunghezza (0.1).
		assert.equal(movedArrow.kind === 'arrow' && rounded(movedArrow.x1), 0.6);
		assert.equal(movedArrow.kind === 'arrow' && rounded(movedArrow.x2), 0.7);
	});

	it('riporta e taglia le annotazioni nelle coordinate della copia ritagliata', () => {
		const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
		const annotations: PhotoAnnotation[] = [
			{ id: 'inside', kind: 'point', n: 1, x: 0.5, y: 0.5, text: 'centro' },
			{ id: 'outside', kind: 'point', n: 2, x: 0.1, y: 0.1, text: '' },
			{ id: 'box', kind: 'rect', n: 3, x: 0.25, y: 0.5, width: 0.5, height: 0.25, text: 'riquadro' },
			{
				id: 'secret',
				kind: 'blackout',
				x: 0.5,
				y: 0.5,
				width: 0.25,
				height: 0.25
			},
			{ id: 'label', kind: 'label', x: 0.75, y: 0.25, text: 'nome' }
		];
		const remapped = remapAnnotationsToCrop(annotations, crop);
		assert.deepEqual(
			remapped.map((a) => a.id),
			['inside', 'box', 'secret', 'label']
		);
		assert.deepEqual(remapped[0], { ...annotations[0], x: 0.5, y: 0.5 });
		assert.deepEqual(remapped[1], { ...annotations[2], x: 0, y: 0.5, width: 1, height: 0.5 });
		assert.deepEqual(remapped[2], { ...annotations[3], x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
		assert.deepEqual(remapped[3], { ...annotations[4], x: 1, y: 0 });
	});

	it('limita un annotazione appena creata al ritaglio', () => {
		const shape = clampAnnotationToBounds(
			{ id: 'x', kind: 'ellipse', n: 1, x: 0.1, y: 0.1, width: 0.4, height: 0.4, text: '' },
			{ x: 0.2, y: 0.2, width: 0.5, height: 0.5 }
		);
		assert.deepEqual(shape, { id: 'x', kind: 'ellipse', n: 1, x: 0.2, y: 0.2, width: 0.3, height: 0.3, text: '' });
	});
});

describe('foto: legenda e note', () => {
	it('ordina i numeri e lascia gli altri in ordine di creazione', () => {
		const annotations: PhotoAnnotation[] = [
			{ id: 'label', kind: 'label', x: 0.1, y: 0.1, text: 'Nome' },
			{ id: 'p2', kind: 'point', n: 2, x: 0.5, y: 0.5, text: '' },
			{ id: 'p1', kind: 'ellipse', n: 1, x: 0.2, y: 0.2, width: 0.2, height: 0.2, text: '' },
			{ id: 'blackout', kind: 'blackout', x: 0.6, y: 0.6, width: 0.1, height: 0.1 }
		];
		assert.deepEqual(
			orderedLegend(annotations).map((a) => a.id),
			['p1', 'p2', 'label', 'blackout']
		);
	});

	it('manda a capo note e nomi senza perdere le righe esplicite', () => {
		assert.deepEqual(wrapTextLines('uno due tre quattro cinque sei', 8), ['uno due', 'tre', 'quattro', 'cinque', 'sei']);
		assert.deepEqual(wrapTextLines('prima\n\nseconda', 20), ['prima', '', 'seconda']);
	});

	it('formatta il blocco note per l agente escludendo la censura', () => {
		const labels: PhotoNoteLabels = {
			point: 'punto',
			rect: 'riquadro',
			ellipse: 'ellisse',
			arrow: 'freccia',
			label: 'nome',
			note: 'nota',
			blackout: 'censura',
			noNote: 'nessuna nota'
		};
		const block = formatPhotoNotesBlock(
			'schermata.png',
			[
				{ id: 'b', kind: 'blackout', x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
				{ id: 'p', kind: 'point', n: 1, x: 0.5, y: 0.25, text: 'cambia qui' },
				{ id: 'r', kind: 'rect', n: 2, x: 0.1, y: 0.1, width: 0.3, height: 0.2, text: '' }
			],
			labels
		);
		assert.match(block, /<photo-notes image="schermata\.png">/);
		assert.match(block, /\[1\] punto @ 50%,25% — cambia qui/);
		assert.match(block, /\[2\] riquadro @ 10%,10% 30%×20% — nessuna nota/);
		assert.doesNotMatch(block, /censura/);
	});
});

describe('foto: sessione, numerazione, undo e censura', () => {
	it('numera in ordine, mantiene i numeri stabili finche restano punti e riparte da 1 a vuoto', () => {
		const s = seedSession();
		const p1 = photoEditor.addAnnotation('point', { x: 0.2, y: 0.2 });
		const r2 = photoEditor.addAnnotation('rect', { x: 0.3, y: 0.3 }, { x: 0.5, y: 0.5 });
		const black = photoEditor.addAnnotation('blackout', { x: 0.6, y: 0.1 }, { x: 0.8, y: 0.3 });
		assert.equal(p1?.kind === 'point' && p1.n, 1);
		assert.equal(r2?.kind === 'rect' && r2.n, 2);
		assert.equal(black?.kind, 'blackout');
		assert.equal(s.nextN, 3);

		photoEditor.removeAnnotation(p1!.id);
		assert.equal(s.nextN, 3, 'gli altri richiami restano con il loro numero');
		const p3 = photoEditor.addAnnotation('ellipse', { x: 0.1, y: 0.6 }, { x: 0.2, y: 0.7 });
		assert.equal(p3?.kind === 'ellipse' && p3.n, 3);

		photoEditor.removeAnnotation(r2!.id);
		photoEditor.removeAnnotation(p3!.id);
		assert.equal(s.nextN, 1, 'senza richiami numerati il prossimo riparte da 1');
	});

	it('annulla creazione, spostamento, testo e ritaglio con istantanee complete', () => {
		const s = seedSession();
		const p = photoEditor.addAnnotation('point', { x: 0.1, y: 0.1 })!;
		photoEditor.updateAnnotationText(p.id, 'primo');
		assert.equal((s.annotations[0] as Extract<PhotoAnnotation, { kind: 'point' }>).text, 'primo');

		photoEditor.pushHistory();
		photoEditor.moveAnnotationById(p.id, 0.2, 0.2);
		assert.equal(rounded((s.annotations[0] as Extract<PhotoAnnotation, { kind: 'point' }>).x), 0.3);
		assert.equal(photoEditor.undo(), true);
		assert.equal((s.annotations[0] as Extract<PhotoAnnotation, { kind: 'point' }>).x, 0.1);

		photoEditor.pushHistory();
		photoEditor.updateAnnotationText(p.id, 'secondo');
		assert.equal(photoEditor.undo(), true);
		assert.equal((s.annotations[0] as Extract<PhotoAnnotation, { kind: 'point' }>).text, 'primo');

		const outside = photoEditor.addAnnotation('point', { x: 0.9, y: 0.9 })!;
		assert.equal(photoEditor.undo(), true);
		assert.equal(s.annotations.some((a) => a.id === outside.id), false);
		assert.equal(s.nextN, 2);
	});

	it('applica il ritaglio scartando cio che resta fuori e lo annulla interamente', () => {
		const s = seedSession();
		photoEditor.addAnnotation('point', { x: 0.1, y: 0.1 });
		photoEditor.addAnnotation('point', { x: 0.5, y: 0.5 });
		assert.equal(photoEditor.applyCrop({ x: 0.4, y: 0.4, width: 0.0001, height: 0.5 }), false, 'troppo piccolo');
		assert.equal(photoEditor.applyCrop({ x: 0.4, y: 0.4, width: 0.4, height: 0.4 }), true);
		assert.equal(s.annotations.length, 1);
		assert.deepEqual(s.crop, { x: 0.4, y: 0.4, width: 0.4, height: 0.4 });
		assert.equal(photoEditor.undo(), true);
		assert.equal(s.annotations.length, 2);
		assert.deepEqual(s.crop, FULL_RECT);
	});

	it('inserisce il richiamo nel composer e chiude pulendo tutto al cambio progetto', () => {
		const s = seedSession();
		const p = photoEditor.addAnnotation('point', { x: 0.3, y: 0.3 })!;
		const mentions: string[] = [];
		(photoEditor as unknown as { onMentionCb: (text: string) => void }).onMentionCb = (text) =>
			mentions.push(text);
		const text = photoEditor.mentionAnnotation(p.id);
		assert.equal(text, '@foto[schermata app.png#1]');
		assert.deepEqual(mentions, ['@foto[schermata app.png#1]']);
		assert.equal(photoEditor.highlighted, 1);
		assert.equal(photoEditor.lastMention, text);

		photoEditor.syncComposerText(`vedi ${text}`);
		assert.equal(photoEditor.composerText, 'vedi @foto[schermata app.png#1]');

		photoEditor.close();
		assert.equal(photoEditor.active, false);
		assert.equal(photoEditor.session, null);
		assert.equal(photoEditor.status, 'idle');
		assert.equal(photoEditor.composerText, '');
		assert.equal(photoEditor.highlighted, null);
		assert.equal(s.annotations.length, 1);
		assert.equal(photoEditor.mentionAnnotation(p.id), null);
	});

	it('la copia censurata non porta il percorso sorgente, quella normale si', () => {
		const prepared: ImageContent = { type: 'image', data: 'AAAA', mimeType: 'image/png' };
		const censored = buildUpdatedPhotoAttachment(ATTACHMENT, prepared, true);
		assert.equal(Object.hasOwn(censored, 'path'), false, 'nessun percorso della sorgente censurata');
		assert.equal(censored.id, ATTACHMENT.id);
		assert.equal(censored.name, ATTACHMENT.name);
		assert.equal(censored.mimeType, 'image/png');
		assert.equal(censored.base64, 'AAAA');
		assert.equal(censored.url, 'data:image/png;base64,AAAA');
		assert.equal(censored.size, 3);

		const normal = buildUpdatedPhotoAttachment(ATTACHMENT, prepared, false);
		assert.equal(normal.path, ATTACHMENT.path);
	});

	it('non riassegna un numero ancora citato nel testo del composer', () => {
		const s = seedSession();
		// Un richiamo #1 gia' scritto non viene occupato dal nuovo punto.
		photoEditor.syncComposerText(`vedi ${formatPhotoMention('schermata app.png', 1)}`);
		const p1 = photoEditor.addAnnotation('point', { x: 0.2, y: 0.2 })!;
		assert.equal(p1.kind === 'point' && p1.n, 2);

		// Cancellato il punto, il testo cita #2: il primo numero libero e' 1,
		// il secondo salta il 2 ancora richiamato.
		photoEditor.syncComposerText(`vedi ${formatPhotoMention('schermata app.png', 2)}`);
		photoEditor.removeAnnotation(p1.id);
		const a = photoEditor.addAnnotation('point', { x: 0.3, y: 0.3 })!;
		assert.equal(a.kind === 'point' && a.n, 1);
		const b = photoEditor.addAnnotation('point', { x: 0.4, y: 0.4 })!;
		assert.equal(b.kind === 'point' && b.n, 3);
		assert.equal(s.nextN, 4);
	});

	it('blocca le modifiche mentre il salvataggio e in corso', async () => {
		const s = seedSession();
		const black = photoEditor.addAnnotation('blackout', { x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 })!;
		// save() segna `saving` prima del primo await: in Node il rendering fallisce
		// ma il blocco delle mutazioni deve valere gia' da quel momento.
		const pending = photoEditor.save();
		assert.equal(photoEditor.saving, true);
		assert.equal(photoEditor.removeAnnotation(black.id), false);
		assert.equal(photoEditor.addAnnotation('point', { x: 0.5, y: 0.5 }), null);
		assert.equal(photoEditor.applyCrop({ x: 0, y: 0, width: 0.5, height: 0.5 }), false);
		assert.equal(photoEditor.undo(), false);
		await pending;
		assert.equal(photoEditor.saving, false);
		assert.equal(s.annotations.length, 1, 'la censura resta nella sessione');
	});

	it('espone i richiami numerati per palette e trascinamento', () => {
		const s = seedSession();
		const p = photoEditor.addAnnotation('point', { x: 0.2, y: 0.2 })!;
		const r = photoEditor.addAnnotation('rect', { x: 0.3, y: 0.3 }, { x: 0.5, y: 0.5 })!;
		assert.equal(photoEditor.mentionText(p.id), '@foto[schermata app.png#1]');
		assert.equal(photoEditor.mentionText(r.id), '@foto[schermata app.png#2]');
		assert.deepEqual(
			photoEditor.mentionTargets().map((t) => [t.n, t.kind, t.wire]),
			[
				[1, 'point', '@foto[schermata app.png#1]'],
				[2, 'rect', '@foto[schermata app.png#2]']
			]
		);
		assert.equal(photoEditor.mentionTargets().length, 2);
		assert.equal(s.annotations.length, 2);
	});

	it('registra il ponte Design solo quando esiste e lo scollega', () => {
		let called = 0;
		const off = registerPhotoDesignBridge({
			openPhoto: () => {
				called += 1;
			}
		});
		assert.equal(photoEditor.designAvailable, true);
		off();
		assert.equal(photoEditor.designAvailable, false);
		assert.equal(called, 0);
	});
});
