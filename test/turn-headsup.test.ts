/**
 * Heads-up di fine turno (Gate R40): fatti certi, priorita' delle
 * fonti, frase unica e tool `studio_headsup`. Il cablaggio dell'estensione
 * (inclusione nel binario e `-e`) vive in `extension-wiring.test.ts`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	agentHeadsUp,
	clampSentence,
	collectTurnFacts,
	factsSentence,
	headsUpSeenKey,
	isHeadsUpToolEntry,
	lastTurnEntries,
	resolveHeadsUp,
	verifyKey,
	HEADS_UP_MAX_CHARS,
	type HeadsUpPhrases
} from '../src/lib/agent/turnHeadsUp.ts';
import studioHeadsUpExtension, { normalizeHeadsUpText } from '../extensions/studio-headsup.ts';
import type { TranscriptEntry } from '../src/lib/agent/session.svelte.ts';

let nextId = 1;
function user(content = 'fai il lavoro'): TranscriptEntry {
	return { id: nextId++, kind: 'user', content, images: [] };
}
function assistant(text: string): TranscriptEntry {
	return { id: nextId++, kind: 'assistant', blocks: [{ type: 'text', text }] };
}
function bash(command: string, exitCode = 0, isError = false): TranscriptEntry {
	return {
		id: nextId++,
		kind: 'tool',
		toolCallId: `c${nextId}`,
		toolName: 'bash',
		args: { command },
		result: { content: [], details: exitCode !== 0 ? { exitCode } : {}, isError },
		running: false,
		startedAt: 0
	};
}
function tool(toolName: string, args: Record<string, unknown>, details: unknown = {}, isError = false): TranscriptEntry {
	return {
		id: nextId++,
		kind: 'tool',
		toolCallId: `c${nextId}`,
		toolName,
		args,
		result: { content: [], details, isError },
		running: false,
		startedAt: 0
	};
}

const phrases: HeadsUpPhrases = {
	failed: (c) => `«${c}» è fallito e non è stato rieseguito con successo`,
	failedTwo: (a, b) => `«${a}» e «${b}» sono falliti e non sono stati rieseguiti con successo`,
	failedMany: (c, n) => `«${c}» e altri ${n} comandi di verifica sono falliti senza essere risolti`,
	expiredQuestion: () => "una domanda è scaduta senza risposta e l'agente ha proseguito con la scelta predefinita"
};

describe('Heads-up: fatti certi del turno', () => {
	it('considera solo i comandi di verifica, non grep o ls che escono con 1', () => {
		assert.equal(verifyKey('npm test'), 'npm test');
		assert.equal(verifyKey('cd src-tauri && cargo check --all'), 'cargo check');
		assert.equal(verifyKey('npx svelte-check --tsconfig x'), 'npx svelte-check');
		assert.equal(verifyKey('npm run check:commands'), 'npm run check:commands');
		assert.equal(verifyKey('grep -rn foo src'), null);
		assert.equal(verifyKey('ls missing'), null);
		const facts = collectTurnFacts([bash('grep -rn foo src', 1), bash('ls missing', 2)]);
		assert.deepEqual(facts, []);
	});

	it('un test fallito e poi riuscito non e\' un fatto; uno fallito per ultimo si', () => {
		assert.deepEqual(collectTurnFacts([bash('npm test', 1), bash('npm test')]), []);
		const failed = bash('npm test', 1);
		const facts = collectTurnFacts([bash('npm test'), failed]);
		assert.equal(facts.length, 1);
		assert.equal(facts[0].kind, 'failed-command');
		assert.equal(facts[0].entryId, failed.id);
		assert.equal(facts[0].subject, 'npm test');
	});

	it('un timeout del comando (isError) conta come fallimento', () => {
		const facts = collectTurnFacts([bash('cargo test', 0, true)]);
		assert.equal(facts[0]?.kind, 'failed-command');
	});

	it('push, cancellazioni e file delicati non sono fatti: li ha chiesti l\'utente', () => {
		assert.deepEqual(
			collectTurnFacts([
				bash('git push origin main'),
				bash('rm -rf src/lib/old'),
				tool('edit', { path: 'package.json' }),
				tool('edit', { path: 'AGENTS.md' })
			]),
			[]
		);
	});

	it('un comando di verifica solo citato in uno script o in una ricerca non conta', () => {
		assert.equal(verifyKey('rg -n "npm test" docs'), null);
		assert.equal(verifyKey("git commit -m 'fix: cargo check'"), null);
		assert.equal(verifyKey("cat > /tmp/a.py <<'E'\nnpm test\nE\npython3 /tmp/a.py"), null);
		assert.equal(verifyKey("cat > /tmp/a <<'E'\nciao\nE\nnpm test"), 'npm test');
		assert.equal(verifyKey('out="$(npm test 2>&1)"'), 'npm test');
	});

	it('di una catena lunga nomina solo il pezzo che verifica', () => {
		const [fact] = collectTurnFacts([bash("cat > /tmp/a <<'E'\nx\nE\ncd app && cargo check --all 2>&1 | tail -3", 101)]);
		assert.equal(fact.subject, 'cargo check --all 2>&1');
	});

	it('riconosce una domanda ask scaduta (singola e multipla)', () => {
		const single = tool('ask', { question: 'A o B?' }, { timedOut: true, selectedOptions: ['A'] });
		const multi = tool('ask', { questions: [] }, { results: [{ timedOut: false }, { timedOut: true }] });
		const facts = collectTurnFacts([single, multi]);
		assert.deepEqual(
			facts.map((f) => f.kind),
			['expired-question', 'expired-question']
		);
	});

	it('ordina per gravita\': comando fallito prima di tutto', () => {
		const facts = collectTurnFacts([tool('ask', {}, { timedOut: true }), bash('npm test', 1)]);
		assert.deepEqual(
			facts.map((f) => f.kind),
			['failed-command', 'expired-question']
		);
	});
});

describe('Heads-up: una frase sola', () => {
	it('compone una clausola per categoria, con maiuscola e punto', () => {
		const expired = tool('ask', {}, { timedOut: true });
		assert.equal(
			factsSentence(collectTurnFacts([bash('npm test', 1), expired]), phrases),
			"«npm test» è fallito e non è stato rieseguito con successo; una domanda è scaduta senza risposta e l'agente ha proseguito con la scelta predefinita."
		);
		assert.match(factsSentence(collectTurnFacts([expired]), phrases) ?? '', /^Una domanda è scaduta/);
		assert.equal(factsSentence([], phrases), null);
	});

	it('raggruppa piu\' comandi falliti', () => {
		const two = collectTurnFacts([bash('npm test', 1), bash('cargo check', 101)]);
		assert.equal(
			factsSentence(two, phrases),
			'«npm test» e «cargo check» sono falliti e non sono stati rieseguiti con successo.'
		);
		const three = collectTurnFacts([bash('npm test', 1), bash('cargo check', 101), bash('npm run lint', 1)]);
		assert.match(factsSentence(three, phrases) ?? '', /^«npm test» e altri 2 comandi/);
	});

	it('clampSentence comprime righe e markdown e taglia a 220 caratteri', () => {
		assert.equal(clampSentence('  - **Ha cambiato**\n lo `schema`  '), 'Ha cambiato lo schema');
		const long = clampSentence('parola '.repeat(80));
		assert.ok(long.length <= HEADS_UP_MAX_CHARS);
		assert.ok(long.endsWith('…'));
	});
});

describe('Heads-up: fonti e priorita\'', () => {
	it('la frase dell\'agente vince sui fatti', () => {
		const facts = collectTurnFacts([bash('npm test', 1)]);
		const base = { facts, factsText: factsSentence(facts, phrases), fallbackEntryId: 99 };
		const agent = resolveHeadsUp({ ...base, agent: { text: 'Non ho compilato il Rust.', entryId: 5 } });
		assert.equal(agent?.source, 'agent');
		assert.equal(agent?.targetEntryId, facts[0].entryId);
		assert.equal(resolveHeadsUp({ ...base, agent: null })?.source, 'facts');
		assert.equal(resolveHeadsUp({ facts: [], factsText: null, fallbackEntryId: 1, agent: null }), null);
	});

	it('senza fatti il clic porta all\'ultima risposta', () => {
		const hu = resolveHeadsUp({ facts: [], factsText: null, fallbackEntryId: 42, agent: { text: 'x', entryId: 1 } });
		assert.equal(hu?.targetEntryId, 42);
	});

	it('legge l\'ultima chiamata studio_headsup del turno e ignora quelle in errore', () => {
		const turn = [
			tool('studio_headsup', { text: 'prima' }),
			tool('studio_headsup', { text: 'seconda\nriga' }),
			tool('studio_headsup', { text: 'sbagliata' }, {}, true)
		];
		assert.equal(agentHeadsUp(turn)?.text, 'seconda riga');
		assert.ok(isHeadsUpToolEntry(turn[0]));
		assert.equal(agentHeadsUp([assistant('ciao')]), null);
	});

	it('riconosce studio_headsup lanciato da bash, non le semplici citazioni', () => {
		const said = (command: string, exit = 0) => agentHeadsUp([bash(command, exit)])?.text;
		assert.equal(said('studio_headsup "Manca l\'installer; usa \\"prova\\"." 2>&1 | tail -1'), 'Manca l\'installer; usa "prova".');
		assert.equal(said("cd app && studio_headsup --text 'Test non eseguiti.'"), 'Test non eseguiti.');
		assert.equal(said(`studio_headsup -j '{"text":"Da JSON."}'`), 'Da JSON.');
		assert.equal(said("studio_headsup -j '{rotto'"), undefined);
		assert.equal(said('studio_headsup "fallita"', 1), undefined);
		assert.equal(said('studio_headsup --help'), undefined);
		assert.equal(said('rg studio_headsup "src"'), undefined);
	});

	it('lastTurnEntries parte dall\'ultimo messaggio utente', () => {
		const a = assistant('vecchio');
		const u = user();
		const b = assistant('nuovo');
		assert.deepEqual(lastTurnEntries([a, u, b]), [b]);
		assert.deepEqual(lastTurnEntries([a]), [a]);
	});

	it('la chiave «visto» dipende da sessione e frase, non dagli id del transcript', () => {
		assert.equal(headsUpSeenKey('s1', 'abc'), headsUpSeenKey('s1', 'abc'));
		assert.notEqual(headsUpSeenKey('s1', 'abc'), headsUpSeenKey('s2', 'abc'));
		assert.notEqual(headsUpSeenKey('s1', 'abc'), headsUpSeenKey('s1', 'abd'));
		assert.match(headsUpSeenKey(null, 'x'), /^nosession\|/);
	});
});

describe('Estensione studio-headsup', () => {
	type Registered = {
		name: string;
		approval: string;
		description: string;
		execute: (id: string, params: unknown) => Promise<{ content: { text: string }[]; isError?: boolean; details?: Record<string, unknown> }>;
	};
	const registered = new Map<string, Registered>();
	const fakeZod = {
		object: () => fakeZod,
		string: () => fakeZod,
		optional: () => fakeZod,
		describe: () => fakeZod
	};
	studioHeadsUpExtension({
		zod: fakeZod as never,
		registerTool: (def: unknown) => {
			const tool = def as Registered;
			registered.set(tool.name, tool);
		}
	});

	it('registra studio_headsup in sola lettura con la regola d\'uso nella descrizione', () => {
		const tool = registered.get('studio_headsup');
		assert.ok(tool);
		assert.equal(tool.approval, 'read');
		assert.match(tool.description, /UNA sola frase/);
		assert.match(tool.description, /NON chiamarlo per riassumere/);
	});

	it('rifiuta una frase vuota e normalizza il testo', async () => {
		const tool = registered.get('studio_headsup')!;
		const ok = await tool.execute('1', { text: '  Ha cambiato lo schema\n del DB. ' });
		assert.equal(ok.content[0].text, 'ok');
		assert.equal(ok.details?.text, 'Ha cambiato lo schema del DB.');
		const empty = await tool.execute('2', { text: '   ' });
		assert.equal(empty.isError, true);
		assert.equal(normalizeHeadsUpText(42), '');
		assert.ok(normalizeHeadsUpText('x'.repeat(500)).length <= 220);
	});
});
