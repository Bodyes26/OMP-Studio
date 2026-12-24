/**
 * Instradamento dell'invio dal composer: i comandi `/` passano prima dal
 * guscio di Studio (catalogo reale STUDIO_SLASH_COMMANDS), il resto va a omp.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { STUDIO_SLASH_COMMANDS } from '../src/lib/agent/commands.ts';
import {
	choosePasteContent,
	findSlashCommand,
	remainingAfterSend,
	remainingDraftText,
	routeComposerSubmit
} from '../src/lib/agent/composerSubmit.ts';
import { segmentsToWireText } from '../src/lib/agent/composerDoc.ts';
import {
	composerChord,
	isComposerTextField,
	isShellProjectTab,
	letterChordLabel,
	yieldsToShellShortcut
} from '../src/lib/agent/composerShortcuts.ts';

describe('Composer: instradamento dei comandi /', () => {
	it('ogni comando e alias del catalogo di Studio passa dal guscio', () => {
		for (const command of STUDIO_SLASH_COMMANDS) {
			for (const name of [command.name, ...(command.aliases ?? [])]) {
				assert.deepEqual(routeComposerSubmit(`/${name}`), { kind: 'studio', raw: `/${name}` }, name);
				const withArgument = `/${name} argomento`;
				const expected =
					command.input || command.subcommands ? { kind: 'studio', raw: withArgument } : { kind: 'omp' };
				assert.deepEqual(routeComposerSubmit(withArgument), expected, name);
				assert.equal(findSlashCommand(`/${name}`, STUDIO_SLASH_COMMANDS), command, name);
			}
		}
	});

	it('il testo di un badge comando seguito da argomenti arriva intero al guscio', () => {
		const wire = segmentsToWireText([
			{ t: 'cmd', name: 'compact' },
			{ t: 'text', s: ' tieni le decisioni' }
		]);
		assert.deepEqual(routeComposerSubmit(wire), { kind: 'studio', raw: '/compact tieni le decisioni' });
	});

	it('skill, testo normale e slash non iniziali vanno a omp', () => {
		assert.deepEqual(routeComposerSubmit('/skill:review controlla'), { kind: 'omp' });
		assert.deepEqual(
			routeComposerSubmit(segmentsToWireText([{ t: 'cmd', name: 'review' }], () => true)),
			{ kind: 'omp' }
		);
		assert.deepEqual(routeComposerSubmit('ciao /new'), { kind: 'omp' });
		assert.deepEqual(routeComposerSubmit('/'), { kind: 'omp' });
		assert.deepEqual(routeComposerSubmit('// commento'), { kind: 'omp' });
		assert.deepEqual(routeComposerSubmit(''), { kind: 'omp' });
	});

	it('un comando senza argomenti seguito da una frase va a omp intero', () => {
		assert.deepEqual(routeComposerSubmit('/help non funziona il login'), { kind: 'omp' });
		assert.deepEqual(routeComposerSubmit('/help'), { kind: 'studio', raw: '/help' });
		assert.deepEqual(routeComposerSubmit('/role plan'), { kind: 'studio', raw: '/role plan' });
	});

	it('un comando sconosciuto al catalogo resta candidato: decide il guscio, poi omp', () => {
		assert.deepEqual(routeComposerSubmit('/estensione-x'), { kind: 'studio', raw: '/estensione-x' });
		assert.equal(findSlashCommand('/estensione-x', STUDIO_SLASH_COMMANDS), null);
	});
});

describe('Composer: modificatori delle scorciatoie', () => {
	const keys = (mods: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }>) => ({
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		...mods
	});

	it('Windows/Linux: Alt+lettera, AltGr (Ctrl+Alt) escluso', () => {
		assert.equal(composerChord(keys({ altKey: true }), false), 'letter');
		assert.equal(composerChord(keys({ altKey: true, ctrlKey: true }), false), null);
		assert.equal(composerChord(keys({ ctrlKey: true }), false), 'command');
		assert.equal(composerChord(keys({ altKey: true, shiftKey: true }), false), null);
		assert.equal(letterChordLabel(false), 'Alt');
	});

	it('macOS: Opzione da sola resta ai caratteri (€ ç ñ), le scorciatoie sono Ctrl+Opzione', () => {
		assert.equal(composerChord(keys({ altKey: true }), true), null);
		assert.equal(composerChord(keys({ altKey: true, ctrlKey: true }), true), 'letter');
		assert.equal(composerChord(keys({ altKey: true, ctrlKey: true, metaKey: true }), true), null);
		assert.equal(composerChord(keys({ metaKey: true }), true), 'command');
		assert.equal(letterChordLabel(true), '⌃+⌥');
	});
});

describe('Composer: Tab e campi di testo', () => {
	const tab = (mods: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }>) => ({
		key: 'Tab',
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		...mods
	});

	it('Ctrl+Tab resta al guscio anche con la palette aperta, Shift compreso', () => {
		// La palette dei suggerimenti intercetta Tab: senza questa precedenza
		// Ctrl+Tab sceglieva una voce e cambiava progetto nello stesso tasto.
		assert.equal(isShellProjectTab(tab({ ctrlKey: true })), true);
		assert.equal(isShellProjectTab(tab({ ctrlKey: true, shiftKey: true })), true);
		assert.equal(isShellProjectTab(tab({ metaKey: true })), true);
		assert.equal(isShellProjectTab(tab({})), false);
		assert.equal(isShellProjectTab({ ...tab({}), key: 'Enter' }), false);
	});

	it('i campi dentro il composer tengono i loro tasti, l\'editor no', () => {
		const field = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, ...extra });
		assert.equal(isComposerTextField(field('INPUT')), true);
		assert.equal(isComposerTextField(field('textarea')), true);
		// L'editor contenteditable del composer e' la superficie delle scorciatoie.
		assert.equal(isComposerTextField(field('DIV', { isContentEditable: true })), false);
		assert.equal(isComposerTextField(field('BUTTON')), false);
		assert.equal(isComposerTextField(null), false);
		assert.equal(
			isComposerTextField({ tagName: 'SPAN', closest: (selector: string) => selector.includes('input') }),
			true
		);
	});
});

describe('Composer: scorciatoie del guscio su Mac', () => {
	it('fuori dal composer Ctrl+Opzione+N resta al guscio (nuovo progetto)', () => {
		assert.equal(yieldsToShellShortcut('n', true, false), true);
		assert.equal(yieldsToShellShortcut('n', true, true), false);
	});
	it('le lettere senza scorciatoia globale restano al composer', () => {
		assert.equal(yieldsToShellShortcut('e', true, false), false);
	});
	it('su Windows e Linux non ci sono sovrapposizioni', () => {
		assert.equal(yieldsToShellShortcut('n', false, false), false);
	});
});

describe('Composer: incolla da Office', () => {
	it('con testo negli appunti vince il testo anche se c\'e\' un\'immagine', () => {
		assert.equal(choosePasteContent('Paragrafo da Word', '<p>Paragrafo da Word</p>', 1), 'text');
		assert.equal(choosePasteContent('', '', 1), 'files');
		assert.equal(choosePasteContent('   ', '', 2), 'files');
		assert.equal(choosePasteContent('', '', 0), 'none');
		assert.equal(choosePasteContent('  ', '', 0), 'text');
	});
});

describe('Composer: incolla dall\'estensione Portalino', () => {
	const marked = '<pre data-omp-paste="text+image">Prompt</pre>';
	it('con il marcatore incolla testo e immagine insieme', () => {
		assert.equal(choosePasteContent('Prompt', marked, 1), 'both');
	});
	it('senza file il marcatore non cambia nulla', () => {
		assert.equal(choosePasteContent('Prompt', marked, 0), 'text');
	});
	it('con sola immagine restano i file', () => {
		assert.equal(choosePasteContent('', marked, 1), 'files');
	});
});

describe('Composer: allegati dopo l\'invio', () => {
	it('toglie solo gli allegati inviati', () => {
		const a = { id: 'a' };
		const b = { id: 'b' };
		const late = { id: 'c' };
		assert.deepEqual(remainingAfterSend([a, b, late], [a, b]), [late]);
		assert.deepEqual(remainingAfterSend([a], []), [a]);
	});

	it('toglie dal testo corrente solo il messaggio inviato e conserva il nuovo', () => {
		assert.equal(remainingDraftText('primo', 'primo'), '');
		assert.equal(remainingDraftText('primo secondo', 'primo'), 'secondo');
		assert.equal(remainingDraftText('prima secondo', 'secondo'), 'prima');
		assert.equal(remainingDraftText('pri nuovo mo', 'primo'), 'nuovo');
		assert.equal(remainingDraftText('nuovo', ''), 'nuovo');
	});
});
