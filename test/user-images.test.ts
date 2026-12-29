import { it } from 'node:test';
import assert from 'node:assert/strict';
import { segmentsToWireText } from '../src/lib/agent/composerDoc.ts';
import { imageRefs, rememberImageRefs, type ImageRef } from '../src/lib/agent/userImages.ts';

it('CMP-089: distingue nomi uguali e richiami ripetuti anche con citazione e note', () => {
	const photos = [{ data: 'aaa' }, { data: 'bbb' }];
	const refs: ImageRef[] = [];
	const draft = segmentsToWireText([
		{ t: 'text', s: '  foto: ' },
		{ t: 'attachment', id: 1, label: 'foto' },
		{ t: 'text', s: ' e ' },
		{ t: 'attachment', id: 0, label: 'foto' },
		{ t: 'text', s: ', ingrandisci ' },
		{ t: 'attachmentRef', mode: 'ordinal', id: 1, label: 'la seconda' }
	], undefined, (id, start, end) => refs.push({ image: Number(id), start, end }));
	const message = `> foto\n\n${draft}\n\nNote`;
	rememberImageRefs(message, photos, draft, refs);
	assert.deepEqual(imageRefs(message, photos).map(r => [r.image, message.slice(r.start, r.end)]),
		[[1, 'foto'], [0, 'foto'], [1, 'la seconda']]);
	assert.deepEqual(imageRefs(message, photos.toReversed()), []);
	assert.deepEqual(imageRefs(message + ' diverso', photos), []);
});
