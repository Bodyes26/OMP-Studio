import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generatedMedia, mediaMime } from '../src/lib/agent/tools/media.ts';

describe('OMP-10: file generati da media.* dentro eval', () => {
	const cell = (mediaPaths: unknown, extra = {}) => ({
		toolName: 'eval', running: false, result: { details: { mediaPaths } }, ...extra
	});

	it('riconosce il tipo dal nome e non ripete un file usato da due celle', () => {
		const media = generatedMedia([
			cell(['/t/voce.MP3', '/t/clip.mp4']),
			cell(['/t/voce.MP3', 'C:\\t\\sedia.glb', '/t/scena.usdz'])
		]);
		assert.deepEqual(media.map(({ path, kind }) => [path, kind]), [
			['/t/voce.MP3', 'audio'],
			['/t/clip.mp4', 'video'],
			['C:\\t\\sedia.glb', 'model'],
			['/t/scena.usdz', null]
		]);
		assert.equal(mediaMime('/t/voce.MP3'), 'audio/mpeg');
	});

	it('aspetta la fine della cella e ignora gli altri strumenti', () => {
		assert.deepEqual(generatedMedia([
			cell(['/t/a.mp3'], { running: true }),
			cell(['/t/b.mp3'], { toolName: 'bash' }),
			cell(undefined),
			{ toolName: 'eval', running: false }
		]), []);
	});
});
