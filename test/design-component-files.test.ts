// SD-049…SD-051: file di progetto e moduli locali visti dalla compilazione
// dei componenti, senza uscire dal progetto e senza eseguire configurazioni.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPONENT_FILE_LIMITS, ComponentFiles } from '../extensions/design/component-files.ts';

const decoder = new TextDecoder();
const repo = fileURLToPath(new URL('..', import.meta.url));
const roots: string[] = [];

function project(files: Record<string, string> = {}): string {
	const root = mkdtempSync(join(tmpdir(), 'studio-component-files-'));
	roots.push(root);
	for (const [path, content] of Object.entries(files)) write(root, path, content);
	return root;
}

function write(root: string, path: string, content: string): void {
	const full = join(root, path);
	mkdirSync(dirname(full), { recursive: true });
	writeFileSync(full, content);
}

const text = (files: ComponentFiles, path: string): string => decoder.decode(files.read(path));

after(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('file virtuali e ingresso', () => {
	it('le sostituzioni in memoria vincono sul disco, compreso il file d ingresso', () => {
		const root = project({
			'src/App.svelte': '<p>disco</p>',
			'src/Child.svelte': '<p>figlio disco</p>'
		});
		const files = new ComponentFiles(root, [
			{ path: 'src/App.svelte', code: '<script>import Child from "./Child.svelte"</script><Child/>' },
			{ path: './src/Mock.ts', code: 'export const mock = 1;' }
		]);
		assert.equal(files.resolve('src/App.svelte', ''), 'src/App.svelte');
		assert.equal(files.resolve('./src/App.svelte', ''), 'src/App.svelte');
		assert.match(text(files, 'src/App.svelte'), /Child/);
		assert.equal(files.resolve('./Child.svelte', 'src/App.svelte'), 'src/Child.svelte');
		assert.equal(text(files, 'src/Child.svelte'), '<p>figlio disco</p>');
		assert.equal(files.resolve('src/Mock.ts', ''), 'src/Mock.ts');
		assert.equal(files.resolve('./Mock', 'src/App.svelte'), 'src/Mock.ts');
		assert.equal(text(files, 'src/Mock.ts'), 'export const mock = 1;');
	});

	it('un file virtuale puo essere nuovo e importare altri file virtuali o del disco', () => {
		const root = project({
			'src/pages/parts/Card.svelte': '<p/>',
			'src/lib/util.ts': 'export const util = 1;',
			'src/lib/index.ts': 'export const main = 1;',
			'Board.svelte': '<p>disco</p>'
		});
		const files = new ComponentFiles(root, [
			{ path: 'src/pages/Demo.svelte', code: '<script>import Card from "./parts/Card";</script>' },
			{ path: 'src/pages/parts/Extra.ts', code: 'export default 1;' },
			{ path: 'Board.svelte', code: '<script>import "./bad.svelte.ts"</script>' },
			{ path: 'bad.svelte.ts', code: 'export const = 1;' }
		]);
		assert.equal(files.resolve('./parts/Card.svelte', 'src/pages/Demo.svelte'), 'src/pages/parts/Card.svelte');
		assert.equal(files.resolve('./parts/Card', 'src/pages/Demo.svelte'), 'src/pages/parts/Card.svelte');
		assert.equal(files.resolve('./parts/Extra', 'src/pages/Demo.svelte'), 'src/pages/parts/Extra.ts');
		assert.equal(files.resolve('../lib/util', 'src/pages/Demo.svelte'), 'src/lib/util.ts');
		assert.equal(files.resolve('./lib', 'src/App.svelte'), 'src/lib/index.ts');
		assert.equal(files.resolve('./util.js', 'src/lib/index.ts'), 'src/lib/util.ts');
		assert.equal(files.resolve('./bad.svelte.ts', 'Board.svelte'), 'bad.svelte.ts');
		assert.equal(text(files, 'Board.svelte'), '<script>import "./bad.svelte.ts"</script>');
	});

	it('gli alias e i percorsi canonici coprono i moduli di servizio sostituiti', () => {
		const root = project({
			'package.json': JSON.stringify({ imports: { '#lib/*': './src/lib/*' } }),
			'src/lib/Page.svelte': '<script>import { api } from "#lib/backend/ipc";</script>',
			'src/lib/backend/ipc.ts': 'export const api = "reale";'
		});
		const files = new ComponentFiles(root, [{ path: 'src/lib/backend/ipc.ts', code: 'export const api = "mock";' }]);
		assert.equal(files.resolve('#lib/backend/ipc', 'src/lib/Page.svelte'), 'src/lib/backend/ipc.ts');
		assert.equal(files.resolve('#lib/backend/ipc.js', 'src/lib/Page.svelte'), 'src/lib/backend/ipc.ts');
		assert.equal(text(files, 'src/lib/backend/ipc.ts'), 'export const api = "mock";');
		const disk = new ComponentFiles(root, []);
		assert.equal(text(disk, disk.resolve('#lib/backend/ipc', 'src/lib/Page.svelte')), 'export const api = "reale";');
	});
});

describe('percorsi, estensioni e alias', () => {
	it('con importer vuoto risolve ingresso e CSS rispetto alla radice, anche con alias', () => {
		const root = project({
			'package.json': JSON.stringify({ imports: { '#lib/*': './src/lib/*' } }),
			'src/App.svelte': '<p/>',
			'src/lib/Button.svelte': '<button/>',
			'src/lib/styles/studio.css': '@import "./theme.css";',
			'src/lib/styles/theme.css': 'body{}'
		});
		const files = new ComponentFiles(root, []);
		assert.equal(files.resolve('src/App.svelte', ''), 'src/App.svelte');
		assert.equal(files.resolve('./src/App.svelte', ''), 'src/App.svelte');
		assert.equal(files.resolve('src/lib/styles/studio.css', ''), 'src/lib/styles/studio.css');
		assert.equal(files.resolve('./theme.css', 'src/lib/styles/studio.css'), 'src/lib/styles/theme.css');
		assert.equal(files.resolve('$lib/Button.svelte', ''), 'src/lib/Button.svelte');
		assert.equal(files.resolve('#lib/Button.svelte', ''), 'src/lib/Button.svelte');
		assert.equal(files.resolve('@/lib/Button.svelte', ''), 'src/lib/Button.svelte');
	});

	it('gli alias standard $lib, #lib e @/ funzionano senza configurazioni', () => {
		const root = project({
			'src/lib/A.ts': 'export const a = 1;',
			'src/B.ts': 'export const b = 1;'
		});
		const files = new ComponentFiles(root, []);
		assert.equal(files.resolve('$lib/A', 'src/App.svelte'), 'src/lib/A.ts');
		assert.equal(files.resolve('$lib/A', ''), 'src/lib/A.ts');
		assert.equal(files.resolve('#lib/A', 'src/App.svelte'), 'src/lib/A.ts');
		assert.equal(files.resolve('@/B', 'src/App.svelte'), 'src/B.ts');
	});

	it('legge tsconfig JSONC, paths, baseUrl ed extends senza eseguire configurazioni', () => {
		const root = project({
			'tsconfig.base.json': `{
				// commento di riga
				/* commento di blocco */
				"compilerOptions": {
					"baseUrl": ".",
					"paths": {
						"@ui/*": ["src/components/ui/*"],
						"exact": ["src/exact.ts"],
					},
				},
			}`,
			'tsconfig.json': `{ "extends": "./tsconfig.base" }`,
			'src/components/ui/Button.svelte': '<button/>',
			'src/lib/Card.ts': 'export const card = 1;',
			'src/exact.ts': 'export const exact = 1;',
			'src/other.ts': 'export const other = 1;'
		});
		const marker = join(root, 'side-effect.txt');
		write(root, 'vite.config.ts', `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "eseguito"); export default {};`);
		const files = new ComponentFiles(root, []);
		assert.equal(files.resolve('@ui/Button.svelte', 'src/App.svelte'), 'src/components/ui/Button.svelte');
		assert.equal(files.resolve('exact', 'src/App.svelte'), 'src/exact.ts');
		assert.equal(files.resolve('$lib/Card', 'src/App.svelte'), 'src/lib/Card.ts');
		assert.equal(files.resolve('@/other', 'src/App.svelte'), 'src/other.ts');
		assert.equal(existsSync(marker), false);
	});

	it('legge i paths JSONC del tsconfig e rifiuta quelli fuori dal progetto', () => {
		const root = project({
			'tsconfig.json': `{
				"compilerOptions": {
					"baseUrl": "src",
					"paths": {
						"@/*": ["./*"], // relativo a baseUrl
						"~/*": ["../src/features/*"],
					},
				},
			}`,
			'src/App.ts': 'export default 1;',
			'src/features/Chat.ts': 'export const chat = 1;'
		});
		const files = new ComponentFiles(root, []);
		assert.equal(files.resolve('@/App', 'src/main.ts'), 'src/App.ts');
		assert.equal(files.resolve('~/Chat', 'src/main.ts'), 'src/features/Chat.ts');

		const evil = project({
			'tsconfig.json': '{ "compilerOptions": { "paths": { "@evil/*": ["../outside/*"] } } }',
			'src/App.ts': 'export default 1;'
		});
		const evilFiles = new ComponentFiles(evil, []);
		assert.throws(() => evilFiles.resolve('@evil/x', 'src/App.ts'), /escapes the project root/);
	});
});

describe('pacchetti locali', () => {
	it('risolve exports, condizioni browser, campi legacy, mapping browser e node_modules annidati', () => {
		const root = project({
			'node_modules/browser-pkg/package.json': JSON.stringify({
				name: 'browser-pkg',
				exports: {
					'.': { types: './index.d.ts', node: './node.js', browser: './browser.js', default: './default.js' },
					'./feature/*': { types: './features/*.d.ts', browser: './features/*.browser.js', default: './features/*.node.js' }
				}
			}),
			'node_modules/browser-pkg/browser.js': 'export default 1;',
			'node_modules/browser-pkg/default.js': 'export default 2;',
			'node_modules/browser-pkg/node.js': 'export default 3;',
			'node_modules/browser-pkg/features/a.browser.js': 'export default 4;',
			'node_modules/browser-pkg/features/a.node.js': 'export default 5;',
			'node_modules/legacy-pkg/package.json': JSON.stringify({ name: 'legacy-pkg', browser: './client.js', module: './esm.js', main: './cjs.cjs' }),
			'node_modules/legacy-pkg/client.js': 'export default 1;',
			'node_modules/legacy-pkg/esm.js': 'export default 2;',
			'node_modules/legacy-pkg/cjs.cjs': 'module.exports = 3;',
			'node_modules/deep-pkg/package.json': JSON.stringify({ name: 'deep-pkg' }),
			'node_modules/deep-pkg/lib/thing.js': 'export default 1;',
			'node_modules/outer/package.json': JSON.stringify({ name: 'outer', main: './index.js' }),
			'node_modules/outer/index.js': 'export const o = 1;',
			'node_modules/outer/node_modules/inner/package.json': JSON.stringify({ name: 'inner' }),
			'node_modules/outer/node_modules/inner/index.js': 'export const i = 1;',
			'node_modules/browser-map/package.json': JSON.stringify({
				name: 'browser-map',
				main: './index.js',
				browser: { './server.js': './client.js', fs: false, 'node-only': './shim.js' }
			}),
			'node_modules/browser-map/index.js': 'import "./server.js";',
			'node_modules/browser-map/server.js': 'export const s = 1;',
			'node_modules/browser-map/client.js': 'export const c = 1;',
			'node_modules/browser-map/shim.js': 'export const shim = 1;',
			'src/App.tsx': 'export default () => null;'
		});
		const files = new ComponentFiles(root, []);
		assert.equal(files.resolve('browser-pkg', 'src/App.tsx'), 'node_modules/browser-pkg/browser.js');
		assert.equal(files.resolve('browser-pkg/feature/a', 'src/App.tsx'), 'node_modules/browser-pkg/features/a.browser.js');
		assert.throws(() => files.resolve('browser-pkg/private', 'src/App.tsx'), /does not export "\.\/private"/);
		assert.equal(files.resolve('legacy-pkg', 'src/App.tsx'), 'node_modules/legacy-pkg/client.js');
		assert.equal(files.resolve('deep-pkg/lib/thing', 'src/App.tsx'), 'node_modules/deep-pkg/lib/thing.js');
		assert.equal(files.resolve('inner', 'node_modules/outer/index.js'), 'node_modules/outer/node_modules/inner/index.js');
		assert.equal(files.resolve('./server.js', 'node_modules/browser-map/index.js'), 'node_modules/browser-map/client.js');
		assert.equal(files.resolve('node-only', 'node_modules/browser-map/index.js'), 'node_modules/browser-map/shim.js');
		assert.throws(() => files.resolve('fs', 'node_modules/browser-map/index.js'), /disables it in the browser/);
		assert.throws(() => files.resolve('missing-pkg', 'src/App.tsx'), /not installed in node_modules/);
	});

	it('risolve @lucide/svelte/icons/x e @fontsource-variable/inter nel progetto reale, con i suoi .woff2', () => {
		const files = new ComponentFiles(repo, []);
		const icon = files.resolve('@lucide/svelte/icons/x', 'src/App.svelte');
		assert.equal(icon, 'node_modules/@lucide/svelte/dist/icons/x.js');
		assert.equal(files.resolve('./x.svelte', icon), 'node_modules/@lucide/svelte/dist/icons/x.svelte');

		const inter = files.resolve('@fontsource-variable/inter', 'src/lib/styles/studio.css');
		assert.equal(inter, 'node_modules/@fontsource-variable/inter/index.css');
		assert.match(text(files, inter), /@font-face/);
		const woff2 = files.resolve('./files/inter-latin-wght-normal.woff2', inter);
		assert.equal(woff2, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2');
		assert.ok(files.read(woff2).byteLength > 1000);
	});
});

describe('asset CSS da public o static', () => {
	it('risolve url assoluti, relativi e con query, e sostituzioni virtuali', () => {
		const root = project({
			'static/img/logo.png': 'static-logo',
			'public/fonts/f.woff2': 'public-font',
			'src/theme.css': 'body{}'
		});
		const files = new ComponentFiles(root, [{ path: 'static/img/virtual.png', code: 'virtual' }]);
		assert.equal(files.resolve('/img/logo.png', 'src/app.css'), 'static/img/logo.png');
		assert.equal(files.resolve('/fonts/f.woff2', 'src/app.css'), 'public/fonts/f.woff2');
		assert.equal(files.resolve('/img/logo.png?v=1#x', 'src/app.css'), 'static/img/logo.png');
		assert.equal(files.resolve('./theme.css?inline', 'src/app.css'), 'src/theme.css');
		assert.equal(files.resolve('/img/virtual.png', 'src/app.css'), 'static/img/virtual.png');
		assert.equal(text(files, 'static/img/virtual.png'), 'virtual');
		assert.equal(text(files, 'static/img/logo.png'), 'static-logo');
		assert.throws(() => files.resolve('/missing.png', 'src/app.css'), /public\/ or static\//);
		for (const url of ['https://cdn.example/x.png', '//cdn.example/x.png', 'data:image/png;base64,AA']) {
			assert.throws(() => files.resolve(url, 'src/app.css'), /external URL/);
		}
	});

	it('trova /fonts/StudioMonoNF-Regular.woff2 in static e legge i byte', () => {
		const files = new ComponentFiles(repo, []);
		const path = files.resolve('/fonts/StudioMonoNF-Regular.woff2', 'src/app.css');
		assert.equal(path, 'static/fonts/StudioMonoNF-Regular.woff2');
		assert.ok(files.read(path).byteLength > 100000);
	});
});

describe('confini e sicurezza', () => {
	it('vieta Git, segreti e file fuori dall allowlist delle sorgenti e risorse', () => {
		const root = project({
			'.git/config': '[core]',
			'.env': 'SECRET=1',
			'.npmrc': '//registry/:_authToken=x',
			'secrets.json': '{"token":"x"}',
			'src/notes.txt': 'note',
			'src/script.sh': 'echo x',
			'src/key.pem': 'private',
			'src/ok.ts': 'export const ok = 1;'
		});
		const files = new ComponentFiles(root, []);
		assert.equal(files.resolve('./ok', 'src/App.svelte'), 'src/ok.ts');
		assert.throws(() => files.read('.env'), /secret file/);
		assert.throws(() => files.read('.git/config'), /Git directory/);
		assert.throws(() => files.read('.npmrc'), /secret file/);
		assert.throws(() => files.read('secrets.json'), /secret file/);
		assert.throws(() => files.read('src/key.pem'), /secret file/);
		assert.throws(() => files.read('src/notes.txt'), /not an allowed source or asset/);
		assert.throws(() => files.resolve('./script.sh', 'src/App.svelte'), /not an allowed source or asset/);
		assert.throws(() => files.resolve('./key.pem', 'src/App.svelte'), /secret file/);
	});

	it('rifiuta percorsi virtuali assoluti, in fuga o non consentiti', () => {
		const root = project({});
		assert.throws(() => new ComponentFiles(root, [{ path: '../escape.ts', code: '' }]), /escapes the project root/);
		assert.throws(() => new ComponentFiles(root, [{ path: '/abs.ts', code: '' }]), /relative to the project root/);
		assert.throws(() => new ComponentFiles(root, [{ path: '.env', code: '' }]), /secret file/);
		assert.throws(() => new ComponentFiles(root, [{ path: 'src/x.sh', code: '' }]), /not an allowed source or asset/);
		assert.throws(() => new ComponentFiles(root, [{ path: 'src/x', code: '' }]), /no extension/);
		assert.throws(() => new ComponentFiles(root, [{ path: '.git/hooks/x.ts', code: '' }]), /Git directory/);
	});

	it('blocca collegamenti simbolici fuori dal progetto e verso file vietati', () => {
		const root = project({ 'src/real.ts': 'export const real = 1;' });
		const outside = project({ secret: 'x' });
		symlinkSync(join(outside, 'secret'), join(root, 'src/escape.ts'), 'file');
		write(root, '.env', 'SECRET=1');
		symlinkSync(join(root, '.env'), join(root, 'src/env.ts'), 'file');
		symlinkSync(join(root, 'src/real.ts'), join(root, 'src/link.ts'), 'file');
		const files = new ComponentFiles(root, []);
		assert.equal(files.resolve('./real.ts', 'src/App.svelte'), 'src/real.ts');
		assert.equal(files.resolve('./link.ts', 'src/App.svelte'), 'src/link.ts');
		assert.equal(text(files, 'src/link.ts'), 'export const real = 1;');
		assert.throws(() => files.resolve('./escape.ts', 'src/App.svelte'), /outside the project root/);
		assert.throws(() => files.read('src/escape.ts'), /outside the project root/);
		assert.throws(() => files.resolve('./env.ts', 'src/App.svelte'), /secret file/);

		symlinkSync(outside, join(root, 'src/linked'), 'dir');
		assert.throws(() => files.read('src/linked/secret'), /outside the project root/);

		mkdirSync(join(root, 'node_modules'), { recursive: true });
		symlinkSync(outside, join(root, 'node_modules/evil-pkg'), 'dir');
		assert.throws(() => files.resolve('evil-pkg', 'src/App.svelte'), /outside the project root/);
	});

	it('limita numero e byte dei file virtuali e la dimensione delle letture', () => {
		const root = project({});
		const many = Array.from({ length: COMPONENT_FILE_LIMITS.maxVirtualFiles + 1 }, (_, index) => ({ path: `src/v${index}.ts`, code: 'export {};' }));
		assert.throws(() => new ComponentFiles(root, many), /too many virtual files/);
		const big = [{ path: 'src/big.ts', code: 'x'.repeat(COMPONENT_FILE_LIMITS.maxVirtualBytes + 1) }];
		assert.throws(() => new ComponentFiles(root, big), /virtual files exceed/);

		mkdirSync(join(root, 'static/img'), { recursive: true });
		const huge = join(root, 'static/img/huge.png');
		writeFileSync(huge, '');
		truncateSync(huge, COMPONENT_FILE_LIMITS.maxFileBytes + 1);
		const files = new ComponentFiles(root, []);
		assert.throws(() => files.read('static/img/huge.png'), /larger than 16 MB/);
	});

	it('errori chiari per import e file mancanti o in fuga', () => {
		const root = project({
			'src/App.svelte': '<p/>',
			'package.json': JSON.stringify({ imports: { '#lib/*': './src/lib/*' } })
		});
		const files = new ComponentFiles(root, []);
		assert.throws(
			() => files.resolve('./missing', 'src/App.svelte'),
			(error: Error) => error.message.includes('./missing') && error.message.includes('src/App.svelte') && /file not found/.test(error.message)
		);
		assert.throws(() => files.resolve('src/Nope.svelte', ''), /cannot resolve project file "src\/Nope\.svelte"/);
		assert.throws(() => files.resolve('#lib/missing', 'src/App.svelte'), /package\.json imports "#lib\/\*".*missing/);
		assert.throws(() => files.resolve('../../../etc/passwd', 'src/App.svelte'), /escapes the project root/);
		assert.throws(() => files.resolve('./escape', '../../etc/passwd.ts'), /escapes the project root/);
		assert.throws(() => files.read('src/Nope.ts'), /cannot read "src\/Nope\.ts": file not found/);
		assert.throws(() => files.read('src'), /cannot read "src": it is a directory/);
	});
});
