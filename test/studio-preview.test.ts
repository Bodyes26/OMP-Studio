import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
	mkdtempSync,
	rmSync,
	existsSync,
	readFileSync,
	readdirSync,
	writeFileSync,
	symlinkSync
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import studioExtension from '../extensions/studio-diagram.ts';

describe('Estensione studio_preview: sicurezza, confinamento e I/O atomico', () => {
	let tempProjectDir: string;
	let tempExchangeRoot: string;
	// `OMP_STUDIO_LOCALE` cambia i messaggi di errore di `studio-diagram.ts`
	// (`tr`): senza isolarlo, il test cerca il testo inglese ma su una macchina
	// con locale italiana riceve quello italiano e fallisce senza che il codice
	// sia sbagliato. I messaggi asseriti sono quelli inglesi.
	const isolatedEnv = ['LOCALAPPDATA', 'HOME', 'OMP_PROJECT_ID', 'OMP_LANE_ID', 'OMP_STUDIO_LOCALE'] as const;
	const savedEnv = new Map<string, string | undefined>();
	interface RegisteredTool {
		name: string;
		label: string;
		description: string;
		approval: string;
		execute: (
			toolCallId: string,
			params: { title?: string; code?: string; name?: string; description?: string; mermaid?: string },
			signal: AbortSignal | undefined,
			onUpdate: unknown,
			ctx: { sessionManager?: { getCwd?: () => string; getSessionId?: () => string } } | undefined
		) => Promise<{ content: { type: string; text: string }[]; isError?: boolean }>;
	}

	let registeredTools: Map<string, RegisteredTool>;

	before(() => {
		tempProjectDir = mkdtempSync(join(tmpdir(), 'omp-studio-preview-test-'));
		// Il tool scrive la notifica nella cartella di scambio osservata da Studio:
		// senza isolamento, un `npm test` lanciato da un terminale di Studio apre
		// un'anteprima fantasma nella corsia dell'agente (ID ereditati dall'ambiente).
		tempExchangeRoot = mkdtempSync(join(tmpdir(), 'omp-studio-exchange-test-'));
		for (const key of isolatedEnv) savedEnv.set(key, process.env[key]);
		process.env.LOCALAPPDATA = tempExchangeRoot;
		process.env.HOME = tempExchangeRoot;
		delete process.env.OMP_PROJECT_ID;
		delete process.env.OMP_LANE_ID;
		process.env.OMP_STUDIO_LOCALE = 'en';
		registeredTools = new Map();

		// Mock Zod builder per la registrazione dei tool
		const mockZod = {
			object: (shape: Record<string, unknown>) => ({
				shape,
				optional: () => mockZod.object(shape),
				describe: () => mockZod.object(shape)
			}),
			string: () => ({
				optional: () => mockZod.string(),
				describe: () => mockZod.string()
			}),
			boolean: () => ({
				optional: () => mockZod.boolean(),
				describe: () => mockZod.boolean()
			})
		};

		const mockPi = {
			zod: mockZod,
			registerTool: (def: RegisteredTool) => {
				registeredTools.set(def.name, def);
			}
		};

		studioExtension(mockPi);
	});

	after(() => {
		for (const [key, value] of savedEnv) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		try {
			rmSync(tempProjectDir, { recursive: true, force: true });
			rmSync(tempExchangeRoot, { recursive: true, force: true });
		} catch {
			// ignore cleanup error
		}
	});

	it('registra studio_preview con approval "write" e studio_diagram con "read"', () => {
		const previewTool = registeredTools.get('studio_preview');
		assert.ok(previewTool, 'studio_preview tool deve essere registrato');
		assert.equal(previewTool.approval, 'write', 'studio_preview deve richiedere approval "write"');

		const diagramTool = registeredTools.get('studio_diagram');
		assert.ok(diagramTool, 'studio_diagram tool deve essere registrato');
		assert.equal(diagramTool.approval, 'read', 'studio_diagram richiede approval "read"');
	});

	it('studio_diagram riporta all agente l errore del disegno (ANT-016)', async () => {
		const tool = registeredTools.get('studio_diagram');
		assert.ok(tool);
		const base = process.platform === 'win32' ? join(tempExchangeRoot, 'omp-studio') : join(tempExchangeRoot, '.omp-studio');
		const run = async (ack: object) => {
			const known = new Set(existsSync(join(base, 'diagrams')) ? readdirSync(join(base, 'diagrams')) : []);
			const result = tool.execute('call', { title: 'Flusso', mermaid: 'flowchart LR\n A --> [B' }, undefined, undefined, undefined);
			const file = readdirSync(join(base, 'diagrams')).find((name) => !known.has(name) && name.endsWith('.json'));
			assert.ok(file);
			const ackFile = join(base, 'previews', file.replace('.json', '.ack.json'));
			writeFileSync(ackFile, JSON.stringify(ack));
			const value = await result;
			assert.equal(existsSync(ackFile), false);
			return value;
		};
		const failed = await run({ ok: false, message: 'Parse error', line: 2, text: 'A --> [B' });
		assert.equal(failed.isError, true);
		assert.match(failed.content[0].text, /on line 2: A --> \[B[\s\S]*Fix the source/);
		const drawn = await run({ ok: true });
		assert.equal(drawn.isError, undefined);
		assert.match(drawn.content[0].text, /drawn/);
	});

	it('spiega lo «Script error.» opaco della sandbox e come leggere l errore vero', async () => {
		const tool = registeredTools.get('studio_preview');
		assert.ok(tool);
		const base = join(tempExchangeRoot, process.platform === 'win32' ? 'omp-studio' : '.omp-studio', 'previews');
		const ctx = { sessionManager: { getCwd: () => tempProjectDir, getSessionId: () => 'test-session-opaque' } };
		const run = async (error: { message: string; line: number; column: number }) => {
			const known = new Set(existsSync(base) ? readdirSync(base) : []);
			// Caso reale del 2026-12-12: pagina con memoria locale, vietata nella sandbox.
			const code = "<style>p{margin:0}</style><p>Voci</p><script>const s = JSON.parse(localStorage.getItem('k') || '{}');</script>";
			const result = tool.execute('call-opaque', { title: 'Revisione', code }, undefined, undefined, ctx);
			const file = readdirSync(base).find((name) => !known.has(name) && name.endsWith('.json'));
			assert.ok(file);
			writeFileSync(join(base, file.replace('.json', '.ack.json')), JSON.stringify({ version: 1, id: file.slice(0, -5), ok: false, errors: [error] }));
			const value = await result;
			assert.equal(value.isError, true);
			return value.content[0].text;
		};
		const opaque = await run({ message: 'Script error.', line: 0, column: 0 });
		assert.match(opaque, /localStorage/);
		assert.match(opaque, /catch \(e\) \{ Promise\.reject\(e\) \}/);
		assert.doesNotMatch(opaque, /line 0/);
		// Un errore gia' leggibile resta com'e', senza la spiegazione.
		const clear = await run({ message: 'x is not defined', line: 12, column: 3 });
		assert.match(clear, /- x is not defined \(line 12:3\)/);
		assert.doesNotMatch(clear, /Promise\.reject/);
	});

	it('rifiuta prototipi con codice vuoto', async () => {
		const previewTool = registeredTools.get('studio_preview');
		const ctx = {
			sessionManager: {
				getCwd: () => tempProjectDir,
				getSessionId: () => 'test-session-1'
			}
		};

		const res = await previewTool.execute('call-1', { title: 'Test', code: '   ' }, undefined, undefined, ctx);
		assert.equal(res.isError, true);
	});

	it('genera slug sicuro confinato ed esegue scrittura atomica e .gitignore', async () => {
		const previewTool = registeredTools.get('studio_preview');
		const ctx = {
			sessionManager: {
				getCwd: () => tempProjectDir,
				getSessionId: () => 'test-session-2'
			}
		};

		// Prova con nome contenente tentativi di directory traversal e caratteri non validi
		const res = await previewTool.execute(
			'call-2',
			{
				title: 'Card Prova',
				name: '../../../etc/passwd:hack?*#',
				code: 'export default function Card() { return <div>Card Content</div>; }'
			},
			// Nessuno Studio scrive l'ack: si interrompe subito l'attesa del riscontro.
			AbortSignal.timeout(100),
			undefined,
			ctx
		);

		assert.equal(res.isError, undefined);
		assert.ok(res.content[0].text.includes('proto/passwd-hack.html') || res.content[0].text.includes('proto/'));

		// Verifica che proto/ esista nel cwd del progetto
		const protoDir = join(tempProjectDir, 'proto');
		assert.ok(existsSync(protoDir));

		// Verifica che .gitignore contenga proto/
		const gitignore = readFileSync(join(tempProjectDir, '.gitignore'), 'utf8');
		assert.ok(gitignore.includes('proto/'));

		// Verifica che il file generato contenga il codice racchiuso nel template
		const generatedFile = join(protoDir, 'passwd-hack.html');
		assert.ok(existsSync(generatedFile));
		const htmlContent = readFileSync(generatedFile, 'utf8');
		assert.ok(htmlContent.includes('Card Content'));
		assert.ok(htmlContent.includes('<!DOCTYPE html>'));
	});

	it('lascia statico un frammento HTML/CSS e passa da React solo il JSX', async () => {
		const previewTool = registeredTools.get('studio_preview');
		const ctx = { sessionManager: { getCwd: () => tempProjectDir, getSessionId: () => 'test-session-static' } };
		// Card con token CSS come quella del lavoro reale del 2026-12-08: dentro JSX le graffe rompevano Babel.
		const markup = '<style>:root{--brand:oklch(0.62 0.19 355)}.card{color:var(--brand)}</style>\n<article class="card"><h2>In coda → In corsia</h2></article>';
		await previewTool.execute('call-static', { title: 'Card statica', name: 'static-card', code: markup }, AbortSignal.timeout(100), undefined, ctx);
		const staticHtml = readFileSync(join(tempProjectDir, 'proto', 'static-card.html'), 'utf8');
		assert.ok(staticHtml.includes(markup), 'il markup resta com\'e');
		assert.ok(!/<script/i.test(staticHtml), 'nessuno script: niente React, Babel o Tailwind');

		await previewTool.execute(
			'call-jsx',
			{ title: 'Card JSX', name: 'jsx-card', code: '<div className="p-4" onClick={() => {}}>Ciao</div>' },
			AbortSignal.timeout(100),
			undefined,
			ctx
		);
		const jsxHtml = readFileSync(join(tempProjectDir, 'proto', 'jsx-card.html'), 'utf8');
		assert.ok(jsxHtml.includes('type="text/babel"'), 'il JSX passa ancora da Babel');
	});

	it('rifiuta la scrittura se .gitignore è un symlink', async () => {
		const symlinkTestDir = mkdtempSync(join(tmpdir(), 'omp-preview-symlink-gi-'));
		const targetFile = join(symlinkTestDir, 'actual-gitignore');
		writeFileSync(targetFile, '# real gitignore\n', 'utf8');
		const gitignorePath = join(symlinkTestDir, '.gitignore');

		let canSymlink = true;
		try {
			symlinkSync(targetFile, gitignorePath, 'file');
		} catch {
			canSymlink = false; // Windows senza privilegi o developer mode
		}

		if (canSymlink) {
			const previewTool = registeredTools.get('studio_preview');
			const ctx = {
				sessionManager: {
					getCwd: () => symlinkTestDir,
					getSessionId: () => 'test-symlink'
				}
			};

			const res = await previewTool.execute(
				'call-symlink-gi',
				{ title: 'Symlink Test', code: 'function App() { return <div>Test</div>; }' },
				undefined,
				undefined,
				ctx
			);

			assert.equal(res.isError, true);
			assert.ok(res.content[0].text.includes('symbolic link or junction'));
		}

		try {
			rmSync(symlinkTestDir, { recursive: true, force: true });
		} catch {}
	});

	it('rifiuta la scrittura se proto/ è un symlink', async () => {
		const symlinkTestDir = mkdtempSync(join(tmpdir(), 'omp-preview-symlink-proto-'));
		const outsideDir = mkdtempSync(join(tmpdir(), 'omp-preview-outside-'));
		const protoPath = join(symlinkTestDir, 'proto');

		let canSymlink = true;
		try {
			symlinkSync(outsideDir, protoPath, 'dir');
		} catch {
			canSymlink = false;
		}

		if (canSymlink) {
			const previewTool = registeredTools.get('studio_preview');
			const ctx = {
				sessionManager: {
					getCwd: () => symlinkTestDir,
					getSessionId: () => 'test-symlink-proto'
				}
			};

			const res = await previewTool.execute(
				'call-symlink-proto',
				{ title: 'Proto Symlink Test', code: 'function App() { return <div>Test</div>; }' },
				undefined,
				undefined,
				ctx
			);

			assert.equal(res.isError, true);
			assert.ok(res.content[0].text.includes('symbolic link or junction'));
		}

		try {
			rmSync(symlinkTestDir, { recursive: true, force: true });
			rmSync(outsideDir, { recursive: true, force: true });
		} catch {}
	});

	it('rifiuta la scrittura se il file foglia è un symlink', async () => {
		const symlinkTestDir = mkdtempSync(join(tmpdir(), 'omp-preview-symlink-leaf-'));
		const outsideFile = join(symlinkTestDir, 'outside.html');
		writeFileSync(outsideFile, '<html></html>', 'utf8');

		const protoDir = join(symlinkTestDir, 'proto');
		mkdtempSync(protoDir);
		const leafPath = join(protoDir, 'target-leaf.html');

		let canSymlink = true;
		try {
			symlinkSync(outsideFile, leafPath, 'file');
		} catch {
			canSymlink = false;
		}

		if (canSymlink) {
			const previewTool = registeredTools.get('studio_preview');
			const ctx = {
				sessionManager: {
					getCwd: () => symlinkTestDir,
					getSessionId: () => 'test-symlink-leaf'
				}
			};

			const res = await previewTool.execute(
				'call-symlink-leaf',
				{
					title: 'Target Leaf Test',
					name: 'target-leaf',
					code: 'function App() { return <div>Test</div>; }'
				},
				undefined,
				undefined,
				ctx
			);

			assert.equal(res.isError, true);
			assert.ok(res.content[0].text.includes('symbolic link or junction'));
		}

		try {
			rmSync(symlinkTestDir, { recursive: true, force: true });
		} catch {}
	});

	/**
	 * PF-P4: la conferma arriva come evento di scrittura nella cartella di
	 * scambio, non con una lettura ogni 150 ms. Qui l'ack viene scritto mentre
	 * lo strumento attende: se il percorso a eventi non funzionasse, il test
	 * cadrebbe nel timeout di 8 secondi.
	 */
	it('attende la conferma come evento e restituisce l\'esito appena arriva', async () => {
		const previewTool = registeredTools.get('studio_preview');
		const ctx = {
			sessionManager: {
				getCwd: () => tempProjectDir,
				getSessionId: () => 'test-session-ack'
			}
		};
		const exchangeDir = join(tempExchangeRoot, process.platform === 'win32' ? 'omp-studio' : '.omp-studio', 'previews');
		// I test precedenti hanno lasciato le loro notifiche: conta solo quella nuova.
		const before = new Set(existsSync(exchangeDir) ? readdirSync(exchangeDir) : []);
		const started = Date.now();
		const execution = previewTool.execute(
			'call-ack-1',
			{ title: 'Ack Card', code: '<div>Ciao</div>' },
			undefined,
			undefined,
			ctx
		);

		let ackWritten = false;
		for (let attempt = 0; attempt < 300 && !ackWritten; attempt += 1) {
			if (existsSync(exchangeDir)) {
				for (const name of readdirSync(exchangeDir)) {
					if (!name.endsWith('.json') || name.endsWith('.ack.json') || name.startsWith('.')) continue;
					if (before.has(name)) continue;
					let payload: { id?: unknown } | null = null;
					try {
						payload = JSON.parse(readFileSync(join(exchangeDir, name), 'utf8'));
					} catch {
						continue;
					}
					const id = typeof payload?.id === 'string' ? payload.id : null;
					if (!id) continue;
					writeFileSync(
						join(exchangeDir, `${id}.ack.json`),
						JSON.stringify({ version: 1, id, ok: true, errors: [], width: 1280, height: 720 }),
						'utf8'
					);
					ackWritten = true;
					break;
				}
			}
			if (!ackWritten) await new Promise((resolve) => setTimeout(resolve, 20));
		}
		assert.equal(ackWritten, true, 'la notifica di scambio compare nella cartella');

		const res = await execution;
		const text = res.content.map((part) => part.text ?? '').join('\n');
		assert.equal(res.isError, undefined);
		assert.match(text, /rendered in Studio \(1280x720, no errors\)/);
		assert.ok(Date.now() - started < 7000, 'la conferma non deve aspettare il timeout');
	});
});
