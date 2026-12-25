/**
 * Blocco ```svg disegnato in chat (GRA-017): solo se completo e ben formato, e
 * sempre attraverso la sanificazione e la CSP di `svgSandbox`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSvgBlock } from '../src/lib/agent/components/svgBlock.ts';
import { buildSandboxedSvgDocument } from '../src/lib/editor/svgSandbox.ts';

describe('blocco svg in chat', () => {
	it('uno script non arriva nel documento disegnato e la CSP blocca le risorse esterne', () => {
		const source =
			'<svg viewBox="0 0 220 120" onload="x()"><script>alert(1)</script><rect width="10" height="10"/></svg>';
		assert.deepEqual(parseSvgBlock(source), { width: 220, height: 120 });
		const document = buildSandboxedSvgDocument(source);
		assert.doesNotMatch(document, /<script|alert\(1\)|onload/i);
		assert.match(document, /default-src 'none'/);
		assert.match(document, /<rect/);
	});

	it('resta codice finche lo streaming non chiude la radice', () => {
		const full = '<svg viewBox="0 0 10 10"><g><path d="M0 0h10"/></g></svg>';
		for (let end = 1; end < full.length; end++) {
			assert.equal(parseSvgBlock(full.slice(0, end)), null, full.slice(0, end));
		}
		assert.notEqual(parseSvgBlock(full), null);
	});

	it('resta codice se non e un svg valido', () => {
		for (const source of [
			'<svg><g></svg>',
			'<svg width=10></svg>',
			'<div><svg/></div>',
			'<svg/><svg/>',
			'testo <svg></svg>',
			'<svg></svg> testo />'
		]) {
			assert.equal(parseSvgBlock(source), null, source);
		}
	});
});
