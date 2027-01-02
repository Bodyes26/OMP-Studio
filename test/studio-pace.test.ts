import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import studioPaceExtension, {
	adjustedTimeout,
	classifyCommand,
	createPaceCounter,
	HEAVY_WAIT_SECONDS,
	isReadOnlyBash,
	lockDirectory,
	originalCommand,
	parseHeavyMode,
	prepareBashCall,
	slotsFor,
	wrapLocked
} from "../extensions/studio-pace.ts";
import { originalCommand as originalCommandView } from "../src/lib/agent/tools/pace.ts";

function tempLockDir(): string {
	return mkdtempSync(join(tmpdir(), "studio-pace-"));
}

it("un comando avvolto ricopiato dentro uno piu' lungo non prende un secondo blocco", () => {
	const env = { OMP_STUDIO_HEAVY: "one" };
	const lockDir = tempLockDir();
	const deps = { memoryBytes: 8 * 2 ** 30, platform: "darwin", home: tmpdir(), lockDir };
	const first = prepareBashCall({ command: "npm run check" }, env, deps);
	assert.ok(first?.command);
	assert.equal(prepareBashCall({ command: `cd /tmp && ${first.command}` }, env, deps), undefined);
	rmSync(lockDir, { recursive: true, force: true });
});

function shellAvailable(shell: string, probe: string): boolean {
	try {
		const result = spawnSync(shell, ["-c", probe], { encoding: "utf8", timeout: 5000 });
		return result.status === 0;
	} catch {
		return false;
	}
}

const HAS_BASH = shellAvailable("bash", "exit 0");
const HAS_FLOCK = HAS_BASH && shellAvailable("bash", "command -v flock >/dev/null 2>&1");
const SKIP_REAL = !HAS_BASH
	? "bash non disponibile"
	: !HAS_FLOCK
		? "flock non disponibile nel PATH"
		: false;

interface BashResult {
	code: number | null;
	stdout: string;
	stderr: string;
	elapsedMs: number;
}

function runBash(script: string, timeoutMs = 10000): Promise<BashResult> {
	const started = Date.now();
	const { promise, resolve, reject } = Promise.withResolvers<BashResult>();
	const child = spawn("bash", ["-c", script], { stdio: ["ignore", "pipe", "pipe"] });
	let stdout = "";
	let stderr = "";
	// Attesa reale necessaria: qui si misura quanto un processo aspetta il lock.
	const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
	child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
		stdout += chunk;
	});
	child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
		stderr += chunk;
	});
	child.on("error", (error) => {
		clearTimeout(timer);
		reject(error);
	});
	child.on("close", (code) => {
		clearTimeout(timer);
		resolve({ code, stdout, stderr, elapsedMs: Date.now() - started });
	});
	return promise;
}

interface RunningBash {
	child: ChildProcess;
	/** Si risolve quando l'output contiene `needle`: si aspetta il segnale, non un tempo fisso. */
	waitForOutput(needle: string): Promise<void>;
	done: Promise<{ code: number | null; stdout: string; stderr: string }>;
}

function startBash(script: string): RunningBash {
	const child = spawn("bash", ["-c", script], { stdio: ["ignore", "pipe", "pipe"] });
	let stdout = "";
	let stderr = "";
	const waiters: Array<{ needle: string; resolve: () => void }> = [];
	child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
		stdout += chunk;
		for (let index = waiters.length - 1; index >= 0; index -= 1) {
			const waiter = waiters[index]!;
			if (stdout.includes(waiter.needle)) {
				waiters.splice(index, 1);
				waiter.resolve();
			}
		}
	});
	child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
		stderr += chunk;
	});
	const done = Promise.withResolvers<{ code: number | null; stdout: string; stderr: string }>();
	child.on("error", (error) => done.reject(error));
	child.on("close", (code) => done.resolve({ code, stdout, stderr }));
	return {
		child,
		waitForOutput(needle: string) {
			if (stdout.includes(needle)) return Promise.resolve();
			const waiter = Promise.withResolvers<void>();
			waiters.push({ needle, resolve: waiter.resolve });
			return waiter.promise;
		},
		done: done.promise
	};
}

describe("studio-pace: classificazione dei comandi pesanti", () => {
	const cases: Array<[string, "check" | "build" | null]> = [
		// Controlli brevi (90 s)
		["npm run check", "check"],
		["pnpm check", "check"],
		["npm run lint", "check"],
		["yarn lint:fix", "check"],
		["bun run typecheck", "check"],
		["tsc --noEmit", "check"],
		["npx tsc --noEmit", "check"],
		["svelte-check", "check"],
		["pnpm exec svelte-check", "check"],
		["vue-tsc --build", "check"],
		// Compilazioni, build e suite (600 s)
		["cargo check", "build"],
		["cargo clippy --all-targets", "build"],
		["cargo build", "build"],
		["cargo test", "build"],
		["cargo run", "build"],
		["cargo +nightly test", "build"],
		["cargo --manifest-path Cargo.toml build", "build"],
		["npm run build", "build"],
		["npm test", "build"],
		["npm run test:unit", "build"],
		["pnpm test", "build"],
		["yarn build", "build"],
		["bun run build", "build"],
		["bun test", "build"],
		["npx vitest run", "build"],
		["pnpm dlx jest", "build"],
		["vite build", "build"],
		["next build", "build"],
		["webpack", "build"],
		["jest", "build"],
		["playwright test", "build"],
		["pytest tests/", "build"],
		["go test ./...", "build"],
		["go build ./cmd/app", "build"],
		["gradle test", "build"],
		["./gradlew build", "build"],
		["mvn test", "build"],
		["dotnet build", "build"],
		["dotnet test", "build"],
		["msbuild App.csproj", "build"],
		["xcodebuild -scheme App", "build"],
		["swift build", "build"],
		["docker build .", "build"],
		["make", "build"],
		["tauri build", "build"],
		// Prefissi, catene e pipe
		["cd packages/app && npm test", "build"],
		["cd .. && cd app && cargo build", "build"],
		["FOO=1 BAR=2 npm test", "build"],
		["timeout 600 npm test", "build"],
		["time npm test", "build"],
		["timeout -s KILL 60 tsc --noEmit", "check"],
		["npm test | tee test.log", "build"],
		["echo done; npm run build", "build"],
		["npm run lint || true", "check"],
		// Leggeri: varianti, server, attese, stringhe
		["npm test -- --file test/one.test.ts", null],
		["npm test --prepared --file test/one.test.ts", null],
		["tsc --version", null],
		["cargo build --help", null],
		["npm run dev", null],
		["npm start", null],
		["pnpm serve", null],
		["npm run preview", null],
		["npm run test:watch", null],
		["npm run build:watch", null],
		["vite", null],
		["next dev", null],
		["webpack serve", null],
		["tsc --watch", null],
		["npm run nightly", null],
		["npm run release:macos", null],
		["npm run release", null],
		["npm run verify:cloud", null],
		["gh run watch 12345", null],
		["macchina_esegui cargo test", null],
		["grep cargo src/main.rs", null],
		["rg 'npm run build' .", null],
		['echo "npm test"', null],
		['git commit -m "cargo build"', null],
		["# npm test", null],
		["echo hi # cargo build", null],
		["cat <<EOF\nnpm test\nEOF", null],
		["go vet ./...", null],
		["dotnet run", null],
		["playwright install", null],
		["docker compose up", null],
		["cargo watch -x test", null],
		["rm -rf node_modules", null]
	];

	for (const [command, expected] of cases) {
		it(`${expected ?? "leggero"}: ${JSON.stringify(command)}`, () => {
			assert.equal(classifyCommand(command), expected);
		});
	}

	it("non classifica comandi che non si possono riscrivere con sicurezza", () => {
		for (const unsafe of [
			"npm test 'unterminated",
			'npm test "unterminated',
			"cargo build <<EOF\nnpm test",
			"npm test \\",
			"npm test }",
			"npm test $(cargo build"
		]) {
			assert.equal(classifyCommand(unsafe), null, unsafe);
		}
	});
});

describe("studio-pace: wrapper e comando originale", () => {
	it("costruisce e toglie l'involucro esatto", () => {
		const lockDir = tempLockDir();
		try {
			const samples = [
				"npm run check",
				"npm test -- --file 'test/one two.test.ts'",
				"cargo test <<EOF\nnpm test\nEOF",
				"cd packages/app && npm run build\n",
				"npm run check # commento finale",
				"npm test\nnpm run build",
				"echo 'single quotes' && npm test",
				"cargo build <<-'EOF'\n\tnpm test\n\tEOF",
				'npm test && echo "}"'
			];
			for (const sample of samples) {
				for (const slots of [1, 2] as const) {
					for (const locale of ["it", "en"] as const) {
						const wrapped = wrapLocked(sample, { slots, waitSeconds: 600, lockDir, locale });
						assert.notEqual(wrapped, sample, sample);
						assert.equal(originalCommand(wrapped), sample, `${locale}/${slots}: ${sample}`);
						assert.equal(originalCommandView(wrapped), sample, `frontend ${locale}/${slots}: ${sample}`);
						// Mai avvolto due volte.
						assert.equal(wrapLocked(wrapped, { slots, waitSeconds: 600, lockDir, locale }), wrapped);
					}
				}
			}
		} finally {
			rmSync(lockDir, { recursive: true, force: true });
		}
	});

	it("lascia invariati i comandi gia' originali o non sicuri", () => {
		const lockDir = tempLockDir();
		try {
			for (const plain of ["git status", "npm run dev", "echo }"]) {
				assert.equal(originalCommand(plain), plain);
				assert.equal(originalCommandView(plain), plain);
			}
			for (const unsafe of ["npm test 'apice", "cargo test <<EOF\nnpm test", "npm test \\"]) {
				assert.equal(wrapLocked(unsafe, { slots: 1, waitSeconds: 90, lockDir }), unsafe);
			}
			const wrapped = wrapLocked("npm test", { slots: 1, waitSeconds: 90, lockDir });
			assert.equal(originalCommand(wrapped.slice(0, -1)), wrapped.slice(0, -1));
		} finally {
			rmSync(lockDir, { recursive: true, force: true });
		}
	});

	it("sceglie le cartelle di lock per piattaforma, con slash in avanti", () => {
		assert.equal(lockDirectory({ HOME: "/home/anna" }, "linux", "/home/anna"), "/home/anna/.omp-studio/locks");
		assert.equal(
			lockDirectory({ LOCALAPPDATA: "C:\\Users\\Anna\\AppData\\Local" }, "win32", ""),
			"C:/Users/Anna/AppData/Local/omp-studio/locks"
		);
		assert.equal(lockDirectory({}, "linux", ""), null);
	});
});

describe("studio-pace: attesa, timeout e modalita'", () => {
	it("limiti per classe e tetto del timeout", () => {
		assert.deepEqual(HEAVY_WAIT_SECONDS, { check: 90, build: 600 });
		assert.equal(adjustedTimeout(undefined, 90), 390);
		assert.equal(adjustedTimeout(undefined, 600), 900);
		assert.equal(adjustedTimeout(0, 600), 0);
		assert.equal(adjustedTimeout(120, 600), 720);
		assert.equal(adjustedTimeout(3500, 600), 3600);
		assert.equal(adjustedTimeout(3600, 90), 3600);
	});

	it("modalita' e posti secondo la memoria", () => {
		assert.equal(parseHeavyMode(undefined), "auto");
		assert.equal(parseHeavyMode("boh"), "auto");
		assert.equal(parseHeavyMode("two"), "two");
		assert.equal(parseHeavyMode(" OFF "), "off");
		assert.equal(slotsFor("off", 64 * 1024 ** 3), 0);
		assert.equal(slotsFor("one", 64 * 1024 ** 3), 1);
		assert.equal(slotsFor("two", 4 * 1024 ** 3), 2);
		assert.equal(slotsFor("auto", 16 * 1024 ** 3), 1);
		assert.equal(slotsFor("auto", 32 * 1024 ** 3), 2);
	});

	it("prepara la chiamata: env, timeout, esclusioni e fail-open", () => {
		const lockDir = tempLockDir();
		try {
			const env = { OMP_STUDIO_HEAVY: "one", OMP_STUDIO_LOCALE: "it" };
			const deps = { lockDir, platform: "linux", home: "/tmp", memoryBytes: 16 * 1024 ** 3 };
			const revised = prepareBashCall({ command: "npm test", timeout: 300 }, env, deps);
			assert.ok(revised);
			assert.ok(String(revised?.command).includes("flock -w 600"));
			assert.equal(revised?.timeout, 900);
			assert.equal(originalCommand(String(revised?.command)), "npm test");

			const noTimeout = prepareBashCall({ command: "svelte-check" }, env, deps);
			assert.equal(noTimeout?.timeout, 390);
			assert.ok(String(noTimeout?.command).includes("flock -w 90"));

			assert.equal(prepareBashCall({ command: "npm test", timeout: 0 }, env, deps)?.timeout, 0);
			assert.equal(prepareBashCall({ command: "git status" }, env, deps), undefined);
			assert.equal(prepareBashCall({ command: "npm test", name: "dev-server" }, env, deps), undefined);
			assert.equal(prepareBashCall({ command: "npm test", pty: true }, env, deps), undefined);
			assert.equal(prepareBashCall({ command: "npm test" }, { OMP_STUDIO_HEAVY: "off" }, deps), undefined);
			assert.equal(prepareBashCall({ command: "npm test" }, env, { ...deps, lockDir: null }), undefined);
			const two = prepareBashCall(
				{ command: "npm test" },
				{ OMP_STUDIO_HEAVY: "two", OMP_STUDIO_LOCALE: "en" },
				{ ...deps, memoryBytes: 64 * 1024 ** 3 }
			);
			assert.ok(String(two?.command).includes("heavy-2.lock"));
			assert.equal(prepareBashCall({ command: two?.command }, env, deps), undefined);
		} finally {
			rmSync(lockDir, { recursive: true, force: true });
		}
	});
});

describe("studio-pace: esecuzione reale", () => {
	it("la decisione riguarda solo la chiamata corrente e conserva la shell", { skip: !HAS_BASH }, async () => {
		const env = { OMP_STUDIO_PACE: "lease", OMP_STUDIO_LOCALE: "it", OMP_STUDIO_HEAVY: "off" };
		const command = "npm test && export PACE_RESULT='è partito'";
		const input = prepareBashCall({ command }, env, { toolCallId: "call-1" });
		const script = String(input?.command);
		assert.equal(originalCommand(script), command);
		assert.equal(originalCommandView(script), command);
		assert.equal(input?.timeout, 900);
		assert.equal(prepareBashCall({ command: "git status" }, env), undefined);
		assert.equal(prepareBashCall({ command: script }, env), undefined);
		const run = (decision: string) => runBash(`OMP_STUDIO_PACE=lease
lease() { printf '\\n%s\\n' '${decision}'; }
npm() { echo run; }
${script}
printf '%s:%s' "$?" "$PACE_RESULT"`);
		const cancelled = await run("cancelled");
		assert.equal(cancelled.stdout, "130:");
		assert.match(cancelled.stderr, /annullato/);
		for (const reason of ["normal", "forced", "timeout"]) {
			const result = await run(reason);
			assert.equal(result.stdout, "run\n0:è partito");
			assert.equal(result.stderr.includes("attesa scaduta"), reason === "timeout");
		}
	});

	it("senza flock nel PATH il comando parte comunque (fail-open)", { skip: !HAS_BASH ? "bash non disponibile" : false }, async () => {
		const lockDir = tempLockDir();
		const workDir = tempLockDir();
		const subDir = join(workDir, "sub");
		mkdirSync(subDir, { recursive: true });
		try {
			const wrappedState = wrapLocked(`cd '${subDir}' && pwd; export PACE_TEST=ok`, {
				slots: 1,
				waitSeconds: 5,
				lockDir,
				locale: "en"
			});
			const state = await runBash(`PATH=/nonexistent\n${wrappedState}\npwd\necho "$PACE_TEST"`);
			assert.equal(state.code, 0);
			assert.deepEqual(state.stdout.trim().split("\n"), [subDir, subDir, "ok"]);

			const exitResult = await runBash(
				`PATH=/nonexistent\n${wrapLocked("exit 7", { slots: 1, waitSeconds: 5, lockDir })}`
			);
			assert.equal(exitResult.code, 7);
			assert.equal(exitResult.stderr.trim(), "");
		} finally {
			rmSync(lockDir, { recursive: true, force: true });
			rmSync(workDir, { recursive: true, force: true });
		}
	});

	it("il secondo comando pesante aspetta il primo", { skip: SKIP_REAL }, async () => {
		const lockDir = tempLockDir();
		try {
			const holder = startBash(
				wrapLocked("echo held; sleep 0.7", { slots: 1, waitSeconds: 5, lockDir, locale: "en" })
			);
			await holder.waitForOutput("held");
			const second = await runBash(
				wrapLocked("echo second", { slots: 1, waitSeconds: 5, lockDir, locale: "en" })
			);
			const holderResult = await holder.done;
			assert.equal(holderResult.code, 0);
			assert.equal(second.code, 0);
			assert.match(second.stdout, /second/);
			// Il primo tiene il lock per ~0.7 s: il secondo non puo' finire prima.
			assert.ok(second.elapsedMs >= 300, `il secondo non ha aspettato (${second.elapsedMs} ms)`);
			assert.match(second.stderr, /waiting for another running command/);
		} finally {
			rmSync(lockDir, { recursive: true, force: true });
		}
	});

	it("uccidere chi tiene il blocco libera subito gli altri", { skip: SKIP_REAL }, async () => {
		const lockDir = tempLockDir();
		try {
			const holder = startBash(
				wrapLocked("echo held; sleep 5", { slots: 1, waitSeconds: 5, lockDir, locale: "en" })
			);
			await holder.waitForOutput("held");
			holder.child.kill("SIGKILL");
			await holder.done;
			const after = await runBash(
				wrapLocked("echo after-kill", { slots: 1, waitSeconds: 5, lockDir, locale: "en" })
			);
			assert.equal(after.code, 0);
			assert.match(after.stdout, /after-kill/);
			assert.doesNotMatch(after.stderr, /waiting for another running command/);
		} finally {
			rmSync(lockDir, { recursive: true, force: true });
		}
	});

	it("conserva codice d'uscita, cartella ed export; scaduta l'attesa parte comunque", { skip: SKIP_REAL }, async () => {
		const lockDir = tempLockDir();
		const workDir = tempLockDir();
		const subDir = join(workDir, "sub");
		mkdirSync(subDir, { recursive: true });
		try {
			const exitResult = await runBash(wrapLocked("exit 7", { slots: 1, waitSeconds: 5, lockDir }));
			assert.equal(exitResult.code, 7);

			const stateScript = `${wrapLocked(`cd '${subDir}' && pwd; export PACE_TEST=ok`, {
				slots: 1,
				waitSeconds: 5,
				lockDir
			})}\npwd\necho "$PACE_TEST"`;
			const state = await runBash(stateScript);
			assert.equal(state.code, 0);
			assert.deepEqual(state.stdout.trim().split("\n"), [subDir, subDir, "ok"]);

			const holder = startBash(
				wrapLocked("echo held; sleep 1.8", { slots: 1, waitSeconds: 5, lockDir, locale: "en" })
			);
			await holder.waitForOutput("held");
			const late = await runBash(
				wrapLocked("echo late", { slots: 1, waitSeconds: 1, lockDir, locale: "en" })
			);
			await holder.done;
			assert.equal(late.code, 0);
			assert.match(late.stdout, /late/);
			assert.match(late.stderr, /wait timed out, running anyway/);
		} finally {
			rmSync(lockDir, { recursive: true, force: true });
			rmSync(workDir, { recursive: true, force: true });
		}
	});

	it("due posti: il secondo comando parte senza aspettare il primo", { skip: SKIP_REAL }, async () => {
		const lockDir = tempLockDir();
		try {
			const holder = startBash(
				wrapLocked("echo held; sleep 1.2", { slots: 2, waitSeconds: 5, lockDir, locale: "en" })
			);
			await holder.waitForOutput("held");
			const parallel = await runBash(
				wrapLocked("echo parallel", { slots: 2, waitSeconds: 5, lockDir, locale: "en" })
			);
			await holder.done;
			assert.equal(parallel.code, 0);
			assert.match(parallel.stdout, /parallel/);
			assert.doesNotMatch(parallel.stderr, /waiting for another running command/);
		} finally {
			rmSync(lockDir, { recursive: true, force: true });
		}
	});
});

describe("studio-pace: promemoria di raggruppamento (PERF-025)", () => {
	it("conta tre passi singoli di sola lettura e ricorda una volta per turno", () => {
		const counter = createPaceCounter();
		const read = [{ toolName: "read", args: { path: "a" } }];
		counter.noteStep(read);
		counter.noteStep(read);
		assert.equal(counter.takeReminder(), false);
		counter.noteStep(read);
		assert.equal(counter.takeReminder(), true);
		assert.equal(counter.takeReminder(), false);
		counter.noteStep(read);
		counter.noteStep(read);
		assert.equal(counter.takeReminder(), false, "una volta per turno utente");
		counter.resetTurn();
		counter.noteStep(read);
		counter.noteStep(read);
		counter.noteStep(read);
		assert.equal(counter.takeReminder(), true, "il turno nuovo ricomincia");
	});

	it("azzera la serie con passi multipli, non di lettura o comandi che scrivono", () => {
		const counter = createPaceCounter();
		const read = [{ toolName: "grep", args: {} }];
		counter.noteStep(read);
		counter.noteStep(read);
		counter.noteStep([{ toolName: "read", args: {} }, { toolName: "glob", args: {} }]);
		assert.equal(counter.snapshot().streak, 0);
		counter.noteStep(read);
		counter.noteStep(read);
		counter.noteStep([{ toolName: "edit", args: {} }]);
		counter.noteStep(read);
		counter.noteStep(read);
		assert.equal(counter.takeReminder(), false);
		counter.noteStep([{ toolName: "bash", args: { command: "npm test" } }]);
		assert.equal(counter.snapshot().streak, 0);
		counter.noteStep(read);
		counter.noteStep(read);
		counter.noteStep([{ toolName: "bash", args: { command: "cat a.txt" } }]);
		assert.equal(counter.takeReminder(), true);
	});

	it("gli hook consegnano il promemoria al terzo passo di lettura, una volta per turno", () => {
		const handlers = new Map<string, (event: unknown) => unknown>();
		studioPaceExtension({
			on(event: string, handler: (event: unknown) => unknown) {
				handlers.set(event, handler);
			}
		} as never);
		const previousMode = process.env.OMP_STUDIO_HEAVY;
		process.env.OMP_STUDIO_HEAVY = "off";
		try {
			// Forma documentata di un blocco `toolCall` in un messaggio assistente:
			// `{ type: "toolCall", id, name, arguments }` (pi-ai / omp://session.md).
			const assistantRead = () =>
				handlers.get("assistant_message")?.({
					message: {
						content: [{ type: "toolCall", id: "call_1", name: "read", arguments: { path: "a" } }]
					}
				});
			const toolCall = (toolName: string) =>
				handlers.get("tool_call")?.({ toolName, input: { command: "npm test" } }) as
					| { additionalContext?: string }
					| undefined;
			handlers.get("before_agent_start")?.({ reason: "prompt" });
			for (let step = 0; step < 2; step += 1) {
				assistantRead();
				assert.equal(toolCall("read")?.additionalContext, undefined);
			}
			assistantRead();
			assert.match(String(toolCall("read")?.additionalContext), /Batch the next independent read/);
			assistantRead();
			assert.equal(toolCall("read")?.additionalContext, undefined);
			handlers.get("before_agent_start")?.({ reason: "prompt" });
			for (let step = 0; step < 3; step += 1) {
				assistantRead();
				const result = toolCall("read");
				assert.equal(result?.additionalContext === undefined, step < 2);
			}
			// Un bash di sola lettura con `name`/`arguments` conta come lettura.
			handlers.get("before_agent_start")?.({ reason: "prompt" });
			for (let step = 0; step < 3; step += 1) {
				handlers.get("assistant_message")?.({
					message: {
						content: [
							{ type: "toolCall", id: "call_b", name: "bash", arguments: { command: "cat a.txt" } }
						]
					}
				});
				const result = toolCall("bash");
				assert.equal(result?.additionalContext === undefined, step < 2);
			}
		} finally {
			if (previousMode === undefined) delete process.env.OMP_STUDIO_HEAVY;
			else process.env.OMP_STUDIO_HEAVY = previousMode;
		}
	});

	it("riconosce un bash che legge soltanto", () => {
		assert.equal(isReadOnlyBash("git status"), true);
		assert.equal(isReadOnlyBash("git status && git diff --stat"), true);
		assert.equal(isReadOnlyBash("cat file.txt | head -20"), true);
		assert.equal(isReadOnlyBash("cd app && ls"), true);
		assert.equal(isReadOnlyBash("grep -n foo src/main.ts"), true);
		assert.equal(isReadOnlyBash("cat file.txt > copy.txt"), false);
		assert.equal(isReadOnlyBash('git commit -m "x"'), false);
		assert.equal(isReadOnlyBash("npm test"), false);
		assert.equal(isReadOnlyBash("find . -delete"), false);
		assert.equal(isReadOnlyBash("echo hi && rm file"), false);
		assert.equal(isReadOnlyBash("git status &"), false);
	});
});
