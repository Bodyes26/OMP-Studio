/**
 * Contratto dello sfogliatore di Studio (C-P3): navigazione, selezione e
 * confini fra macchine. Il backend e' iniettato, cosi' il test misura lo stato
 * della finestra e non l'IPC.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	PathBrowser,
	type BrowseEntry,
	type BrowseListing,
	type BrowseInvoker
} from '../src/lib/stores/pathBrowser.svelte.ts';
import {
	browseBreadcrumbs,
	browseCompletions,
	browseParentPath,
	normalizeBrowsePath
} from '../src/lib/stores/pathBrowser.ts';
import { overwriteGetLocale } from '../src/lib/paraglide/runtime.js';

function entry(name: string, isDir: boolean, extra: Partial<BrowseEntry> = {}): BrowseEntry {
	return { name, path: `/base/${name}`, isDir, isGitRepo: false, hidden: false, ...extra };
}

function listing(path: string, entries: BrowseEntry[] = [], extra: Partial<BrowseListing> = {}): BrowseListing {
	return {
		path,
		parent: path === '/' ? null : '/',
		home: '/Users/maurizio',
		entries,
		shortcuts: [],
		filesAllowed: true,
		...extra
	};
}

/** Backend finto: mappa percorso → elenco, con le chiamate registrate. */
function fakeBrowse(
	directories: Record<string, BrowseListing>
): { browse: BrowseInvoker; calls: Array<{ path: string; mode: string; machine: string }> } {
	const calls: Array<{ path: string; mode: string; machine: string }> = [];
	const browse: BrowseInvoker = async (path, mode, machine) => {
		calls.push({ path, mode, machine });
		const found = directories[path];
		if (!found) throw new Error(`Cartella inesistente: ${path || '(home)'}`);
		return found;
	};
	return { browse, calls };
}

describe('Sfogliatore: navigazione', () => {
	it('apre una cartella, entra in una sottocartella e risale', async () => {
		const repo = entry('progetto', true, { path: '/base/progetto' });
		const { browse, calls } = fakeBrowse({
			'/base': listing('/base', [repo]),
			'/base/progetto': listing('/base/progetto', [], { parent: '/base' })
		});
		const browser = new PathBrowser({ browse, machine: 'local' });

		assert.equal(await browser.open('local', '/base'), true);
		assert.equal(browser.path, '/base');
		assert.equal(browser.pathInput, '/base');
		assert.deepEqual(browser.visibleEntries.map((item) => item.name), ['progetto']);

		await browser.choose(repo);
		assert.equal(browser.path, '/base/progetto');
		assert.equal(browser.parent, '/base');

		await browser.goParent();
		assert.equal(browser.path, '/base');
		assert.deepEqual(
			calls.map((call) => call.path),
			['/base', '/base/progetto', '/base']
		);
	});

	it('Invio nel campo percorso naviga e un errore non perde l elenco', async () => {
		const { browse } = fakeBrowse({ '/base': listing('/base', [entry('uno', true)]) });
		const browser = new PathBrowser({ browse });
		await browser.open('local', '/base');

		browser.pathInput = '/altrove';
		assert.equal(await browser.submitPath(), false);
		assert.match(browser.error ?? '', /inesistente/);
		assert.equal(browser.path, '/base', 'la cartella letta resta a schermo');
		assert.equal(browser.visibleEntries.length, 1);

		// Riprova richiede di nuovo il percorso fallito, non quello vecchio.
		assert.equal(await browser.retry(), false);
		assert.match(browser.error ?? '', /altrove/);
	});

	it('il campo percorso si riallinea alla cartella letta con Esc', async () => {
		const { browse } = fakeBrowse({ '/base': listing('/base') });
		const browser = new PathBrowser({ browse });
		await browser.open('local', '/base');
		browser.pathInput = '/base/scritto';
		browser.resetPathInput();
		assert.equal(browser.pathInput, '/base');
	});

	it('scarta la risposta di una navigazione superata', async () => {
		const slow = Promise.withResolvers<BrowseListing>();
		const browse: BrowseInvoker = (path) =>
			path === '/lenta' ? slow.promise : Promise.resolve(listing('/veloce', [entry('nuovo', true)]));
		const browser = new PathBrowser({ browse });

		const first = browser.load('/lenta');
		const second = browser.load('/veloce');
		await second;
		slow.resolve(listing('/lenta', [entry('vecchio', true)]));
		await first;

		assert.equal(browser.path, '/veloce');
		assert.deepEqual(browser.visibleEntries.map((item) => item.name), ['nuovo']);
		assert.equal(browser.loading, false);
	});

	it('la home del backend non serve a indovinare la cartella iniziale', async () => {
		const { browse, calls } = fakeBrowse({ '': listing('/Users/maurizio') });
		const browser = new PathBrowser({ browse });
		await browser.open('local', '');
		assert.equal(calls[0].path, '');
		assert.equal(browser.home, '/Users/maurizio');
		assert.equal(browser.path, '/Users/maurizio');
	});
});

describe('Sfogliatore: selezione', () => {
	const files = [
		entry('uno.pdf', false, { path: '/base/uno.pdf' }),
		entry('due.pdf', false, { path: '/base/due.pdf' }),
		entry('cartella', true, { path: '/base/cartella' })
	];

	it('in modalita file sceglie piu file e li toglie con un secondo clic', async () => {
		const { browse } = fakeBrowse({ '/base': listing('/base', files) });
		const browser = new PathBrowser({ browse, mode: 'files', multiple: true });
		await browser.open('local', '/base');

		assert.equal(browser.canConfirm, false);
		assert.equal(browser.toggle(files[0]), true);
		assert.equal(browser.toggle(files[1]), true);
		assert.deepEqual(browser.selected, ['/base/uno.pdf', '/base/due.pdf']);
		assert.equal(browser.canConfirm, true);

		browser.toggle(files[0]);
		assert.deepEqual(browser.selected, ['/base/due.pdf']);
		assert.equal(browser.isSelected(files[1]), true);
	});

	it('il filtro dell ospite nasconde i file ma lascia navigabili le cartelle', async () => {
		const { browse } = fakeBrowse({ '/base': listing('/base', files) });
		const browser = new PathBrowser({
			browse,
			mode: 'files',
			filter: (item) => item.name.endsWith('.pdf')
		});
		await browser.open('local', '/base');
		assert.deepEqual(browser.visibleEntries.map((item) => item.name), ['uno.pdf', 'due.pdf', 'cartella']);

		const none = new PathBrowser({ browse, mode: 'files', filter: () => false });
		await none.open('local', '/base');
		assert.deepEqual(none.visibleEntries.map((item) => item.name), ['cartella']);
	});

	it('senza selezione multipla un file sostituisce il precedente', async () => {
		const { browse } = fakeBrowse({ '/base': listing('/base', files) });
		const browser = new PathBrowser({ browse, mode: 'files' });
		await browser.open('local', '/base');

		browser.toggle(files[0]);
		browser.toggle(files[1]);
		assert.deepEqual(browser.selected, ['/base/due.pdf']);
	});

	it('le cartelle non si selezionano: ci si entra', async () => {
		const { browse } = fakeBrowse({
			'/base': listing('/base', files),
			'/base/cartella': listing('/base/cartella')
		});
		const browser = new PathBrowser({ browse, mode: 'files', multiple: true });
		await browser.open('local', '/base');

		assert.equal(browser.toggle(files[2]), false);
		assert.deepEqual(browser.selected, []);
		await browser.choose(files[2]);
		assert.equal(browser.path, '/base/cartella');
	});

	it('in modalita cartelle l azione primaria usa la cartella corrente', async () => {
		const { browse } = fakeBrowse({ '/base': listing('/base', files) });
		const browser = new PathBrowser({ browse, mode: 'folders' });
		await browser.open('local', '/base');
		assert.equal(browser.canConfirm, true);
		assert.deepEqual(browser.confirm(), { machine: 'local', paths: ['/base'] });
	});

	it('la selezione sopravvive al cambio di cartella', async () => {
		const { browse } = fakeBrowse({
			'/base': listing('/base', files),
			'/base/cartella': listing('/base/cartella', [entry('tre.pdf', false, { path: '/base/cartella/tre.pdf' })])
		});
		const browser = new PathBrowser({ browse, mode: 'files', multiple: true });
		await browser.open('local', '/base');
		browser.toggle(files[0]);
		await browser.go('/base/cartella');
		browser.toggle(entry('tre.pdf', false, { path: '/base/cartella/tre.pdf' }));
		assert.deepEqual(browser.selected, ['/base/uno.pdf', '/base/cartella/tre.pdf']);
		assert.deepEqual(browser.confirm(), {
			machine: 'local',
			paths: ['/base/uno.pdf', '/base/cartella/tre.pdf']
		});
	});
});

describe('Sfogliatore: macchine e confini', () => {
	it('cambiare macchina azzera elenco e selezione e chiede al disco giusto', async () => {
		const { browse, calls } = fakeBrowse({
			'/Users/maurizio': listing('/Users/maurizio', [entry('uno', true)]),
			'C:/Users/maurizio': listing('C:/Users/maurizio', [entry('due', true)], { filesAllowed: false })
		});
		const browser = new PathBrowser({ browse, mode: 'files', multiple: true });
		await browser.open('local', '/Users/maurizio');
		browser.toggle(entry('uno.pdf', false, { path: '/Users/maurizio/uno.pdf' }));

		await browser.open('pc-windows', 'C:/Users/maurizio');
		assert.deepEqual(browser.selected, []);
		assert.equal(browser.machine, 'pc-windows');
		assert.equal(browser.filesAllowed, false);
		assert.deepEqual(browser.visibleEntries.map((item) => item.name), ['due']);
		assert.equal(calls.at(-1)?.machine, 'pc-windows');
	});

	it('mostra gli elementi nascosti solo quando richiesto', async () => {
		const entries = [entry('visibile', true), entry('.nascosta', true, { hidden: true })];
		const { browse } = fakeBrowse({ '/base': listing('/base', entries) });
		const browser = new PathBrowser({ browse });
		await browser.open('local', '/base');
		assert.deepEqual(browser.visibleEntries.map((item) => item.name), ['visibile']);
		browser.showHidden = true;
		assert.deepEqual(browser.visibleEntries.map((item) => item.name), ['visibile', '.nascosta']);
	});

	it('traduce i codici del collegamento con il nome della macchina', async () => {
		overwriteGetLocale(() => 'it');
		for (const code of ['permission_denied:files', 'path_outside_roots:path']) {
			const browser = new PathBrowser({
				machine: 'pc-windows',
				machineName: () => 'PC Windows',
				browse: async () => {
					throw new Error(code);
				}
			});
			await browser.open('pc-windows', 'C:/Users');
			assert.match(browser.error ?? '', /PC Windows/);
			assert.doesNotMatch(browser.error ?? '', /permission_denied|path_outside_roots/);
		}
		overwriteGetLocale(() => 'en');
	});

	it('il cursore si ferma ai bordi e segue le righe visibili', async () => {
		const entries = [entry('a', true), entry('b', true), entry('.c', true, { hidden: true })];
		const { browse } = fakeBrowse({ '/base': listing('/base', entries) });
		const browser = new PathBrowser({ browse });
		await browser.open('local', '/base');
		browser.moveCursor(-1);
		assert.equal(browser.cursor, 0);
		browser.moveCursor(9);
		assert.equal(browser.cursor, 1, 'la riga nascosta non e nel cursore');
		browser.moveCursorTo(0);
		assert.equal(browser.cursor, 0);
	});
});

describe('Sfogliatore: percorsi', () => {
	it('normalizza barre, unita e barre finali senza toccare i ..', () => {
		assert.equal(normalizeBrowsePath('/Users/maurizio/'), '/Users/maurizio');
		assert.equal(normalizeBrowsePath('/'), '/');
		assert.equal(normalizeBrowsePath('C:\\Users\\maurizio\\'), 'C:/Users/maurizio');
		assert.equal(normalizeBrowsePath('c:/'), 'C:/');
		assert.equal(normalizeBrowsePath('//server/share/rete/'), '//server/share/rete');
		assert.equal(normalizeBrowsePath('/base/../fuori'), '/base/../fuori');
	});

	it('costruisce le briciole dalla radice, anche su Windows', () => {
		assert.deepEqual(browseBreadcrumbs('/Users/maurizio/source'), [
			{ name: '/', path: '/' },
			{ name: 'Users', path: '/Users' },
			{ name: 'maurizio', path: '/Users/maurizio' },
			{ name: 'source', path: '/Users/maurizio/source' }
		]);
		assert.deepEqual(browseBreadcrumbs('C:/Users/maurizio'), [
			{ name: 'C:', path: 'C:/' },
			{ name: 'Users', path: 'C:/Users' },
			{ name: 'maurizio', path: 'C:/Users/maurizio' }
		]);
		assert.deepEqual(browseBreadcrumbs('//server/share/cartella'), [
			{ name: 'server/share', path: '//server/share' },
			{ name: 'cartella', path: '//server/share/cartella' }
		]);
		assert.equal(browseParentPath('/Users/maurizio'), '/Users');
		assert.equal(browseParentPath('C:/Users'), 'C:/');
		assert.equal(browseParentPath('//server/share'), null);
		assert.equal(browseParentPath('/'), null);
	});

	it('completa solo le cartelle dentro la cartella corrente', () => {
		const entries = [
			entry('Documenti', true, { path: '/Users/maurizio/Documenti' }),
			entry('Downloads', true, { path: '/Users/maurizio/Downloads' }),
			entry('dossier.txt', false, { path: '/Users/maurizio/dossier.txt' })
		];
		assert.deepEqual(browseCompletions('/Users/maurizio/Do', '/Users/maurizio', entries), [
			'/Users/maurizio/Documenti',
			'/Users/maurizio/Downloads'
		]);
		assert.deepEqual(browseCompletions('/Users/maurizio/', '/Users/maurizio', entries), []);
		assert.deepEqual(browseCompletions('/altrove/Do', '/Users/maurizio', entries), []);
	});
});
