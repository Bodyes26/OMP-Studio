import { Terminal, type ILinkProvider, type ILink } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { LigaturesAddon } from '@xterm/addon-ligatures';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { SearchAddon } from '@xterm/addon-search';
import { ClipboardAddon } from '@xterm/addon-clipboard';
import { invoke as backendInvoke, Channel, LOCAL_MACHINE, type MachineId, type BackendCommand, type InvokeArgs } from '#lib/backend/ipc.ts';
import { projectStore } from '#lib/stores/projects.svelte.ts';
import { IS_MAC } from '#lib/utils/platform.ts';
import { isAllowedExternalUrl } from '#lib/utils/externalUrl.ts';
import { openExternalUrl } from '#lib/utils/openExternal.ts';
import { requestPreview } from '#lib/backend/remotePreview.svelte.ts';
import { canvasColors, onThemeChange } from '#lib/theme.ts';
import { settingsStore } from '#lib/stores/settings.svelte.ts';
import { terminalFontFamily } from './terminalFont.ts';
import {
	isShortcutsHelpKey,
	isGlobalShellShortcut,
	projectCycleDirection,
	projectJumpDigit,
	isJumpModifierKey
} from '#lib/shortcuts/shortcutMatch.ts';
import {
	describeConfigurationMismatch,
	type TerminalTaskConfiguration
} from './taskConfiguration';
import { m as msg } from '#lib/paraglide/messages.js';
import {
	TERMINAL_START_TIMEOUT_MS,
	holdExpired,
	holdOnProgress,
	holdOnTaskWritten,
	holdOnTitleState,
	holdReset,
	parseProgressOsc,
	parseTitleState,
	type TerminalHold
} from './terminalActivity';


export type TerminalAgentState = 'idle' | 'working' | 'attention' | 'unknown';

export interface TerminalSessionInfo {
	sessionId: string;
	sessionPath: string;
	cwd: string;
	fresh: boolean;
	modelSelector?: string;
	thinkingLevel?: string;
}

export type { TerminalTaskConfiguration };

export class TerminalSession {
	private term: Terminal;
	private fitAddon: FitAddon;
	private container: HTMLElement;
	private cwd: string;
	private ptyId: number | null = null;
	private resizeObserver: ResizeObserver;
	private resizeTimeout: number | null = null;
	private disposed = false;
	/** Chiusura in corso: `close()` e' asincrona e puo' essere chiamata due volte. */
	private closing = false;
	/** Cresce a ogni rilascio o riavvio: un pty_open partito prima e' superato. */
	private ptyEpoch = 0;
	private unsubscribeTheme: () => void;
	private currentState: TerminalAgentState = 'unknown';
	/** Attese che il titolo non mostra: vedi `terminalActivity.ts`. */
	private hold: TerminalHold = holdReset();
	private holdTimer: number | null = null;
	private pendingInputLength = 0;
	private currentSession: TerminalSessionInfo | null = null;
	/** Sessione da riprendere al primo avvio, consumata una volta sola: un
	 *  riavvio successivo deve ripartire da quella corrente, non da questa. */
	private pendingResume: string | null;
	/** Argomenti espliciti per `omp`, quando la scheda non e' una sessione di
	 *  progetto: il modal di primo avvio lancia `omp setup`. Sostituiscono del
	 *  tutto la derivazione da `cwd`/`--resume`. */
	private launchArgs: string[] | null;
	private laneId: string | null = null;
	private projectId: string | null = null;
	private readonly machineId: MachineId;
	private readonly hostProjectId: string | null;
	private continueLast = false;
	/** Falso per le corsie non visibili: niente render, fit ne' resize del PTY (PERF-020). */
	private visible: boolean;
	/** Primo fit con dimensioni reali e PTY aperti: solo dopo si parcheggia l'host. */
	private ready = false;
	/** Vero quando l'host interno e' a display:none perche' nascosto e gia' pronto. */
	private parked = false;
	/** I webfont sono diventati pronti mentre il terminale era nascosto. */
	private pendingFontFit = false;
	/** Timer del fit alla comparsa: alla prima misura il layout puo' non essere pronto. */
	private visibleFitTimer: number | null = null;
	/** Ultima dimensione chiesta da questo terminale: evita richieste uguali a ogni fit. */
	private requestedSize: { cols: number; rows: number } | null = null;
	/** Dimensione effettiva comunicata dal backend (minimo fra i consumatori). */
	private effectiveSize: { cols: number; rows: number } | null = null;
	/** Contesto WebAudio per il campanello, creato al primo bell e riusato:
	 *  aprirne uno per ogni bell sarebbe inutile e piu' lento. */
	private audioCtx: AudioContext | null = null;
	/** Buffer per micro-batching dell'output PTY: aggrega i chunk ravvicinati
	 *  per ridurre le scritture su xterm e i cicli di rendering durante
	 *  flussi di streaming veloci. */
	private outputBuffer: (Uint8Array | string)[] = [];
	private outputRafId: number | null = null;
	private outputTimeoutId: number | null = null;
	private bufferedOutputBytes = 0;
	private static readonly MAX_BATCH_BYTES = 65536;

	/** Messaggio di attesa mostrato mentre ConPTY, la shell e la TUI di `omp`
	 *  partono: senza di esso la viewport resta un rettangolo nero per tutto
	 *  l'avvio (~0.75s misurati, di piu' riprendendo una sessione da disco).
	 *  Vive dentro il buffer di xterm come qualsiasi altro output, non come
	 *  overlay: la viewport non si decora ne' si sovrappone (docs/DESIGN.md,
	 *  The Still-Room Rule), e gli errori di runtime seguono gia' la stessa strada. */
	private bootHintTimer: number | null = null;
	private bootTimeoutTimer: number | null = null;
	private bootHintShown = false;
	/** Sotto questa soglia l'attesa non merita un messaggio: scriverlo
	 *  produrrebbe solo un lampo di testo subito sovrascritto dalla TUI. */
	private static readonly BOOT_HINT_DELAY_MS = 150;
	/** Oltre questo tempo senza un solo byte l'avvio e' da considerare fallito:
	 *  meglio dirlo che lasciare a schermo un'attesa perenne. */
	private static readonly BOOT_TIMEOUT_MS = 10000;

	public onStateChange: (state: TerminalAgentState) => void = () => {};
	public onOpenFile: (relPath: string, line: number | null) => void = () => {};
	public onInputPendingChange: (pending: boolean) => void = () => {};
	public onSessionChange: (session: TerminalSessionInfo | null) => void = () => {};
	/** Cambia un'attesa che il titolo non mostra (task appena scritto, barra OSC 9;4). */
	public onHoldChange: (hold: { awaitingStart: boolean; progressActive: boolean }) => void = () => {};
	get currentSessionInfo(): TerminalSessionInfo | null {
		return this.currentSession;
	}

	get hasProcess(): boolean {
		return !this.disposed && this.ptyId !== null;
	}

	constructor(
		container: HTMLElement,
		cwd: string,
		onStateChange: (state: TerminalAgentState) => void,
		onOpenFile: (relPath: string, line: number | null) => void,
		onInputPendingChange: (pending: boolean) => void,
		onSessionChange: (session: TerminalSessionInfo | null) => void,
		resumeSessionId: string | null = null,
		launchArgs: string[] | null = null,
		laneId: string | null = null,
		projectId: string | null = null,
		continueLast: boolean = false,
		visible: boolean = true
	) {
		this.container = container;
		this.visible = visible;
		this.pendingResume = resumeSessionId;
		this.launchArgs = launchArgs;
		this.laneId = laneId;
		this.projectId = projectId;
		const project = projectStore.projects.find((project) => project.id === projectId);
		this.machineId = project?.machineId ?? LOCAL_MACHINE;
		this.hostProjectId = project?.hostProjectId ?? projectId;
		this.continueLast = continueLast;
		this.cwd = cwd;
		this.onStateChange = onStateChange;
		this.onOpenFile = onOpenFile;
		this.onInputPendingChange = onInputPendingChange;
		this.onSessionChange = onSessionChange;
		const preview = (text: string) => this.hostProjectId !== null && this.projectId !== null &&
			requestPreview({ machine: this.machineId, project: this.hostProjectId, owner: this.projectId }, text);

		this.term = new Terminal({
			allowProposedApi: true,
			fontFamily: terminalFontFamily(),
			fontSize: settingsStore.terminal.fontSize,
			lineHeight: 1.2,
			cursorBlink: settingsStore.terminal.cursorBlink,
			// Su macOS Option compone caratteri (Option+P = pi greco): cosi'
			// le scorciatoie Alt di omp (es. selettore modelli) non arrivano.
			// Option diventa Meta (prefisso ESC), come in iTerm2/VS Code.
			macOptionIsMeta: true,
			scrollback: settingsStore.terminal.scrollback,
			/* Solo background e foreground: i 16 colori ANSI appartengono al
			   tema di omp, il guscio non li tocca (docs/DESIGN.md, The Sacred Terminal Rule). */
			theme: {
				background: canvasColors().bgSunken,
				foreground: canvasColors().ink,
			},
			linkHandler: {
				allowNonHttpProtocols: true,
				activate: (_event, text) => {
					if (preview(text)) return;
					if (isAllowedExternalUrl(text)) {
						void openExternalUrl(text);
						return;
					}
					void this.activateFileCandidate(text);
				}
			}
		});

		this.fitAddon = new FitAddon();
		this.term.loadAddon(this.fitAddon);
		this.term.loadAddon(new Unicode11Addon());
		this.term.unicode.activeVersion = '11';
		this.term.loadAddon(new WebLinksAddon((_event, uri) => {
			if (!preview(uri)) void openExternalUrl(uri);
		}));
		this.term.registerLinkProvider(new FileLinkProvider(this.term, (text) => {
			if (!preview(text)) void this.activateFileCandidate(text);
		}, this.machineId !== LOCAL_MACHINE));
		this.term.loadAddon(new SearchAddon());
		this.term.loadAddon(new ClipboardAddon());

		this.term.open(container);
		this.term.attachCustomKeyEventHandler((event: KeyboardEvent) => {
			if (event.type === 'keydown') {
				// Alt+H, Alt+K, F1: guida scorciatoie globale (gestita da +page.svelte come unico owner)
				if (isShortcutsHelpKey(event)) {
					return false;
				}
				// Ctrl+Alt+... (scorciatoie globali del guscio Studio gestite da +page.svelte)
				if (isGlobalShellShortcut(event)) {
					return false;
				}
				// Ctrl+Tab / Ctrl+Shift+Tab (progetto successivo/precedente) e
				// Ctrl+1…9 (salto al progetto): gestite da +page.svelte. Anche Ctrl
				// da solo sale alla finestra: tenuto, mostra i numeri sulle tessere.
				if (
					projectCycleDirection(event) !== null ||
					projectJumpDigit(event, IS_MAC) !== null ||
					isJumpModifierKey(event, IS_MAC)
				) {
					return false;
				}
			}
			return true;
		});


		try {
			this.term.loadAddon(new LigaturesAddon());
		} catch (e) {
			console.warn('LigaturesAddon non caricato:', e);
		}

		// Il tema del guscio e quello della TUI cambiano insieme: qui tocca
		// solo la cornice, i 16 colori ANSI restano di omp.
		this.unsubscribeTheme = onThemeChange(() => {
			if (this.disposed) return;
			const c = canvasColors();
			this.term.options.theme = { background: c.bgSunken, foreground: c.ink };
		});

		// I webfont vengono caricati in modo asincrono: xterm misura la cella
		// prima che siano pronti, quindi va rimisurata quando lo sono. Da
		// nascosto non si rifa' misura: il fit avverra' alla prima comparsa (PERF-020).
		document.fonts.ready.then(() => {
			if (this.disposed) return;
			if (!this.visible) {
				this.pendingFontFit = true;
				return;
			}
			this.term.options.fontFamily = terminalFontFamily();
			this.fit();
		});

		this.term.onData((data) => {
			this.trackUserInput(data);
			void this.writePty(data).catch((error) => {
				console.error('Scrittura input nel PTY:', error);
			});
		});


		this.term.onTitleChange((title) => {
			const state = parseTitleState(title);
			this.currentState = state;
			this.setHold(holdOnTitleState(this.hold, state));
			if (state === 'working') this.setInputPending(0);
			this.onStateChange(state);
			if (state !== 'unknown') this.endBootHint();
			if (state === 'idle') void this.refreshSessionInfo();
		});

		this.term.onBell(() => this.playBell());

		// OSC 9;4: barra di avanzamento che omp scrive solo con
		// `terminal.showProgress` acceso. Quando c'e' copre anche la
		// compattazione a riposo, che il titolo non mostra. `false`: nessun
		// altro uso dell'OSC 9 viene intercettato.
		this.term.parser.registerOscHandler(9, (data) => {
			const active = parseProgressOsc(data);
			if (active !== null) this.setHold(holdOnProgress(this.hold, active));
			return false;
		});

		this.resizeObserver = new ResizeObserver(() => {
			// Un terminale nascosto non ridimensiona il PTY (PERF-020).
			if (!this.visible || this.parked) return;
			// Primo giro subito: trascinando il divisore la viewport non deve
			// restare con la larghezza vecchia fine a quando si ferma. I
			// ridimensionamenti successivi sono coalescenti a 50 ms, cosi' il PTY
			// non riceve una raffica di resize e la TUI non ridisegna ogni pixel.
			if (this.resizeTimeout === null) this.fit();
			clearTimeout(this.resizeTimeout ?? undefined);
			this.resizeTimeout = window.setTimeout(() => {
				this.resizeTimeout = null;
				if (this.visible) this.fit();
			}, 50);
		});

		this.resizeObserver.observe(container);
		void this.startPty(cwd);
	}

	private async activateFileCandidate(candidate: string) {
		if (!this.cwd) return;
		try {
			const res: { rel_path: string; line: number | null } | null = await this.invoke('resolve_project_file', {
				projectPath: this.cwd,
				candidate
			});
			if (res && res.rel_path) {
				this.onOpenFile(res.rel_path, res.line ?? null);
			}
		} catch (err) {
			console.error('Failed to resolve project file candidate:', candidate, err);
		}
	}

	private setInputPending(length: number) {
		const wasPending = this.pendingInputLength > 0;
		this.pendingInputLength = Math.max(0, length);
		const isPending = this.pendingInputLength > 0;
		if (wasPending !== isPending) this.onInputPendingChange(isPending);
	}

	private trackUserInput(data: string) {
		const pasteStart = '\x1b[200~';
		const pasteEnd = '\x1b[201~';
		if (data.includes(pasteStart)) {
			const content = data.replaceAll(pasteStart, '').replaceAll(pasteEnd, '');
			this.setInputPending(this.pendingInputLength + Array.from(content).length);
			return;
		}
		if (data === '\r' || data === '\n' || data === '\x03' || data === '\x15') {
			this.setInputPending(0);
			return;
		}
		if (data.startsWith('\x1b')) return;

		let length = this.pendingInputLength;
		for (const character of data) {
			if (character === '\x7f' || character === '\b') length = Math.max(0, length - 1);
			else if (character >= ' ') length += 1;
		}
		this.setInputPending(length);
	}

	private async writePty(data: string) {
		if (this.ptyId === null) throw new Error(msg.ui_ts_terminal_terminale_omp_non_pronto_c22b());
		const encoded = new TextEncoder().encode(data);
		await this.invoke('pty_write', { ptyId: this.ptyId, data: Array.from(encoded) });
	}

	private async readSessionInfo() {
		if (this.ptyId === null || !this.cwd) return null;
		return this.invoke<TerminalSessionInfo | null>('pty_session_info', { ptyId: this.ptyId });
	}

	private updateSessionInfo(info: TerminalSessionInfo | null) {
		if (
			info?.sessionId === this.currentSession?.sessionId &&
			info?.fresh === this.currentSession?.fresh &&
			info?.modelSelector === this.currentSession?.modelSelector &&
			info?.thinkingLevel === this.currentSession?.thinkingLevel
		) return;
		this.currentSession = info;
		this.onSessionChange(info);
	}

	private async refreshSessionInfo() {
		try {
			this.updateSessionInfo(await this.readSessionInfo());
		} catch (error) {
			console.warn(msg.ui_ts_terminal_lettura_sessione_terminale_6367(), error);
		}
	}

	private async waitForSession(predicate: (info: TerminalSessionInfo) => boolean, failureMessage: string) {
		const deadline = Date.now() + 10_000;
		while (!this.disposed && Date.now() < deadline) {
			const info = await this.readSessionInfo();
			if (info && predicate(info)) {
				this.updateSessionInfo(info);
				return info;
			}
			const { promise, resolve } = Promise.withResolvers<void>();
			window.setTimeout(resolve, 100);
			await promise;
		}
		throw new Error(failureMessage);
	}

	/**
	 * Pronto per ricevere un task adesso: titolo `idle`, nessun task appena
	 * scritto in attesa del run, nessuna barra di avanzamento, nessun testo a
	 * meta' nel prompt. E' la ri-verifica dell'auto-avvio prima di scrivere.
	 */
	public isAutomationQuiet(): boolean {
		return (
			!this.disposed &&
			this.ptyId !== null &&
			this.currentState === 'idle' &&
			!this.hold.awaitingStart &&
			!this.hold.progressActive &&
			this.pendingInputLength === 0
		);
	}

	private setHold(next: TerminalHold) {
		const prev = this.hold;
		this.hold = next;
		if (next.awaitingStart && this.holdTimer === null) {
			this.holdTimer = window.setTimeout(() => {
				this.holdTimer = null;
				if (holdExpired(this.hold, Date.now())) this.setHold({ ...this.hold, awaitingStart: false, awaitingSince: null });
				else if (this.hold.awaitingStart) this.setHold(this.hold);
			}, TERMINAL_START_TIMEOUT_MS);
		} else if (!next.awaitingStart && this.holdTimer !== null) {
			window.clearTimeout(this.holdTimer);
			this.holdTimer = null;
		}
		if (prev.awaitingStart !== next.awaitingStart || prev.progressActive !== next.progressActive) {
			this.onHoldChange({ awaitingStart: next.awaitingStart, progressActive: next.progressActive });
		}
	}

	private assertAutomationReady() {
		if (this.disposed || this.ptyId === null) throw new Error(msg.ui_ts_terminal_terminale_omp_non_pronto_c22b());
		if (this.currentState !== 'idle' || this.hold.awaitingStart) throw new Error(msg.ui_ts_terminal_omp_deve_essere_in_attesa_prima_di_6479());
		if (this.pendingInputLength > 0) throw new Error(msg.ui_ts_terminal_completa_o_cancella_il_testo_presente_nel_6a90());
	}

	/** Invia un comando slash nella scheda corrente, senza ricreare il PTY.
	 *  Il primo avvio guidato lo usa per riaprire `/setup`. Non passa dai
	 *  gate di `assertAutomationReady`: la sessione di setup non pubblica uno
	 *  stato agente e non e' una coda di task. */
	public async sendCommand(command: string) {
		if (!/^\/[a-z][a-z0-9:_-]*$/i.test(command)) throw new Error(msg.l10n_state_terminal_invalid_command());
		await this.writePty(`${command}\r`);
		this.setInputPending(0);
	}

	/**
	 * Comando slash che fa partire un run (`/retry` della voce di ripresa,
	 * Gate R35): come per `startTask`, fino al primo titolo
	 * `working` il vecchio `idle` non vale, cosi' l'auto-avvio non spedisce
	 * un altro task sopra la ripresa.
	 */
	public async sendRunCommand(command: string) {
		this.assertAutomationReady();
		this.setHold(holdOnTaskWritten(this.hold, Date.now()));
		try {
			await this.sendCommand(command);
		} catch (error) {
			this.setHold({ ...this.hold, awaitingStart: false, awaitingSince: null });
			throw error;
		}
	}

	public async startTask(prompt: string, configuration?: TerminalTaskConfiguration) {
		if (!prompt.trim()) throw new Error(msg.l10n_state_terminal_task_without_prompt());
		if (prompt.includes('\x1b[201~')) throw new Error(msg.l10n_state_terminal_prompt_control_sequence());
		this.assertAutomationReady();
		const previous = await this.readSessionInfo();
		if (!previous) throw new Error(msg.ui_ts_terminal_omp_non_ha_ancora_pubblicato_la_sessione_494e());

		// Il controllo guarda la sessione corrente, non quella che nascera' da
		// `/new`: il modello appartiene al processo omp e resta lo stesso, mentre
		// la sessione nuova non ha ancora un file JSONL da cui leggerlo.
		if (configuration?.modelSelector) {
			const mismatch = describeConfigurationMismatch(previous, configuration);
			if (mismatch) throw new Error(mismatch);
		}

		await this.writePty('/new\r');
		const next = await this.waitForSession(
			(info) => info.sessionId !== previous.sessionId,
			msg.ui_ts_terminal_omp_non_ha_confermato_la_nuova_sessione_6f27()
		);
		if (configuration?.prewalk) {
			await this.sendCommand('/prewalk');
		}
		// Da qui al primo titolo `working` il vecchio `idle` non vale piu':
		// il run sta partendo (preflight, compattazione prima del prompt).
		this.setHold(holdOnTaskWritten(this.hold, Date.now()));
		try {
			await this.writePty(`\x1b[200~${prompt}\x1b[201~\r`);
		} catch (error) {
			this.setHold({ ...this.hold, awaitingStart: false, awaitingSince: null });
			throw error;
		}
		this.setInputPending(0);
		return next;
	}

	public async resumeSession(sessionId: string) {
		if (!/^[A-Za-z0-9._-]+$/.test(sessionId)) throw new Error(msg.ui_ts_terminal_identificativo_sessione_non_valido_5525());
		this.assertAutomationReady();
		const current = await this.readSessionInfo();
		if (current?.sessionId === sessionId) {
			this.updateSessionInfo(current);
			return current;
		}
		await this.writePty(`/resume ${sessionId}\r`);
		this.setInputPending(0);
		return this.waitForSession(
			(info) => info.sessionId === sessionId,
			msg.ui_ts_terminal_omp_non_ha_confermato_la_ripresa_della_ec86()
		);
	}

	private queueTerminalOutput(data: Uint8Array | string) {
		if (this.disposed) return;
		this.outputBuffer.push(data);
		this.bufferedOutputBytes += typeof data === 'string' ? data.length : data.byteLength;

		if (this.bufferedOutputBytes >= TerminalSession.MAX_BATCH_BYTES) {
			this.flushTerminalOutput();
			return;
		}

		if (this.outputRafId === null) {
			if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
				this.outputRafId = window.requestAnimationFrame(() => {
					this.outputRafId = null;
					if (this.outputTimeoutId !== null) {
						window.clearTimeout(this.outputTimeoutId);
						this.outputTimeoutId = null;
					}
					this.flushTerminalOutput();
				});
				if (this.outputTimeoutId === null) {
					this.outputTimeoutId = window.setTimeout(() => {
						this.outputTimeoutId = null;
						if (this.outputRafId !== null) {
							window.cancelAnimationFrame(this.outputRafId);
							this.outputRafId = null;
						}
						this.flushTerminalOutput();
					}, 16);
				}
			} else {
				this.flushTerminalOutput();
			}
		}
	}

	private flushTerminalOutput() {
		if (this.outputRafId !== null && typeof window !== 'undefined') {
			window.cancelAnimationFrame(this.outputRafId);
			this.outputRafId = null;
		}
		if (this.outputTimeoutId !== null && typeof window !== 'undefined') {
			window.clearTimeout(this.outputTimeoutId);
			this.outputTimeoutId = null;
		}
		if (this.disposed || this.outputBuffer.length === 0) return;

		// L'attesa esce di scena appena c'e' output vero: cancellarla prima
		// della scrittura evita che la TUI le si disegni sopra a meta'.
		this.endBootHint();

		const chunks = this.outputBuffer;
		this.outputBuffer = [];
		this.bufferedOutputBytes = 0;

		if (chunks.length === 1) {
			this.term.write(chunks[0]);
			return;
		}

		// Se tutti i chunk nel batch sono Uint8Array, concatenali in un unico buffer
		// per massimizzare la resa del parser interno di xterm e azzerare i micro-jank
		let allUint8 = true;
		let totalBytes = 0;
		for (const chunk of chunks) {
			if (chunk instanceof Uint8Array) {
				totalBytes += chunk.length;
			} else {
				allUint8 = false;
				break;
			}
		}

		if (allUint8 && totalBytes > 0) {
			const merged = new Uint8Array(totalBytes);
			let offset = 0;
			for (const chunk of chunks) {
				const arr = chunk as Uint8Array;
				merged.set(arr, offset);
				offset += arr.length;
			}
			this.term.write(merged);
			return;
		}

		for (const chunk of chunks) {
			this.term.write(chunk);
		}
	}

	private clearTerminalOutputBuffer() {
		if (this.outputRafId !== null && typeof window !== 'undefined') {
			window.cancelAnimationFrame(this.outputRafId);
			this.outputRafId = null;
		}
		if (this.outputTimeoutId !== null && typeof window !== 'undefined') {
			window.clearTimeout(this.outputTimeoutId);
			this.outputTimeoutId = null;
		}
		this.outputBuffer = [];
		this.bufferedOutputBytes = 0;
	}

	/** Il testo dice cosa sta davvero partendo: riprendere una sessione
	 *  rilegge il transcript da disco ed e' l'attesa piu' lunga delle tre. */
	private bootHintText(): string {
		if (this.launchArgs?.includes('setup')) return msg.terminal_boot_setup();
		if (this.pendingResume) return msg.ui_ts_terminal_ripresa_della_sessione_80e3();
		return msg.terminal_boot_env();
	}

	/** Va chiamata prima che `startPty` consumi `pendingResume`, altrimenti il
	 *  testo perde il contesto della ripresa. */
	private scheduleBootHint() {
		// `endBootHint` e non `clearBootTimers`: un riavvio in pieno avvio
		// deve poter tornare a mostrare il messaggio da capo.
		this.endBootHint();
		const text = this.bootHintText();
		this.bootHintTimer = window.setTimeout(() => {
			this.bootHintTimer = null;
			if (this.disposed) return;
			this.bootHintShown = true;
			// Attenuato, non colorato: i 16 ANSI appartengono al tema di omp.
			this.term.write(`\x1b[2m  ${text}\u2026\x1b[0m`);
		}, TerminalSession.BOOT_HINT_DELAY_MS);
		this.bootTimeoutTimer = window.setTimeout(() => {
			this.bootTimeoutTimer = null;
			if (this.disposed) return;
			// Un'attesa senza fine non informa: qui l'ambiente non ha aperto
			// bocca, e va detto insieme a cosa fare (docs/PRODUCT.md §3.4).
			this.endBootHint();
			this.term.write(
				`\x1b[33m${msg.terminal_boot_timeout()}\x1b[0m\r\n` +
					msg.ui_ts_terminal_2mverifica_che_omp_sia_installato_e_raggiungibile_cdb3()
			);
		}, TerminalSession.BOOT_TIMEOUT_MS);
	}

	/** Idempotente: la chiudono sia il primo output sia il primo titolo di
	 *  `omp`, e chi arriva secondo non deve toccare piu' nulla. */
	private endBootHint() {
		this.clearBootTimers();
		if (!this.bootHintShown) return;
		this.bootHintShown = false;
		// A schermo c'e' solo questa riga: azzerarlo tutto e' esatto a
		// prescindere da quante righe il messaggio abbia occupato.
		this.term.write('\x1b[H\x1b[2J');
	}

	private clearBootTimers() {
		if (this.bootHintTimer !== null) {
			window.clearTimeout(this.bootHintTimer);
			this.bootHintTimer = null;
		}
		if (this.bootTimeoutTimer !== null) {
			window.clearTimeout(this.bootTimeoutTimer);
			this.bootTimeoutTimer = null;
		}
	}

	private async startPty(cwd: string) {
		const epoch = this.ptyEpoch;
		const onOutput = new Channel<unknown>();
		onOutput.onmessage = (message: unknown) => {
			if (this.disposed || epoch !== this.ptyEpoch) return;
			try {
				if (message && typeof message === 'object' && 'type' in message && message.type === 'studio_pty_resize') {
					const { cols, rows } = message as { cols?: unknown; rows?: unknown };
					if (typeof cols !== 'number' || typeof rows !== 'number' ||
						!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 ||
						cols > 65535 || rows > 65535) throw new Error('Invalid terminal dimensions');
					this.flushTerminalOutput();
					this.term.write('', () => {
						if (!this.disposed && epoch === this.ptyEpoch) {
							const changed =
								this.effectiveSize?.cols !== cols || this.effectiveSize?.rows !== rows;
							this.effectiveSize = { cols, rows };
							if (changed || this.term.cols !== cols || this.term.rows !== rows) {
								this.term.resize(cols, rows);
							}
						}
					});
				} else if (message && typeof message === 'object' && 'type' in message && message.type === 'studio_pty_exit') {
					// Il processo e' uscito da solo (S8-19): il frame arriva sullo
					// stesso canale dei ridimensionamenti, ma non e' output da
					// scrivere. Senza questo ramo la barra restava su «in
					// esecuzione» e il frame finiva in un avviso di output non
					// riconosciuto a ogni uscita.
					this.flushTerminalOutput();
					// I timer d'avvio non hanno piu' senso: il processo non sta
					// partendo, e il messaggio d'attesa resterebbe a schermo.
					this.clearBootTimers();
					// Lo stesso epilogo di `release()`, che e' il modo in cui il
					// frontend chiude il PTY: l'id non e' piu' valido (il prossimo
					// `fit()` ridimensiona solo la vista) e la corsia torna a
					// «uscito» invece di restare al lavoro.
					this.ptyEpoch++;
					this.ptyId = null;
					this.requestedSize = null;
					this.effectiveSize = null;
					this.currentState = 'unknown';
					this.setHold(holdReset());
					this.setInputPending(0);
					this.updateSessionInfo(null);
					this.onStateChange('unknown');
				} else if (message instanceof Uint8Array) {
					this.queueTerminalOutput(message);
				} else if (message instanceof ArrayBuffer) {
					this.queueTerminalOutput(new Uint8Array(message));
				} else if (Array.isArray(message) && message.every((value) => typeof value === 'number')) {
					this.queueTerminalOutput(new Uint8Array(message));
				} else if (message && typeof message === 'object' && 'data' in message && Array.isArray(message.data)) {
					this.queueTerminalOutput(new Uint8Array(message.data));
				} else if (typeof message === 'string') {
					this.queueTerminalOutput(message);
				} else {
					console.warn('Output PTY non riconosciuto:', message);
				}
			} catch (error) {
				console.error('Output PTY non renderizzabile:', error, message);
			}
		};

		this.scheduleBootHint();
		const isScratchpad = cwd === '';
		const launchCwd = isScratchpad ? '.' : cwd;
		const args = this.launchArgs
			? [...this.launchArgs]
			: isScratchpad
				? ['--no-session']
				: [];

		// Il passaggio da GUI a TERMINAL deve continuare la stessa sessione:
		// senza questo `--resume` la scheda si apriva su una chat vuota e il
		// lavoro appena fatto in GUI sembrava perduto.
		const resume = this.pendingResume;
		this.pendingResume = null;
		if (!this.launchArgs && !isScratchpad && resume && /^[A-Za-z0-9._-]+$/.test(resume)) {
			args.push('--resume', resume);
		} else if (!this.launchArgs && !isScratchpad && this.continueLast) {
			args.push('--continue');
		}
		try {
			// Da nascosto in fase di avvio l'host e' ancora impaginato: il PTY
			// nasce con le misure vere, non con un 80x24 che impaginerebbe male
			// la TUI di omp. Dopo l'apertura l'host viene parcheggiato.
			this.fit();
			const cols = this.term.cols || 80;
			const rows = this.term.rows || 24;

			const ptyId = await this.invoke<number>('pty_open', {
				cwd: launchCwd,
				args,
				cols,
				rows,
				laneId: this.laneId ?? null,
				projectId: this.hostProjectId,
				onOutput
			});
			// Chiusura, rilascio o riavvio arrivati mentre pty_open era in volo
			// hanno trovato ptyId ancora null: senza questa chiusura il processo
			// omp appena nato resterebbe vivo senza nessuno che lo possieda.
			if (this.disposed || epoch !== this.ptyEpoch) {
				void this.invoke('pty_close', { ptyId }).catch(() => {});
				return;
			}
			this.ptyId = ptyId;
			// Il PTY nasce con le colonne/righe richieste: il fit successivo
			// manda un `pty_resize` solo se la dimensione e' davvero cambiata.
			this.requestedSize = { cols, rows };
			this.effectiveSize = { cols, rows };

			this.fit();
			void this.refreshSessionInfo();
		} catch (e) {
			console.error("Failed to open PTY", e);
			this.endBootHint();
			this.term.write(`\r\n\x1b[31m${msg.terminal_start_failed({ error: String(e) })}\x1b[0m\r\n`);
		} finally {
			if (!this.disposed && epoch === this.ptyEpoch) {
				this.ready = true;
				if (!this.visible) this.park();
			}
		}
	}

	private park() {
		if (this.parked || this.disposed) return;
		this.parked = true;
		this.container.style.display = 'none';
	}

	private unpark() {
		if (!this.parked) return;
		this.parked = false;
		this.container.style.display = '';
	}

	private invoke<T>(command: BackendCommand, args?: InvokeArgs): Promise<T> {
		return backendInvoke<T>(command, args, { machine: this.machineId });
	}

	public fit() {
		if (this.disposed || this.parked) return;
		const { clientWidth, clientHeight } = this.container;
		// Un container nascosto o non ancora disposto misura 0: un fit in quello
		// stato produce cols/rows assurdi e taglia il contenuto.
		if (clientWidth < 2 || clientHeight < 2) return;
		try {
			const size = this.fitAddon.proposeDimensions();
			if (!size || size.cols < 1 || size.rows < 1) return;
			if (this.ptyId === null) {
				if (this.term.cols !== size.cols || this.term.rows !== size.rows) {
					this.term.resize(size.cols, size.rows);
				}
			} else {
				// Stessa misura gia' chiesta da questo terminale: niente richiesta
				// duplicata. La misura effettiva del backend e' un'altra cosa (minimo
				// fra piu' consumatori) e non deve sopprimere la nostra richiesta.
				if (
					this.requestedSize?.cols === size.cols &&
					this.requestedSize?.rows === size.rows
				) return;
				const cols = size.cols;
				const rows = size.rows;
				this.requestedSize = { cols, rows };
				void this.invoke('pty_resize', { ptyId: this.ptyId, cols, rows }).catch((error) => {
					console.error('Ridimensionamento PTY:', error);
					if (this.requestedSize?.cols === cols && this.requestedSize?.rows === rows) {
						this.requestedSize = null;
					}
				});
			}
		} catch (e) {
			console.error("Fit error", e);
		}
	}

	/**
	 * Un terminale nascosto continua a ricevere e parsare l'output (titoli,
	 * attivita' e stato restano completi), ma non disegna ne' ridimensiona il
	 * PTY; al ritorno visibile un solo fit e un refresh completo (PERF-020).
	 */
	public setVisible(visible: boolean) {
		if (this.disposed || this.visible === visible) return;
		this.visible = visible;
		if (!visible) {
			if (this.resizeTimeout !== null) {
				window.clearTimeout(this.resizeTimeout);
				this.resizeTimeout = null;
			}
			if (this.visibleFitTimer !== null) {
				window.clearTimeout(this.visibleFitTimer);
				this.visibleFitTimer = null;
			}
			if (this.ready) this.park();
			return;
		}
		this.unpark();
		if (this.pendingFontFit) {
			this.pendingFontFit = false;
			this.term.options.fontFamily = terminalFontFamily();
		}
		this.fit();
		this.term.refresh(0, Math.max(0, this.term.rows - 1));
		// Alla comparsa il layout puo' assestarsi un istante dopo: un secondo
		// fit a misura pronta, senza duplicare `pty_resize` se e' gia' uguale.
		if (this.visibleFitTimer !== null) window.clearTimeout(this.visibleFitTimer);
		this.visibleFitTimer = window.setTimeout(() => {
			this.visibleFitTimer = null;
			if (!this.disposed && this.visible) this.fit();
		}, 10);
	}

	/** Riapplica a caldo le preferenze correnti, senza mai ricreare il
	 *  terminale: nessuna azione di UI puo' riavviare il PTY. */
	public applySettings() {
		if (this.disposed) return;
		this.term.options.fontFamily = terminalFontFamily();
		this.term.options.fontSize = settingsStore.terminal.fontSize;
		this.term.options.scrollback = settingsStore.terminal.scrollback;
		this.term.options.cursorBlink = settingsStore.terminal.cursorBlink;
		this.fit();
	}

	/** Indica se nel terminale e' attualmente presente testo selezionato. */
	public hasSelection(): boolean {
		if (this.disposed) return false;
		return this.term.hasSelection();
	}


	/** Copia la selezione corrente negli appunti di sistema senza interrompere
	 *  la sessione se l'operazione non e' consentita o fallisce. */
	public async copy(): Promise<void> {
		if (this.disposed) return;
		try {
			const text = this.term.getSelection();
			if (!text) return;
			if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(text);
			}
		} catch (error) {
			console.warn(msg.ui_ts_terminal_copia_negli_appunti_non_riuscita_3d13(), error);
		}
	}

	/** Incolla dagli appunti di sistema (o il testo specificato) nel terminale
	 *  passando dal motore xterm (`paste`) per preservare il bracketed paste mode,
	 *  l'aggiornamento dell'input pendente e il flusso PTY esistente. */
	public async paste(text?: string): Promise<void> {
		if (this.disposed) return;
		try {
			let content = text;
			if (content === undefined) {
				if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
					content = await navigator.clipboard.readText();
				}
			}
			if (content) {
				this.term.paste(content);
				this.term.focus();
			}
		} catch (error) {
			console.warn(msg.ui_ts_terminal_incolla_dagli_appunti_non_riuscito_4225(), error);
		}
	}

	/** Seleziona l'intero contenuto testuale del buffer del terminale. */
	public selectAll(): void {
		if (this.disposed) return;
		this.term.selectAll();
	}


	/** Pulisce la visualizzazione a video e il buffer di output pendente
	 *  senza riavviare o distruggere il processo PTY sottostante. */
	public clear(): void {
		if (this.disposed) return;
		this.clearTerminalOutputBuffer();
		this.bootHintShown = false;
		this.term.clear();
	}


	/** Il campanello ANSI (`\x07`): questa versione di xterm non espone
	 *  un'opzione di stile, solo l'evento `onBell` a cui agganciare il
	 *  suono. Un breve beep via WebAudio, solo se l'utente lo ha attivato. */
	private playBell() {
		if (this.disposed || !settingsStore.terminal.bell) return;
		try {
			if (!this.audioCtx) this.audioCtx = new AudioContext();
			const ctx = this.audioCtx;
			const oscillator = ctx.createOscillator();
			const gain = ctx.createGain();
			oscillator.type = 'sine';
			oscillator.frequency.value = 880;
			gain.gain.value = 0.05;
			oscillator.connect(gain).connect(ctx.destination);
			oscillator.start();
			oscillator.stop(ctx.currentTime + 0.08);
		} catch (error) {
			console.warn(msg.ui_ts_terminal_campanello_terminale_08e4(), error);
		}
	}

	public async restart() {
		if (this.disposed) return;
		this.clearTerminalOutputBuffer();
		this.ptyEpoch++;
		if (this.ptyId !== null) {
			try {
				await this.invoke('pty_close', { ptyId: this.ptyId });
			} catch (error) {
				console.warn('pty_close on restart:', error);
			}
			this.ptyId = null;
		}
		this.requestedSize = null;
		this.effectiveSize = null;
		this.term.reset();
		this.currentState = 'unknown';
		this.setHold(holdReset());
		this.setInputPending(0);
		this.updateSessionInfo(null);
		this.onStateChange('unknown');
		await this.startPty(this.cwd);
	}

	/**
	 * Invia un segnale di interruzione educata (SIGINT / Ctrl+C) alla sessione PTY.
	 */
	public async interrupt(): Promise<void> {
		if (this.disposed || this.ptyId === null) return;
		try {
			await this.writePty('\x03');
		} catch (error) {
			console.warn('Invio SIGINT su PTY:', error);
		}
	}

	/**
	 * Fase 2 dell'escalation: forza l'arresto immediato dell'albero dei processi PTY (SIGKILL / taskkill).
	 */
	public async forceKill(): Promise<void> {
		if (this.disposed || this.ptyId === null) return;
		const ptyId = this.ptyId;
		try {
			await this.invoke('pty_force_kill', { ptyId });
		} catch (error) {
			console.warn('Errore invocazione force kill su PTY:', error);
		}
	}

	/**
	 * Rilascia soltanto il processo omp. Serve all'handoff: la superficie
	 * resta montata fino al cambio di layout, quindi disporre xterm qui
	 * attiverebbe callback degli addon su un terminale gia' distrutto.
	 */
	public async release() {
		if (this.disposed) return;
		this.ptyEpoch++;
		const ptyId = this.ptyId;
		this.ptyId = null;
		this.requestedSize = null;
		this.effectiveSize = null;
		if (ptyId === null) return;
		try {
			await this.invoke('pty_close', { ptyId });
		} catch {
			// Il processo puo' essere gia' terminato: il rilascio resta idempotente.
		}
	}

	public async close() {
		// Doppia chiamata: `Terminal.svelte` la invoca sia dal cleanup di
		// `onMount` sia da `onDestroy`. Senza la guardia sincrona le due corse
		// arrivavano entrambe al `term.dispose()` (il flag `disposed` viene
		// alzato solo dopo il primo `await`) e il secondo lancio finiva nel catch.
		if (this.disposed || this.closing) return;
		this.closing = true;
		this.flushTerminalOutput();
		this.clearTerminalOutputBuffer();
		this.clearBootTimers();
		if (this.holdTimer !== null) {
			window.clearTimeout(this.holdTimer);
			this.holdTimer = null;
		}
		await this.release();
		this.disposed = true;
		// L'osservatore tiene vivo il nodo rimosso e continua a ricevere
		// callback dopo la chiusura: va staccato prima di disporre il terminale.
		this.resizeObserver.disconnect();
		this.unsubscribeTheme();
		clearTimeout(this.resizeTimeout ?? undefined);
		if (this.visibleFitTimer !== null) {
			window.clearTimeout(this.visibleFitTimer);
			this.visibleFitTimer = null;
		}
		if (this.audioCtx) {
			void this.audioCtx.close().catch(() => {});
			this.audioCtx = null;
		}
		// Alcuni addon di xterm possono lanciare durante la disposizione se
		// WebView2 ha gia' rimosso i relativi listener. Il processo e' comunque
		// chiuso: la pulizia della vista non deve bloccare un handoff.
		try {
			this.term.dispose();
		} catch (error) {
			console.warn(msg.ui_ts_terminal_terminale_gia_disposto_df55(), error);
		}
	}

	public destroy() {
		void this.close();
	}
}

const FILE_TOKEN_REGEX = /(?:\[([^\s\]\r\n]+(?:#[0-9A-Fa-f]+|:[0-9]+(?:-[0-9]+)?))\]|`([^`\r\n]+)`|'([^'\r\n]+)'|"([^"\r\n]+)"|(file:\/\/\/[^\s\r\n()\[\]'"]+|file:\/\/[^\s\r\n()\[\]'"]+|[a-zA-Z]:[\\/][^\s\r\n()\[\]'"]+|\.{1,2}[\\/][^\s\r\n()\[\]'"]+|[a-zA-Z0-9_+\-.]+[\\/][^\s\r\n()\[\]'"]+|[a-zA-Z0-9_+\-.]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|jsonc|svelte|vue|html|htm|css|scss|sass|less|md|markdown|txt|rs|toml|yaml|yml|sql|cs|vb|aspx|ascx|ashx|config|xml|xaml|props|targets|resx|sh|bash|ps1|psm1|bat|cmd|py|go|cpp|c|h|hpp|java|png|jpg|jpeg|gif|svg|webp|ico|lock)(?::[0-9]+(?::[0-9]+)?)?|\.(?:gitignore|gitattributes|env[a-zA-Z0-9_.\-]*|editorconfig|npmrc)|Dockerfile|Makefile|Cargo\.lock|package-lock\.json))/g;

class FileLinkProvider implements ILinkProvider {
	constructor(
		private readonly term: Terminal,
		private readonly onActivate: (text: string) => void,
		private readonly remote = false
	) {}

	public provideLinks(y: number, callback: (links: ILink[] | undefined) => void): void {
		const links = this.computeLinks(y);
		callback(links.length > 0 ? links : undefined);
	}

	private computeLinks(y: number): ILink[] {
		const [lines, startLineIndex] = this.getWindowedLineStrings(y - 1);
		const line = lines.join('');
		if (!line.trim()) return [];

		const results: ILink[] = [];
		const barePreview = String.raw`(?<![\w/:])(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}(?:[/?#][^\s<>"']*)?(?![\w])`;
		const regex = new RegExp(this.remote ? `${barePreview}|${FILE_TOKEN_REGEX.source}` : FILE_TOKEN_REGEX.source, 'g');
		let match: RegExpExecArray | null;

		while ((match = regex.exec(line)) !== null) {
			const raw = match[0];
			let matchIdx = match.index;
			let matchLen = raw.length;
			let text = raw;

			if (match[1] !== undefined) {
				matchIdx += 1;
				matchLen = match[1].length;
				text = match[1];
			} else if (match[2] !== undefined) {
				matchIdx += 1;
				matchLen = match[2].length;
				text = match[2];
			} else if (match[3] !== undefined) {
				matchIdx += 1;
				matchLen = match[3].length;
				text = match[3];
			} else if (match[4] !== undefined) {
				matchIdx += 1;
				matchLen = match[4].length;
				text = match[4];
			}

			const trailingPunct = /([.,;:!?)]+)$/.exec(text);
			if (trailingPunct) {
				matchLen -= trailingPunct[1].length;
				text = text.slice(0, -trailingPunct[1].length);
			}

			if ((/^[a-zA-Z]+:\/\//.test(text) || text.includes('://')) && !text.startsWith('file:')) {
				continue;
			}

			if (!text.trim()) continue;

			const [startY, startX] = this.mapStrIdx(startLineIndex, 0, matchIdx);
			const [endY, endX] = this.mapStrIdx(startY, startX, matchLen);

			if (startY === -1 || startX === -1 || endY === -1 || endX === -1) {
				continue;
			}

			const range = {
				start: { x: startX + 1, y: startY + 1 },
				end: { x: endX, y: endY + 1 }
			};

			const targetText = text;
			results.push({
				range,
				text: targetText,
				activate: () => {
					this.onActivate(targetText);
				}
			});
		}

		return results;
	}

	private getWindowedLineStrings(lineIndex: number): [string[], number] {
		const buf = this.term.buffer.active;
		let line = buf.getLine(lineIndex);
		let topIdx = lineIndex;
		let bottomIdx = lineIndex;
		let length = 0;
		let content = '';
		const lines: string[] = [];

		if (line) {
			const currentContent = line.translateToString(true);

			if (line.isWrapped && currentContent[0] !== ' ') {
				length = 0;
				while (--topIdx >= 0 && (line = buf.getLine(topIdx)) && length < 2048) {
					content = line.translateToString(true);
					length += content.length;
					lines.push(content);
					if (!line.isWrapped || content.indexOf(' ') !== -1) {
						break;
					}
				}
				lines.reverse();
			}

			lines.push(currentContent);

			length = 0;
			while (++bottomIdx < buf.length && (line = buf.getLine(bottomIdx)) && line.isWrapped && length < 2048) {
				content = line.translateToString(true);
				length += content.length;
				lines.push(content);
				if (content.indexOf(' ') !== -1) {
					break;
				}
			}
		}
		return [lines, topIdx];
	}

	private mapStrIdx(lineIndex: number, rowIndex: number, stringIndex: number): [number, number] {
		const buf = this.term.buffer.active;
		const cell = buf.getNullCell();
		let start = rowIndex;
		while (stringIndex > 0) {
			const line = buf.getLine(lineIndex);
			if (!line) return [-1, -1];
			for (let i = start; i < line.length; ++i) {
				line.getCell(i, cell);
				const chars = cell.getChars();
				const width = cell.getWidth();
				if (width) {
					stringIndex -= chars.length || 1;
					if (i === line.length - 1 && chars === '') {
						const nextLine = buf.getLine(lineIndex + 1);
						if (nextLine && nextLine.isWrapped) {
							nextLine.getCell(0, cell);
							if (cell.getWidth() === 2) {
								stringIndex += 1;
							}
						}
					}
				}
				if (stringIndex <= 0) {
					return [lineIndex, i + 1];
				}
			}
			lineIndex++;
			start = 0;
		}
		return [lineIndex, start];
	}
}