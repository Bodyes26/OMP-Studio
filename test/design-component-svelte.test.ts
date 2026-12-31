// SD-049…051: l'agente corregge i sorgenti, non il JS generato.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { componentPages } from '../extensions/design/component.ts';

it('segnala il file e la posizione degli errori del componente e dei moduli con rune', async () => {
	const page = componentPages(process.cwd());
	await assert.rejects(page({ path: 'Broken.svelte', code: '<script>\nlet n = $state(;\n</script>' }), /Broken\.svelte:2:\d+/);
	for (const ext of ['ts', 'js']) {
		const path = `bad.svelte.${ext}`;
		await assert.rejects(page({
			framework: 'svelte', code: `<script>import {x} from './${path}'</script><p>{x}</p>`,
			files: [{ path, code: 'export const = 1;' }]
		}), new RegExp(`bad\\.svelte\\.${ext}:1:\\d+`));
	}
});

it('non applica una variante a un punto ambiguo o non più presente', async () => {
	const page = componentPages(process.cwd());
	for (const find of ['Uno', 'Due']) {
		await assert.rejects(page({ framework: 'svelte', code: '<div>Uno Uno</div>', edits: [{ find, replace: 'Tre' }] }), /match exactly once/);
	}
});
