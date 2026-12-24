/**
 * Riproduzione PhotoCapture-03: dopo un cambio corsia/progetto la cattura
 * deve andare al composer visibile, non a quello vecchio connesso ma nascosto.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

type Shell = {
	isConnected: boolean;
	getClientRects(): unknown[];
	contains(node: unknown): boolean;
	querySelector(selector: string): unknown;
	focus(options?: unknown): void;
};

function shell(visible: boolean, log: string[] = []): Shell {
	return {
		isConnected: true,
		getClientRects: () => (visible ? [{ left: 0, top: 0 }] : []),
		contains: () => false,
		querySelector: () => null,
		focus: () => log.push(visible ? 'visible' : 'hidden')
	};
}

const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

afterEach(() => {
	if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
	else Reflect.deleteProperty(globalThis, 'document');
	if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
	else Reflect.deleteProperty(globalThis, 'window');
});

describe('PhotoCapture-03: il composer nascosto non cattura piu\' la cattura', () => {
	it('sceglie il composer visibile quando quello focalizzato non e\' piu\' visibile', async () => {
		const {
			captureTargetRoot,
			isCaptureTarget,
			markCaptureComposerFocus
		} = await import('../src/lib/agent/capture.ts');

		const events: Event[] = [];
		const hidden = shell(false);
		const visible = shell(true);
		// Il composer della corsia A resta montato connesso ma display:none;
		// quello della corsia B e' connesso e visibile.
		Object.defineProperty(globalThis, 'document', {
			configurable: true,
			value: {
				querySelectorAll: (selector: string) =>
					selector === '.composer-shell' ? [hidden, visible] : []
			}
		});
		Object.defineProperty(globalThis, 'window', {
			configurable: true,
			value: {
				dispatchEvent(event: Event) {
					events.push(event);
					return true;
				},
				addEventListener() {},
				removeEventListener() {}
			}
		});

		markCaptureComposerFocus(hidden as unknown as HTMLElement);
		assert.equal(
			captureTargetRoot(),
			visible,
			'un focus rimasto sul composer nascosto non deve oscurare quello visibile'
		);
		assert.equal(
			isCaptureTarget(visible as unknown as HTMLElement),
			true,
			'il composer visibile deve essere il bersaglio della cattura'
		);
		assert.equal(
			isCaptureTarget(hidden as unknown as HTMLElement),
			false,
			'il composer nascosto non deve ricevere la cattura'
		);

		// La consegna vera: almeno il listener del composer visibile accetta
		// l'evento studio-capture (lo stesso controllo che usa Composer.svelte).
		const acceptedByVisible: boolean[] = [];
		Object.defineProperty(globalThis, 'window', {
			configurable: true,
			value: {
				dispatchEvent(event: Event) {
					if (event.type === 'studio-capture') acceptedByVisible.push(isCaptureTarget(visible as unknown as HTMLElement));
					return true;
				},
				addEventListener() {},
				removeEventListener() {}
			}
		});
		const { deliverCaptureFile } = await import('../src/lib/agent/capture.ts');
		deliverCaptureFile(new File([Uint8Array.of(1, 2)], 'shot.png', { type: 'image/png' }));
		assert.deepEqual(
			acceptedByVisible,
			[true],
			'l\'evento studio-capture deve essere destinato al composer visibile'
		);
	});

	it('senza composer visibile segnala l errore e conserva la cattura per il prossimo', async () => {
		const events: Event[] = [];
		Object.defineProperty(globalThis, 'document', {
			configurable: true,
			value: { querySelectorAll: () => [] }
		});
		Object.defineProperty(globalThis, 'window', {
			configurable: true,
			value: {
				dispatchEvent(event: Event) {
					events.push(event);
					return true;
				},
				addEventListener() {},
				removeEventListener() {}
			}
		});
		const {
			CAPTURE_ERROR_EVENT,
			CAPTURE_EVENT,
			claimPendingCaptures,
			deliverCaptureFile,
			markCaptureComposerFocus
		} = await import('../src/lib/agent/capture.ts');
		markCaptureComposerFocus(null);
		const file = new File([Uint8Array.of(1, 2)], 'shot.png', { type: 'image/png' });
		deliverCaptureFile(file);
		assert.ok(
			events.some((event) => event.type === CAPTURE_ERROR_EVENT),
			'senza destinatario l\'errore deve essere segnalato'
		);

		const visible = shell(true);
		Object.defineProperty(globalThis, 'document', {
			configurable: true,
			value: {
				querySelectorAll: (selector: string) =>
					selector === '.composer-shell' ? [visible] : []
			}
		});
		events.length = 0;
		assert.equal(claimPendingCaptures(), 1, 'la cattura in attesa va consegnata');
		const capture = events.find((event) => event.type === CAPTURE_EVENT) as CustomEvent<File> | undefined;
		assert.equal(capture?.detail, file, 'al composer arriva proprio il File catturato');
		markCaptureComposerFocus(null);
	});
});
