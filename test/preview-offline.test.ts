/**
 * PERF-012, PF-P1/P3/P4: le anteprime generate da Studio non chiedono nulla
 * alla rete, e la precompilazione esiste solo quando Babel non servirebbe.
 *
 * La posizione dell'errore di sintassi resta quella di Babel perche' il
 * percorso di ripiego usa Babel stesso: qui si verifica che *ogni* sorgente che
 * Babel rifiuta faccia fallire la precompilazione, cosi' quella posizione non
 * viene mai sostituita da una posizione diversa di esbuild.
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	adaptPreviewDocument,
	preparePrototype,
	renderPreparedPrototype
} from '../src/lib/prototype/wrapper.ts';
import { buildPreviewHarnessScript } from '../src/lib/prototype/harness.ts';
import { transformPrototypeDirect } from '../src/lib/prototype/precompile.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Un riferimento che la WebView caricherebbe davvero: `xmlns="http://www.w3.org/2000/svg"`
// non e' rete, un `src`, un `href` o un `url(...)` verso http si'.
const NETWORK_REFERENCE = /(?:src|href)=["']https?:\/\/|url\(\s*["']?https?:\/\//g;

function networkUrls(html: string): string[] {
	return [...html.matchAll(NETWORK_REFERENCE)].map((match) => match[0]);
}

const COMPONENT = `import { useState } from 'react';
import { Calendar } from 'lucide-react';

export default function Card() {
	const [n, setN] = useState<string>('uno');
	return (
		<div className="p-4 rounded-xl">
			<Calendar />
			<span>{n}</span>
		</div>
	);
}
`;

const MARKUP = `<div class="p-4"><span>Ciao €</span></div>`;

describe('anteprime offline: librerie locali e precompilazione (PF-P1, PF-P3)', () => {
	it('il componente generato non nomina la rete e usa /_vendor/', () => {
		const prepared = preparePrototype('Card', COMPONENT);
		assert.equal(prepared.kind, 'component');
		const html = renderPreparedPrototype(prepared, 'Card', {
			legacy: false,
			compiledJs: 'function Card() { return React.createElement("div"); }'
		});
		assert.deepEqual(networkUrls(html), [], 'nessun riferimento di rete');
		assert.ok(html.includes('/_vendor/react-18.3.1.production.min.js'));
		assert.ok(html.includes('/_vendor/react-dom-18.3.1.production.min.js'));
		assert.ok(html.includes('/_vendor/lucide-1.52.0.js'));
		assert.ok(!html.includes('babel'), 'con il codice compilato Babel non entra nel documento');
	});

	it('il frammento HTML usa il Tailwind locale', () => {
		const prepared = preparePrototype('Blocco', MARKUP);
		assert.equal(prepared.kind, 'markup');
		const html = renderPreparedPrototype(prepared, 'Blocco', { legacy: false });
		assert.deepEqual(networkUrls(html), []);
		assert.ok(html.includes('/_vendor/tailwind-3.4.17.js'));
	});

	it('l\'interruttore legacy richiede i CDN come prima', () => {
		const prepared = preparePrototype('Card', COMPONENT);
		const html = renderPreparedPrototype(prepared, 'Card', { legacy: true });
		assert.ok(html.includes('https://unpkg.com/react@18.3.1/umd/react.production.min.js'));
		assert.ok(html.includes('https://cdn.tailwindcss.com/3.4.17'));
		assert.ok(html.includes('babel.min.js'));
	});

	it('un documento completo dell\'estensione viene riscritto sul vendor locale', () => {
		// L'estensione salva il file con i CDN (resta apribile anche fuori da
		// Studio); pubblicandolo in modalita\' nuova i riferimenti diventano locali.
		const document = `<!doctype html><html><head>
<script src="https://unpkg.com/react@18.3.1/umd/react.production.min.js"></script>
<script src="https://cdn.tailwindcss.com/3.4.17"></script>
</head><body><p>ok</p></body></html>`;
		const prepared = preparePrototype('Doc', document);
		assert.equal(prepared.kind, 'document');
		const html = renderPreparedPrototype(prepared, 'Doc', { legacy: false });
		assert.deepEqual(networkUrls(html), []);
		assert.ok(html.includes('/_vendor/react-18.3.1.production.min.js'));
		const back = adaptPreviewDocument(html, true);
		assert.ok(back.includes('https://unpkg.com/react@18.3.1/umd/react.production.min.js'));
	});

	it('snapshot e conferma non chiedono html-to-image alla rete', () => {
		const local = buildPreviewHarnessScript('id-1', true, false);
		assert.ok(local.includes('/_vendor/html-to-image-1.11.13.js'));
		assert.deepEqual(networkUrls(local), []);
		const legacy = buildPreviewHarnessScript('id-1', true, false, { legacy: true });
		assert.ok(legacy.includes('https://unpkg.com/html-to-image@1.11.13/dist/html-to-image.js'));
	});
});

describe('precompilazione TSX: fallback esattamente quando Babel rifiuta (PF-P3)', () => {
	let babel: { transform(code: string, options: unknown): unknown };
	before(() => {
		// Lo stesso file servito a `/_vendor/babel-standalone-7.29.9.min.js`: la posizione degli
		// errori che l'agente vede e' quella di Babel, quindi il confronto e'
		// contro quella libreria e non contro una copia fedele scritta a mano.
		const source = readFileSync(join(ROOT, 'static/preview-vendor/babel.min.js'), 'utf8');
		const sandbox: Record<string, unknown> = { console, setTimeout, clearTimeout };
		sandbox.globalThis = sandbox;
		sandbox.window = sandbox;
		sandbox.self = sandbox;
		createContext(sandbox);
		runInContext(source, sandbox, { filename: 'babel.min.js' });
		const loaded = sandbox.Babel;
		assert.ok(loaded && typeof loaded === 'object' && 'transform' in loaded);
		babel = loaded as typeof babel;
		assert.equal(typeof babel.transform, 'function');
	});

	function babelRejects(code: string): boolean {
		try {
			babel.transform(code, {
				presets: [['typescript', { allExtensions: true, isTSX: true }], 'react'],
				filename: 'x.tsx'
			});
			return false;
		} catch {
			return true;
		}
	}

	it('il componente valido si compila e non richiede Babel', async () => {
		const prepared = preparePrototype('Card', COMPONENT);
		assert.equal(prepared.kind, 'component');
		const result = await transformPrototypeDirect(prepared.cleanedCode);
		assert.equal(result.ok, true);
		if (!result.ok) return;
		assert.ok(result.code.includes('React.createElement'));
		assert.ok(!/className=/.test(result.code), 'il JSX e\' sparito');
		assert.equal(babelRejects(prepared.cleanedCode), false);
	});

	it('ogni sorgente rotto per Babel fa fallire la precompilazione', async () => {
		const broken = [
			'const A = () => <div><span></div>;',
			'const x = <div>{foo(}</div>;',
			"const A = () => <div className='a' /;",
			'const A = () => <div>{a.}</div>;',
			'const A = () => <div>{"unterminated</div>;'
		];
		for (const code of broken) {
			assert.equal(babelRejects(code), true, `Babel deve rifiutare: ${code}`);
			const prepared = preparePrototype('Rotto', code);
			assert.equal(prepared.kind, 'component');
			const result = await transformPrototypeDirect(prepared.cleanedCode);
			assert.equal(result.ok, false, `la precompilazione deve fallire: ${code}`);
		}
	});

	it('la posizione dell\'errore nel percorso di ripiego e\' quella di Babel', () => {
		const code = 'const A = () => <div><span></div>;';
		let position: { line: number; column: number } | null = null;
		try {
			babel.transform(code, {
				presets: [['typescript', { allExtensions: true, isTSX: true }], 'react'],
				filename: 'x.tsx'
			});
		} catch (error) {
			// Babel allega `loc` all'errore: e' la forma documentata della libreria.
			// L'errore nasce nel realm della vm: `instanceof Object` sarebbe falso,
			// la forma si controlla con `typeof` e `in`.
			const loc = typeof error === 'object' && error !== null && 'loc' in error ? error.loc : null;
			position =
				loc && typeof loc === 'object' && 'line' in loc && 'column' in loc
					? { line: Number(loc.line), column: Number(loc.column) }
					: null;
		}
		assert.ok(position, 'Babel riporta la posizione');
		// Nel documento di ripiego il codice gira dentro Babel: la posizione
		// riportata all'agente e' questa, senza una seconda mappatura.
		const prepared = preparePrototype('Rotto', code);
		const html = renderPreparedPrototype(prepared, 'Rotto', { legacy: false });
		assert.ok(html.includes('/_vendor/babel-standalone-7.29.9.min.js'));
		assert.ok(html.includes('type="text/babel"'));
	});
});
