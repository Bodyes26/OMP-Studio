import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	attachmentReference,
	branchReference,
	commitReference,
	folderReference,
	formatReference,
	findMalformedReferences,
	findReferences,
	messageReference,
	parseCompositeLocator,
	parseReference,
	parseReferenceAt,
	parseSymbolLocator,
	previewReference,
	projectReference,
	symbolLocator,
	taskReference,
	toolReference
} from '../src/lib/agent/referenceSyntax.ts';

describe('riferimenti condivisi: sintassi canonica @ref', () => {
	it('formatta e riconosce ogni tipo con locator semplice o tra virgolette', () => {
		const targets = [
			{ kind: 'file' as const, locator: 'src/lib/a.ts' },
			folderReference('src/lib'),
			{ kind: 'symbol' as const, locator: symbolLocator('src/lib/a.ts', 'compose', 12) },
			taskReference('task-1'),
			messageReference('sess-1', 4),
			toolReference('sess-1', 'call-9'),
			branchReference('feature/ramo'),
			commitReference('abc123def'),
			attachmentReference('att-1'),
			projectReference('project-1'),
			previewReference('sess-1', 'prev-1')
		];
		for (const target of targets) {
			const wire = formatReference(target);
			assert.ok(wire.startsWith('@ref:'), wire);
			assert.deepEqual(parseReference(wire), target, wire);
		}

		const spaced = { kind: 'file' as const, locator: 'src/My File.ts' };
		const wire = formatReference(spaced);
		assert.equal(wire, '@ref:file:"src/My File.ts"');
		assert.deepEqual(parseReference(wire), spaced);

		const endingPunct = folderReference('docs/v1.');
		assert.equal(formatReference(endingPunct), '@ref:folder:"docs/v1."');
		assert.deepEqual(parseReference(formatReference(endingPunct)), endingPunct);
	});

	it('trova piu riferimenti in ordine e lascia fuori punteggiatura e parole nude', () => {
		const text = 'Cita @ref:task:t1, poi (@ref:branch:main) e @composer senza sceglierlo. Email x@ref:task:t2.';
		const refs = findReferences(text);
		assert.deepEqual(
			refs.map((r) => [r.kind, r.locator]),
			[
				['task', 't1'],
				['branch', 'main']
			]
		);
		assert.equal(refs[0].raw, '@ref:task:t1');
		assert.deepEqual(findReferences('@composer e @ref:sconosciuto:x'), []);
	});

	it('riconosce virgolette con spazi e non chiude un riferimento rotto', () => {
		const text = 'vedi @ref:file:"src/My File.ts" e @ref:task:ok';
		assert.deepEqual(
			findReferences(text).map((r) => [r.kind, r.locator]),
			[
				['file', 'src/My File.ts'],
				['task', 'ok']
			]
		);
		assert.equal(parseReference('@ref:file:"senza chiusura'), null);
		const malformed = findMalformedReferences('ok @ref:file:"rotto\n@ref:bogus:x');
		assert.equal(malformed.length, 2);
		assert.ok(malformed.every((m) => m.raw.startsWith('@ref:')));
	});

	it('separatori compositi e simboli restano reversibili', () => {
		assert.equal(symbolLocator('src/a.ts', 'wave', 7), 'src/a.ts#wave@7');
		assert.deepEqual(parseSymbolLocator('src/a.ts#wave@7'), { path: 'src/a.ts', name: 'wave', line: 7 });
		assert.deepEqual(parseSymbolLocator('src/a.ts#wave'), { path: 'src/a.ts', name: 'wave' });
		assert.equal(parseSymbolLocator('senza-grondiglia'), null);

		assert.equal(messageReference('sess-1', 4).locator, 'sess-1#4');
		assert.deepEqual(parseCompositeLocator('sess-1#4'), { sessionId: 'sess-1', id: '4' });
		assert.deepEqual(parseCompositeLocator('sess-1#prev:2'), { sessionId: 'sess-1', id: 'prev:2' });
		assert.equal(parseCompositeLocator('senza-id'), null);
	});

	it('parseReferenceAt non accetta testo residuo e formatReference rifiuta tipi ignoti', () => {
		const parsed = parseReferenceAt('x @ref:task:t1 y', 2);
		assert.equal(parsed?.locator, 't1');
		assert.equal(parsed?.end, 14);
		assert.equal(parseReference('@ref:task:t1 extra'), null);
		assert.throws(() => formatReference({ kind: 'boh' as never, locator: 'x' }));
	});
});
