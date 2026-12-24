import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	fileReferenceRangeLabel,
	inlineReferenceFromCanonical,
	parseInlineCodeReference,
	parseInlineLinkReference,
	splitInlineText
} from '../src/lib/agent/markdownReferences.ts';
import { lexMarkdownInlineWithMentions, type Token } from '../src/lib/agent/markdown.ts';
import { parseUserMessageParts } from '../src/lib/agent/userMessageFormat.ts';

describe('Riferimenti nelle risposte (CMP-040..044)', () => {
	it('riconosce file con riga, intervallo e codifica href', () => {
		const single = parseInlineCodeReference('src/lib/agent/markdown.ts:42');
		assert.equal(single?.kind, 'file');
		if (single?.kind === 'file') {
			assert.equal(single.path, 'src/lib/agent/markdown.ts');
			assert.equal(single.startLine, 42);
			assert.equal(single.endLine, null);
		}
		const range = parseInlineCodeReference('src/lib/agent/markdown.ts#L12-L27');
		assert.equal(range?.kind, 'file');
		if (range?.kind === 'file') {
			assert.equal(range.path, 'src/lib/agent/markdown.ts');
			assert.equal(range.startLine, 12);
			assert.equal(range.endLine, 27);
			assert.equal(fileReferenceRangeLabel(range), '12–27');
		}
		const link = parseInlineLinkReference('src/lib/My%20File.ts%3A8-10');
		assert.equal(link?.kind, 'file');
		if (link?.kind === 'file') {
			assert.equal(link.path, 'src/lib/My File.ts');
			assert.equal(link.startLine, 8);
			assert.equal(link.endLine, 10);
		}
	});

	it('non apre un nome ambiguo senza cartella', () => {
		assert.equal(parseInlineCodeReference('Editor.svelte'), null);
		assert.equal(parseInlineLinkReference('Editor.svelte'), null);
		const part = splitInlineText('vedi Editor.svelte in due punti');
		assert.deepEqual(part, [{ type: 'text', text: 'vedi Editor.svelte in due punti' }]);
	});

	it('lascia codice i comandi e le coppie con barra dentro un codespan', () => {
		for (const text of ['cat src/app.ts', 'npm test -- src/a.test.ts', 'key/value', 'a/b', 'ls src | grep ts']) {
			assert.equal(parseInlineCodeReference(text), null);
		}
		assert.equal(parseInlineCodeReference('./src/app.ts')?.kind, 'file');
	});

	it('distingue anteprime, commit e percorso impostazioni', () => {
		const preview = parseInlineCodeReference('proto/player.html');
		assert.equal(preview?.kind, 'preview');
		if (preview?.kind === 'preview') assert.equal(preview.path, 'proto/player.html');

		const explicitPreview = parseInlineLinkReference('preview://proto/seconda.html');
		assert.equal(explicitPreview?.kind, 'preview');
		if (explicitPreview?.kind === 'preview') assert.equal(explicitPreview.path, 'proto/seconda.html');

		const commit = parseInlineCodeReference('commit:a81e9df');
		assert.equal(commit?.kind, 'commit');
		if (commit?.kind === 'commit') assert.equal(commit.hash, 'a81e9df');

		const settings = parseInlineCodeReference('Impostazioni → Accesso agenti');
		assert.equal(settings?.kind, 'settings');
		if (settings?.kind === 'settings') assert.equal(settings.section, 'agentAccess');

		const settingsLink = parseInlineLinkReference('settings://agentAccess');
		assert.equal(settingsLink?.kind, 'settings');
	});

	it('converte i token canonici @ref: e non li inghiotte come @file', () => {
		const file = inlineReferenceFromCanonical('file', 'package.json', '@ref:file:package.json');
		assert.equal(file.kind, 'file');
		if (file.kind === 'file') assert.equal(file.path, 'package.json');

		const preview = inlineReferenceFromCanonical('preview', 'sess-1#prev-1', '@ref:preview:sess-1#prev-1');
		assert.equal(preview.kind, 'preview');
		if (preview.kind === 'preview') {
			assert.equal(preview.sessionId, 'sess-1');
			assert.equal(preview.previewId, 'prev-1');
		}

		const tokens: Token[] = lexMarkdownInlineWithMentions('vedi @ref:file:src/a.ts e @src/b.ts');
		const kinds = tokens.map((token) => token.type).filter((type) => type !== 'text');
		assert.deepEqual(kinds, ['canonicalReference', 'fileMention']);
	});

	it('tokenizza le citazioni brevi «...» solo nel messaggio utente', () => {
		const tokens: Token[] = lexMarkdownInlineWithMentions('prima «opzione B» poi il resto');
		const quote = tokens.find((token) => token.type === 'inlineQuote') as { text?: string } | undefined;
		assert.ok(quote);
		assert.equal(quote.text, 'opzione B');
	});

	it('riconosce percorsi completi in prosa ma non URL', () => {
		const parts = splitInlineText('Apri src/lib/a.ts:12 e guarda https://example.com/x/y.ts');
		const refs = parts.filter((part) => part.type === 'reference');
		assert.equal(refs.length, 1);
		assert.equal(refs[0].reference.kind, 'file');
		const joined = parts.map((part) => (part.type === 'text' ? part.text : '[ref]')).join('');
		assert.ok(joined.includes('https://example.com/x/y.ts'));
	});

	it('riconosce in prosa percorso impostazioni e commit esplicito', () => {
		const parts = splitInlineText('Vai in Impostazioni → Accesso agenti e apri commit a81e9df');
		const refs = parts.filter((part) => part.type === 'reference');
		assert.equal(refs.length, 2);
		assert.equal(refs[0].reference.kind, 'settings');
		if (refs[0].reference.kind === 'settings') assert.equal(refs[0].reference.section, 'agentAccess');
		assert.equal(refs[1].reference.kind, 'commit');
		if (refs[1].reference.kind === 'commit') assert.equal(refs[1].reference.hash, 'a81e9df');
	});

	it('separa citazioni a blocco e commento conservando le righe', () => {
		const parts = parseUserMessageParts('> prima riga\n> seconda riga\nrispondi cosi\n\n> altra\nfuori');
		assert.deepEqual(parts, [
			{ type: 'quote', text: 'prima riga\nseconda riga' },
			{ type: 'text', text: 'rispondi cosi' },
			{ type: 'quote', text: 'altra' },
			{ type: 'text', text: 'fuori' }
		]);
	});
});
