/**
 * OMP-06: dettatura locale nel composer, ciclo RPC di omp e privacy.
 *
 * La sessione e' quella vera (compilata con le rune SSR); il client e' finto e
 * i frame si emettono a mano, come dal canale RPC. Si verificano disponibilita'
 * assente/falsa/vera, blocco remoto, livelli limitati a 10 Hz, evento terminale
 * unico, annullamento, frame tardivi di una cattura precedente, cambio
 * sessione/processo e chiusura.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent } from '../src/lib/agent/wire.ts';

register('./session-svelte-loader.mjs', import.meta.url);
// L'import statico precederebbe la registrazione del compilatore delle rune.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');

if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
	Object.assign(globalThis, { window: globalThis });
}
Object.assign(globalThis, {
	dispatchEvent: (globalThis as { dispatchEvent?: unknown }).dispatchEvent ?? (() => true)
});

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferred<T>() {
	return Promise.withResolvers<T>();
}

type Command = { type: string; captureId?: string };

class DictationClient {
	handler: ((event: AgentSessionEvent) => void) | null = null;
	epoch = 1;
	id = 7;
	isOpen = true;
	sent: Command[] = [];
	state: Record<string, unknown> = { sessionId: 'S', dictationAvailable: true };
	pageResponder: () => Promise<{ messages?: unknown[]; totalMessages?: number }> = async () => ({
		messages: [],
		totalMessages: 0
	});
	startResponder: (() => Promise<unknown>) | null = null;
	stopResponder: (() => Promise<unknown>) | null = null;

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}

	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}

	async send<T>(command: Command): Promise<T> {
		this.sent.push({ ...command });
		if (command.type === 'get_state') return { ...this.state } as T;
		if (command.type === 'get_messages_page') return (await this.pageResponder()) as T;
		if (command.type === 'get_subagents') return { subagents: [] } as T;
		if (command.type === 'dictation_start') {
			if (this.startResponder) return (await this.startResponder()) as T;
			return {} as T;
		}
		if (command.type === 'dictation_stop') {
			if (this.stopResponder) return (await this.stopResponder()) as T;
			return { text: '' } as T;
		}
		return {} as T;
	}

	async respondUi() {}
	async abortAndRestoreQueue() {
		return null;
	}
	async open() {
		this.isOpen = true;
	}
	async close() {
		this.isOpen = false;
	}
	async abort() {}
	async forceKill() {}
	markExited() {}
}

type Session = InstanceType<typeof AgentSession>;

function openSession(machineId?: string): {
	session: Session;
	client: DictationClient;
	inserted: string[];
} {
	const client = new DictationClient();
	const session = new AgentSession({
		cwd: '/work/dictation',
		...(machineId ? { machineId } : {}),
		client: client as unknown as OmpRpcClient
	});
	session.isReady = true;
	const inserted: string[] = [];
	session.registerComposerInsertHandler((text: string) => {
		inserted.push(text);
	});
	return { session, client, inserted };
}

async function refresh(session: Session, client: DictationClient, state: Record<string, unknown>) {
	client.state = state;
	await session.refreshState();
}

function lastCaptureId(client: DictationClient, type = 'dictation_start'): string {
	const found = [...client.sent].reverse().find((command) => command.type === type);
	assert.ok(found, `comando ${type} inviato`);
	return found.captureId ?? '';
}

async function startCapture(session: Session, client: DictationClient): Promise<string> {
	const pending = session.startDictation();
	const captureId = lastCaptureId(client);
	await pending;
	return captureId;
}

function countCommands(client: DictationClient, type: string): number {
	return client.sent.filter((command) => command.type === type).length;
}

describe('OMP-06: dettatura locale', () => {
	it('abilita solo con disponibilita confermata e mai su una macchina remota', async () => {
		const { session, client } = openSession();
		session.isReady = false;
		await refresh(session, client, { sessionId: 'S' });
		assert.equal(session.dictationAvailable, null);
		assert.equal(session.canDictate, false);
		session.isReady = true;
		await session.startDictation();
		assert.equal(countCommands(client, 'dictation_start'), 0);

		await refresh(session, client, { sessionId: 'S', dictationAvailable: false });
		assert.equal(session.dictationAvailable, false);
		assert.equal(session.canDictate, false);
		await session.startDictation();
		assert.equal(countCommands(client, 'dictation_start'), 0);

		await refresh(session, client, { sessionId: 'S', dictationAvailable: true });
		assert.equal(session.dictationAvailable, true);
		assert.equal(session.canDictate, true);

		const remote = openSession('mac-remoto');
		await refresh(remote.session, remote.client, { sessionId: 'S', dictationAvailable: true });
		assert.equal(remote.session.canDictate, false);
		await remote.session.startDictation();
		assert.equal(remote.session.dictationPhase, 'idle');
		assert.equal(countCommands(remote.client, 'dictation_start'), 0);
		assert.equal(countCommands(remote.client, 'dictation_stop'), 0);
	});

	it('percorre stato, anteprima, livello e stop inserendo il testo una sola volta nella bozza', async () => {
		const { session, client, inserted } = openSession();
		await refresh(session, client, { sessionId: 'S', dictationAvailable: true });
		const captureId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId, state: 'starting' });
		client.emit({ type: 'dictation_state', captureId, state: 'recording' });
		assert.equal(session.dictationPhase, 'recording');

		// Frame di un'altra cattura: nessun effetto su livello, anteprima, esito.
		client.emit({ type: 'dictation_transcript', captureId: 'altra', text: 'sbagliato' });
		client.emit({ type: 'dictation_levels', captureId: 'altra', level: 0.99 });
		client.emit({ type: 'dictation_state', captureId: 'altra', state: 'transcribing' });
		client.emit({ type: 'dictation_end', captureId: 'altra', text: 'sbagliato' });
		assert.equal(session.dictationPhase, 'recording');
		assert.equal(session.dictationPreview, '');
		assert.equal(session.dictationLevel, 0);
		assert.deepEqual(inserted, []);

		client.emit({ type: 'dictation_transcript', captureId, text: 'Ciao' });
		client.emit({ type: 'dictation_levels', captureId, level: 0.4 });
		assert.equal(session.dictationPreview, 'Ciao');
		assert.equal(session.dictationLevel, 0.4);

		const stop = deferred<{ text: string }>();
		client.stopResponder = () => stop.promise;
		const stopping = session.stopDictation();
		assert.equal(session.dictationPhase, 'transcribing');
		assert.equal(session.dictationLevel, 0);
		assert.equal(countCommands(client, 'dictation_stop'), 1);

		client.emit({ type: 'dictation_end', captureId, text: 'Testo dettato' });
		client.emit({ type: 'dictation_end', captureId, text: 'Testo dettato' });
		assert.deepEqual(inserted, ['Testo dettato']);
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.dictationPreview, '');
		stop.resolve({ text: 'Testo dettato' });
		await stopping;
		assert.deepEqual(inserted, ['Testo dettato']);
		assert.equal(session.entries.length, 0);
		assert.equal(countCommands(client, 'prompt'), 0);
	});

	it('usa la risposta di stop se il frame terminale non e arrivato, e riporta errori senza inserire', async () => {
		const { session, client, inserted } = openSession();
		await refresh(session, client, { sessionId: 'S', dictationAvailable: true });

		const firstId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: firstId, state: 'recording' });
		client.stopResponder = async () => ({ text: 'Dalla risposta' });
		await session.stopDictation();
		assert.deepEqual(inserted, ['Dalla risposta']);
		assert.equal(session.dictationPhase, 'idle');

		const secondId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: secondId, state: 'recording' });
		client.emit({
			type: 'dictation_end',
			captureId: secondId,
			text: 'parziale',
			error: 'Permission denied: microphone'
		});
		assert.deepEqual(inserted, ['Dalla risposta']);
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.composerNotice?.level, 'error');
		assert.match(session.composerNotice?.message ?? '', /Permission denied/);

		const thirdId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: thirdId, state: 'recording' });
		client.emit({ type: 'dictation_end', captureId: thirdId, text: '', error: 'No speech detected.' });
		assert.deepEqual(inserted, ['Dalla risposta']);
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.composerNotice?.level, 'warning');

		// Silenzio: omp chiude senza errore e senza testo; nessun inserimento.
		const fourthId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: fourthId, state: 'recording' });
		client.emit({ type: 'dictation_end', captureId: fourthId, text: '   ' });
		assert.deepEqual(inserted, ['Dalla risposta']);
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.composerNotice?.level, 'warning');
	});

	it('annulla senza inserire e scarta gli eventi tardivi anche con una seconda cattura', async () => {
		const { session, client, inserted } = openSession();
		await refresh(session, client, { sessionId: 'S', dictationAvailable: true });

		const firstId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: firstId, state: 'recording' });
		client.emit({ type: 'dictation_transcript', captureId: firstId, text: 'prima' });
		session.cancelDictation();
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.dictationLevel, 0);
		assert.equal(session.dictationPreview, '');
		assert.equal(countCommands(client, 'dictation_stop'), 1);

		// Eventi del primo ciclo arrivati dopo l'annullamento.
		client.emit({ type: 'dictation_transcript', captureId: firstId, text: 'ancora prima' });
		client.emit({ type: 'dictation_levels', captureId: firstId, level: 0.8 });
		client.emit({ type: 'dictation_state', captureId: firstId, state: 'transcribing' });
		client.emit({ type: 'dictation_end', captureId: firstId, text: 'vecchio' });
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.dictationPreview, '');
		assert.deepEqual(inserted, []);

		const secondId = await startCapture(session, client);
		assert.notEqual(secondId, firstId);
		client.emit({ type: 'dictation_state', captureId: secondId, state: 'recording' });
		client.emit({ type: 'dictation_transcript', captureId: firstId, text: 'tardi' });
		client.emit({ type: 'dictation_end', captureId: firstId, text: 'vecchio due' });
		assert.equal(session.dictationPreview, '');
		assert.deepEqual(inserted, []);
		assert.equal(session.dictationPhase, 'recording');

		client.emit({ type: 'dictation_transcript', captureId: secondId, text: 'seconda' });
		client.emit({ type: 'dictation_end', captureId: secondId, text: 'seconda' });
		assert.deepEqual(inserted, ['seconda']);
		assert.equal(session.dictationPhase, 'idle');
	});

	it("annullando durante l'avvio la cattura non lascia stato ne testo", async () => {
		const { session, client, inserted } = openSession();
		await refresh(session, client, { sessionId: 'S', dictationAvailable: true });
		const start = deferred<Record<string, never>>();
		client.startResponder = () => start.promise;
		const starting = session.startDictation();
		const captureId = lastCaptureId(client);
		assert.equal(session.dictationPhase, 'starting');
		session.cancelDictation();
		assert.equal(session.dictationPhase, 'idle');
		client.emit({ type: 'dictation_end', captureId, text: 'tardivo' });
		start.resolve({});
		await starting;
		assert.equal(session.dictationPhase, 'idle');
		assert.deepEqual(inserted, []);
		assert.equal(countCommands(client, 'dictation_stop'), 1);
	});

	it('un errore di avvio azzera la fase e ferma comunque la cattura lato omp', async () => {
		const { session, client, inserted } = openSession();
		await refresh(session, client, { sessionId: 'S', dictationAvailable: true });
		client.startResponder = async () => {
			throw new Error('microfono occupato');
		};
		await session.startDictation();
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.dictationLevel, 0);
		assert.deepEqual(inserted, []);
		assert.equal(countCommands(client, 'dictation_start'), 1);
		assert.equal(countCommands(client, 'dictation_stop'), 1);
		assert.equal(session.composerNotice?.level, 'error');
		assert.match(session.composerNotice?.message ?? '', /microfono occupato/);
	});

	it('cambio sessione, rebind e chiusura azzerano la cattura e scartano i frame tardi', async () => {
		const { session, client, inserted } = openSession();
		await refresh(session, client, { sessionId: 'S', dictationAvailable: true });

		const firstId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: firstId, state: 'recording' });
		client.emit({ type: 'dictation_transcript', captureId: firstId, text: 'bozza' });
		await refresh(session, client, { sessionId: 'S2', dictationAvailable: true });
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.dictationLevel, 0);
		assert.equal(session.dictationPreview, '');
		assert.equal(countCommands(client, 'dictation_stop'), 1, 'il cambio sessione ferma il microfono');
		client.emit({ type: 'dictation_end', captureId: firstId, text: 'sbagliata' });
		assert.deepEqual(inserted, []);
		assert.equal(session.dictationAvailable, true);

		await refresh(session, client, { sessionId: 'S2', dictationAvailable: true });
		const secondId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: secondId, state: 'recording' });
		client.emit({ type: 'studio_rebind' });
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.dictationAvailable, null);
		assert.equal(session.canDictate, false);
		assert.equal(countCommands(client, 'dictation_stop'), 2, 'il rebind ferma il microfono');
		client.emit({ type: 'dictation_end', captureId: secondId, text: 'sbagliata due' });
		assert.deepEqual(inserted, []);

		await refresh(session, client, { sessionId: 'S3', dictationAvailable: true });
		session.isReady = true;
		const thirdId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: thirdId, state: 'recording' });
		await session.close();
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.dictationLevel, 0);
		assert.equal(session.dictationAvailable, null);
		assert.equal(countCommands(client, 'dictation_stop'), 3, 'la chiusura ferma il microfono');
		client.emit({ type: 'dictation_end', captureId: thirdId, text: 'sbagliata tre' });
		assert.deepEqual(inserted, []);
	});

	it('aggiorna il livello al massimo ogni 100 ms e lo azzera senza lasciare timer', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const { session, client } = openSession();
		await refresh(session, client, { sessionId: 'S', dictationAvailable: true });

		const clampedId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: clampedId, state: 'recording' });
		client.emit({ type: 'dictation_levels', captureId: clampedId, level: 9 });
		assert.equal(session.dictationLevel, 1);
		client.emit({ type: 'dictation_levels', captureId: clampedId, level: -3 });
		assert.equal(session.dictationLevel, 1);
		client.emit({ type: 'dictation_end', captureId: clampedId, text: '' });
		t.mock.timers.tick(100);
		assert.equal(session.dictationLevel, 0);

		const throttledId = await startCapture(session, client);
		client.emit({ type: 'dictation_state', captureId: throttledId, state: 'recording' });
		client.emit({ type: 'dictation_levels', captureId: throttledId, level: 0.25 });
		assert.equal(session.dictationLevel, 0.25);
		// Nello stesso intervallo il valore resta in attesa, non ridisegna.
		client.emit({ type: 'dictation_levels', captureId: throttledId, level: 0.75 });
		assert.equal(session.dictationLevel, 0.25);
		t.mock.timers.tick(100);
		assert.equal(session.dictationLevel, 0.75);

		// Un secondo evento ravvicinato che finisce: il timer pendente non riaccende l'indicatore.
		client.emit({ type: 'dictation_levels', captureId: throttledId, level: 0.5 });
		session.cancelDictation();
		t.mock.timers.tick(100);
		assert.equal(session.dictationPhase, 'idle');
		assert.equal(session.dictationLevel, 0);
		await flush();
	});
});
