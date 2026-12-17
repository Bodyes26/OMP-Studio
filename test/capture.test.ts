import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, parseSettings } from '../src/lib/stores/settings.svelte.ts';
import {
	DEFAULT_CAPTURE_SHORTCUT,
	eventToCaptureAccelerator,
	formatCaptureShortcut,
	parseCaptureAccelerator
} from '../src/lib/shortcuts/captureShortcut.ts';
import {
	CAPTURE_EVENT,
	deliverCaptureFile,
	fileFromCapturePayload,
	isCaptureTarget
} from '../src/lib/agent/capture.ts';

test('captureShortcut: normalizza gli acceleratori digitati dall utente', () => {
	assert.equal(parseCaptureAccelerator('Ctrl+Shift+4'), 'control+shift+Digit4');
	assert.equal(parseCaptureAccelerator('Cmd+Option+Space'), 'super+alt+Space');
	assert.equal(parseCaptureAccelerator('CommandOrControl+Alt+Shift+C'), 'CommandOrControl+alt+shift+KeyC');
	assert.equal(parseCaptureAccelerator('shift+f1'), 'shift+F1');
});

test('captureShortcut: rifiuta combinazioni incomplete o senza modificatore', () => {
	assert.equal(parseCaptureAccelerator('C'), null);
	assert.equal(parseCaptureAccelerator('Ctrl+Shift'), null);
	assert.equal(parseCaptureAccelerator('Ctrl+C+A'), null);
	assert.equal(parseCaptureAccelerator('Ctrl+Nope'), null);
	assert.equal(parseCaptureAccelerator('Ctrl++C'), null);
	assert.equal(parseCaptureAccelerator(''), null);
});

test('captureShortcut: etichetta le combinazioni per Mac e Windows', () => {
	assert.equal(formatCaptureShortcut('CommandOrControl+Alt+Shift+KeyC', true), '⌘⌥⇧C');
	assert.equal(formatCaptureShortcut('CommandOrControl+Alt+Shift+KeyC', false), 'Ctrl+Alt+Shift+C');
	assert.equal(formatCaptureShortcut('control+Digit4', false), 'Ctrl+4');
});

test('captureShortcut: registra la pressione ignorando i soli modificatori', () => {
	const base = {
		key: 'Shift',
		code: 'ShiftLeft',
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		shiftKey: true
	};
	assert.equal(eventToCaptureAccelerator(base, true), null);
	assert.equal(
		eventToCaptureAccelerator(
			{ ...base, key: 'c', code: 'KeyC', metaKey: true, altKey: true, shiftKey: true },
			true
		),
		'CommandOrControl+alt+shift+KeyC'
	);
	assert.equal(
		eventToCaptureAccelerator(
			{ key: '4', code: 'Digit4', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true },
			false
		),
		'CommandOrControl+shift+Digit4'
	);
});

test('parseSettings: la cattura ha default sicuri e accetta solo valori validi', () => {
	const defaults = parseSettings({});
	assert.deepEqual(defaults.capture, {
		enabled: true,
		shortcut: DEFAULT_CAPTURE_SHORTCUT,
		defaultMode: 'area'
	});
	assert.equal(DEFAULT_SETTINGS.capture.defaultMode, 'area');

	const parsed = parseSettings({
		capture: { enabled: false, shortcut: 'Ctrl+Alt+C', defaultMode: 'window' }
	});
	assert.deepEqual(parsed.capture, {
		enabled: false,
		shortcut: 'control+alt+KeyC',
		defaultMode: 'window'
	});

	const invalid = parseSettings({
		capture: { enabled: 'si', shortcut: 'non valida', defaultMode: 'desktop' }
	});
	assert.deepEqual(invalid.capture, DEFAULT_SETTINGS.capture);
});

test('capture: il payload diventa un File immagine con il nome atteso', () => {
	const file = fileFromCapturePayload({
		name: 'capture-area-1.png',
		mime: 'image/png',
		dataBase64: Buffer.from([1, 2, 3, 4]).toString('base64')
	});
	assert.ok(file instanceof File);
	assert.equal(file.name, 'capture-area-1.png');
	assert.equal(file.type, 'image/png');
	assert.equal(file.size, 4);
	assert.throws(() => fileFromCapturePayload({ name: 'x', mime: 'image/png', dataBase64: '' }));
});

test('capture: la consegna emette studio-capture con il File come detail', () => {
	const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
	const events: Event[] = [];
	Object.defineProperty(globalThis, 'window', {
		configurable: true,
		value: {
			dispatchEvent(event: Event) {
				events.push(event);
				return true;
			}
		}
	});
	try {
		const file = new File([Uint8Array.of(9, 8)], 'shot.png', { type: 'image/png' });
		deliverCaptureFile(file);
		assert.equal(events.length, 1);
		assert.equal(events[0].type, CAPTURE_EVENT);
		const detail = (events[0] as CustomEvent<File>).detail;
		assert.equal(detail, file);
		assert.equal(detail.name, 'shot.png');
		assert.equal(isCaptureTarget({} as HTMLElement), true);
	} finally {
		if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
		else Reflect.deleteProperty(globalThis, 'window');
	}
});
