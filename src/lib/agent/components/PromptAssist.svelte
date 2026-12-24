<script lang="ts">
	/**
	 * Assistente del composer: comandi locali deterministici, classificazione
	 * facoltativa e revisione della riscrittura (CMP-017..019/021/023..027/051..053/058).
	 *
	 * Il testo ordinario breve esce diretto: nessuna chiamata al modello.
	 * La classificazione parte durante la composizione solo per messaggi lunghi
	 * o con possibili comandi, con debounce, cache per contenuto+contesto e
	 * annullamento delle richieste superate.
	 */
	import type { AgentSession } from '../session.svelte.ts';
	import {
		assistantSettings,
		type AssistantEffectiveSettings
	} from '#lib/stores/composerAssistant.svelte.ts';
	import { runPromptHelper } from '#lib/agent/promptHelper.ts';
	import {
		LONG_MESSAGE_CHARS,
		parsePromptIntent,
		parseRewriteDirective,
		promptCacheKey,
		shouldCheckPrompt,
		type ParsedPromptIntent,
		type RewriteLevel,
		type TaskSeedIntent
	} from '#lib/agent/promptIntent.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconSparkles } from '#lib/icons.ts';

	type LevelKey = 'O' | RewriteLevel;

	let {
		session,
		projectId,
		text,
		onTask,
		onSchedule,
		onReady,
		onReplace,
		waiting = $bindable(false)
	} = $props<{
		session: AgentSession;
		projectId: string;
		text: string;
		onTask: (seed: TaskSeedIntent) => void;
		onSchedule: (body: string) => void;
		onReady: (body: string, alt: boolean) => void;
		onReplace: (text: string) => void;
		waiting?: boolean;
	}>();

	const DEBOUNCE_MS = 480;
	const CACHE_LIMIT = 32;

	// Cache LRU di processo: il riuso vale per contenuto e contesto invariati
	// (CMP-058). Il contesto entra nella chiave (progetto, macchina, modelli).
	const classifyCache = new Map<string, string>();
	const rewriteCache = new Map<string, string>();

	function cacheGet(map: Map<string, string>, key: string): string | undefined {
		const value = map.get(key);
		if (value === undefined) return undefined;
		map.delete(key);
		map.set(key, value);
		return value;
	}

	function cacheSet(map: Map<string, string>, key: string, value: string): void {
		map.delete(key);
		map.set(key, value);
		if (map.size <= CACHE_LIMIT) return;
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}

	function isAbortError(error: unknown): boolean {
		return error instanceof DOMException
			? error.name === 'AbortError'
			: error instanceof Error && error.name === 'AbortError';
	}

	const contextKey = $derived(`${projectId}\u0000${session.machineId ?? ''}\u0000${session.sessionKey ?? ''}`);

	// Stato di attesa dell'invio (classificazione o riscrittura automatica).
	let pendingSubmit = $state(false);
	let pendingMode = $state<'classify' | 'rewrite'>('classify');
	let pendingSourceText = '';
	let pendingSeq = 0;

	// Tasti: una pressione tenuta non vale come secondo Invio (CMP-026).
	let enterHeld = false;
	let enterPressSeq = 0;
	let waitingPressSeq = -1;

	let debounceTimer: ReturnType<typeof setTimeout> | null = null;
	let autoHandledKey = '';

	let classifyInflight: {
		key: string;
		controller: AbortController;
		promise: Promise<string>;
	} | null = null;
	let autoRewriteController: AbortController | null = null;

	let reviewSeq = 0;
	let reviewController: AbortController | null = null;

	interface ReviewState {
		active: boolean;
		original: string;
		current: LevelKey;
		versions: Partial<Record<LevelKey, string>>;
		pending: LevelKey | null;
	}

	let review = $state<ReviewState>({
		active: false,
		original: '',
		current: 'O',
		versions: {},
		pending: null
	});

	let expectedText: string | null = null;
	let lastText = text;
	let lastDraftText = '';
	let lastContext = contextKey;

	function setWaiting(value: boolean): void {
		pendingSubmit = value;
		waiting = value;
	}

	function clearDebounce(): void {
		if (debounceTimer !== null) {
			clearTimeout(debounceTimer);
			debounceTimer = null;
		}
	}

	function abortClassify(): void {
		if (!classifyInflight) return;
		const current = classifyInflight;
		classifyInflight = null;
		current.controller.abort();
	}

	function abortAutoRewrite(): void {
		if (!autoRewriteController) return;
		autoRewriteController.abort();
		autoRewriteController = null;
	}

	function abortReviewRewrite(): void {
		reviewSeq += 1;
		if (reviewController) {
			reviewController.abort();
			reviewController = null;
		}
		review.pending = null;
	}

	function cancelPending(): void {
		if (!pendingSubmit && !pendingSourceText) return;
		pendingSeq += 1;
		pendingSourceText = '';
		setWaiting(false);
		abortClassify();
		abortAutoRewrite();
	}

	function cancelPendingWait(): void {
		cancelPending();
	}

	function queueReady(body: string, alt: boolean): void {
		const next = body;
		const isAlt = alt;
		const context = contextKey;
		queueMicrotask(() => {
			if (context !== contextKey) return;
			onReady(next, isAlt);
		});
	}

	function replaceFromAssist(next: string): void {
		if (next === text) return;
		expectedText = next;
		onReplace(next);
	}

	function resetReview(): void {
		abortReviewRewrite();
		review.active = false;
		review.original = '';
		review.current = 'O';
		review.versions = {};
		review.pending = null;
	}

	function clearReviewKeepText(): void {
		abortReviewRewrite();
		review.active = false;
		review.original = '';
		review.current = 'O';
		review.versions = {};
		review.pending = null;
	}

	function classifyPrimary(settings: AssistantEffectiveSettings): string {
		return settings.classifier || settings.classifierFallback;
	}

	function rewritePrimary(settings: AssistantEffectiveSettings): string {
		return settings.rewriter || settings.rewriterFallback;
	}

	function classifyInput(parsed: ParsedPromptIntent, draft: string): string {
		return parsed.kind === 'task' ? parsed.body : draft.trim();
	}

	function classifyKey(input: string, settings: AssistantEffectiveSettings): string {
		const model = classifyPrimary(settings);
		const fallback = settings.classifier ? settings.classifierFallback : '';
		return promptCacheKey({
			projectId,
			machineId: session.machineId ?? '',
			kind: 'classify',
			text: input,
			model,
			fallback
		});
	}

	function rewriteKey(base: string, level: RewriteLevel, settings: AssistantEffectiveSettings): string {
		const model = rewritePrimary(settings);
		const fallback = settings.rewriter ? settings.rewriterFallback : '';
		return promptCacheKey({
			projectId,
			machineId: session.machineId ?? '',
			kind: 'rewrite',
			text: base,
			model,
			fallback,
			level
		});
	}

	function startClassifyRequest(
		input: string,
		key: string,
		settings: AssistantEffectiveSettings
	): Promise<string> {
		const model = classifyPrimary(settings);
		const fallback = settings.classifier ? settings.classifierFallback : '';
		const controller = new AbortController();
		abortClassify();
		const promise = runPromptHelper({
			kind: 'classify',
			text: input,
			model,
			fallback,
			level: settings.level,
			signal: controller.signal,
			machineId: session.machineId ?? ''
		}).then((output) => {
			if (classifyInflight?.controller === controller) classifyInflight = null;
			const clean = output.trim();
			if (clean) cacheSet(classifyCache, key, clean);
			return clean;
		});
		promise.catch(() => {
			if (classifyInflight?.controller === controller) classifyInflight = null;
		});
		classifyInflight = { key, controller, promise };
		return promise;
	}

	function ensureClassify(
		input: string,
		key: string,
		settings: AssistantEffectiveSettings
	): Promise<string> {
		const cached = cacheGet(classifyCache, key);
		if (cached !== undefined) return Promise.resolve(cached);
		if (classifyInflight?.key === key) return classifyInflight.promise;
		return startClassifyRequest(input, key, settings);
	}

	function runAutoRewrite(
		base: string,
		level: RewriteLevel,
		settings: AssistantEffectiveSettings,
		done: (body: string) => void,
		fail: () => void
	): void {
		const key = rewriteKey(base, level, settings);
		const cached = cacheGet(rewriteCache, key);
		if (cached !== undefined) {
			done(cached);
			return;
		}
		const model = rewritePrimary(settings);
		const fallback = settings.rewriter ? settings.rewriterFallback : '';
		if (!model) {
			fail();
			return;
		}
		abortAutoRewrite();
		const controller = new AbortController();
		autoRewriteController = controller;
		runPromptHelper({
			kind: 'rewrite',
			text: base,
			model,
			fallback,
			level,
			signal: controller.signal,
			machineId: session.machineId ?? ''
		})
			.then((output) => {
				if (controller.signal.aborted) return;
				if (autoRewriteController === controller) autoRewriteController = null;
				const clean = output.trim();
				if (!clean) {
					fail();
					return;
				}
				cacheSet(rewriteCache, key, clean);
				done(clean);
			})
			.catch((error) => {
				if (autoRewriteController === controller) autoRewriteController = null;
				if (controller.signal.aborted || isAbortError(error)) return;
				fail();
			});
	}

	function autoRewriteApplies(settings: AssistantEffectiveSettings, body: string): boolean {
		if (settings.rewrite === 'off' || !rewritePrimary(settings)) return false;
		if (settings.rewrite === 'always') return true;
		if (settings.rewrite === 'complex') return body.trim().length > LONG_MESSAGE_CHARS;
		return false;
	}

	interface PendingContext {
		kind: 'task' | 'chat';
		parsed: ParsedPromptIntent;
		sourceText: string;
		settings: AssistantEffectiveSettings;
		needClassify: boolean;
		autoRewrite: boolean;
		/** Modificatore Alt+Invio dell'invio originale, da inoltrare a onReady. */
		alt: boolean;
	}

	function interceptPending(context: PendingContext): void {
		const token = ++pendingSeq;
		pendingSourceText = context.sourceText;
		waitingPressSeq = enterPressSeq;
		setWaiting(true);

		const stillCurrent = () =>
			token === pendingSeq && pendingSubmit && text === context.sourceText;

		const finishTask = (body: string): void => {
			if (!stillCurrent()) return;
			setWaiting(false);
			pendingSourceText = '';
			const nextText = body.trim() || context.parsed.seed.text;
			onTask({ ...context.parsed.seed, text: nextText });
		};

		const finishChat = (body: string): void => {
			if (!stillCurrent()) return;
			const base = body.trim() || context.sourceText;
			if (context.autoRewrite) {
				pendingMode = 'rewrite';
				runAutoRewrite(
					base,
					context.settings.level,
					context.settings,
					(rewritten) => {
						if (!stillCurrent()) return;
						setWaiting(false);
						pendingSourceText = '';
						queueReady(rewritten, context.alt);
					},
					() => {
						if (!stillCurrent()) return;
						setWaiting(false);
						pendingSourceText = '';
						queueReady(base, context.alt);
					}
				);
				return;
			}
			setWaiting(false);
			pendingSourceText = '';
			queueReady(base, context.alt);
		};

		const failClassify = (): void => {
			if (!stillCurrent()) return;
			if (context.kind === 'task') {
				setWaiting(false);
				pendingSourceText = '';
				onTask(context.parsed.seed);
				return;
			}
			setWaiting(false);
			pendingSourceText = '';
			queueReady(context.sourceText, context.alt);
		};

		if (context.needClassify) {
			pendingMode = 'classify';
			const input = classifyInput(context.parsed, context.sourceText);
			const key = classifyKey(input, context.settings);
			const cached = cacheGet(classifyCache, key);
			if (cached !== undefined) {
				if (context.kind === 'task') finishTask(cached);
				else finishChat(cached);
				return;
			}
			const promise = ensureClassify(input, key, context.settings);
			promise
				.then((output) => {
					if (context.kind === 'task') finishTask(output);
					else finishChat(output);
				})
				.catch((error) => {
					if (isAbortError(error)) return;
					failClassify();
				});
			return;
		}
		if (context.kind === 'task') finishTask('');
		else {
			pendingMode = 'classify';
			finishChat('');
		}
	}

	function requestReviewRewrite(level: LevelKey): void {
		if (level === 'O' || !review.active) return;
		const settings = assistantSettings.forProject(projectId);
		const model = rewritePrimary(settings);
		if (!model) {
			review.pending = null;
			return;
		}
		const base = review.original;
		const key = rewriteKey(base, level, settings);
		const cached = cacheGet(rewriteCache, key);
		if (cached !== undefined) {
			review.versions[level] = cached;
			review.pending = null;
			if (review.current === level) replaceFromAssist(cached);
			return;
		}
		const token = ++reviewSeq;
		if (reviewController) reviewController.abort();
		const controller = new AbortController();
		reviewController = controller;
		review.pending = level;
		const fallback = settings.rewriter ? settings.rewriterFallback : '';
		runPromptHelper({
			kind: 'rewrite',
			text: base,
			model,
			fallback,
			level,
			signal: controller.signal,
			machineId: session.machineId ?? ''
		})
			.then((output) => {
				if (controller.signal.aborted || token !== reviewSeq) return;
				if (reviewController === controller) reviewController = null;
				const clean = output.trim();
				if (!clean) {
					if (review.pending === level) review.pending = null;
					return;
				}
				cacheSet(rewriteCache, key, clean);
				if (!review.active) return;
				review.versions[level] = clean;
				if (review.pending === level) review.pending = null;
				if (review.current === level) replaceFromAssist(clean);
			})
			.catch((error) => {
				if (controller.signal.aborted || isAbortError(error) || token !== reviewSeq) return;
				if (reviewController === controller) reviewController = null;
				if (review.pending === level) review.pending = null;
				// Errore o indisponibilita': la bozza resta quella attuale.
			});
	}

	function commitCurrentReviewVersion(): void {
		if (!review.active) return;
		const current = review.current;
		const shown = expectedText !== null && text !== expectedText ? expectedText : text;
		if (current === 'O') {
			if (review.versions.O !== shown) {
				review.original = shown;
				review.versions = { O: shown };
			}
			return;
		}
		if (review.versions[current] !== undefined && review.versions[current] !== shown) {
			review.versions[current] = shown;
		}
	}

	function selectReviewLevel(level: LevelKey): void {
		if (!review.active) return;
		if (review.current === level && review.pending === level) return;
		commitCurrentReviewVersion();
		if (review.pending && review.pending !== level) abortReviewRewrite();
		review.current = level;
		if (level === 'O') {
			abortReviewRewrite();
			const original = review.versions.O ?? review.original;
			review.pending = null;
			replaceFromAssist(original);
			return;
		}
		if (review.pending === level) return;
		const cached = review.versions[level];
		if (cached !== undefined) {
			review.pending = null;
			replaceFromAssist(cached);
			return;
		}
		requestReviewRewrite(level);
	}

	function beginReview(base: string, level: RewriteLevel): void {
		if (!base.trim()) return;
		if (!review.active) {
			review.active = true;
			review.original = base;
			review.current = 'O';
			review.versions = { O: base };
			review.pending = null;
		} else {
			commitCurrentReviewVersion();
		}
		selectReviewLevel(level);
	}

	function levelIndex(level: LevelKey): number {
		if (level === 'A') return 1;
		if (level === 'B') return 2;
		if (level === 'C') return 3;
		return 0;
	}

	function indexToLevel(index: number): LevelKey {
		if (index === 1) return 'A';
		if (index === 2) return 'B';
		if (index === 3) return 'C';
		return 'O';
	}

	function levelLabel(level: LevelKey): string {
		switch (level) {
			case 'A':
				return m.cmp_assist_level_a();
			case 'B':
				return m.cmp_assist_level_b();
			case 'C':
				return m.cmp_assist_level_c();
			default:
				return m.cmp_assist_level_original();
		}
	}

	function onSliderInput(event: Event): void {
		const value = Number((event.currentTarget as HTMLInputElement).value);
		if (!Number.isFinite(value)) return;
		selectReviewLevel(indexToLevel(Math.trunc(value)));
	}

	function keepReview(): void {
		commitCurrentReviewVersion();
		clearReviewKeepText();
	}

	function bypassReview(): void {
		if (!review.active) return;
		const original = review.versions.O ?? review.original;
		abortReviewRewrite();
		clearReviewKeepText();
		queueReady(original, false);
	}

	/** Riscrittura su richiesta (pulsante o comando locale). */
	export function improve(): void {
		const raw = text;
		const trimmed = raw.trim();
		if (!trimmed) return;
		if (pendingSubmit) cancelPending();
		const settings = assistantSettings.forProject(projectId);
		if (settings.rewrite === 'off' || !rewritePrimary(settings)) return;
		const directive = parseRewriteDirective(trimmed);
		if (directive?.kind === 'bypass') return;
		let base = trimmed;
		let level: RewriteLevel = settings.level;
		if (directive?.kind === 'level') {
			level = directive.level;
			if (directive.body) {
				base = directive.body;
				if (review.active) resetReview();
				replaceFromAssist(base);
			} else if (review.active) {
				base = review.original;
			} else if (lastDraftText.trim()) {
				base = lastDraftText;
				replaceFromAssist(base);
			} else {
				return;
			}
		}
		if (!base.trim()) return;
		beginReview(base, level);
	}

	/** Invio dal composer: true se il messaggio e' stato gestito qui. */
	export function submit(alt: boolean): boolean {
		const current = text;
		const trimmed = current.trim();
		if (!trimmed) return false;
		// L'effetto di reattivita' puo' non essere ancora passato: l'Invio
		// porta con se' il testo nuovo e non deve annullare la richiesta appena
		// avviata come se fosse una modifica successiva.
		if (current !== lastText) {
			lastText = current;
			expectedText = null;
			handleUserTextChange(current, false);
		}

		if (pendingSubmit) {
			// Ripetizione automatica del tasto tenuto: non e' una seconda pressione.
			if (enterHeld && enterPressSeq === waitingPressSeq) return true;
			const original = pendingSourceText || current;
			cancelPendingWait();
			queueReady(original, alt);
			return true;
		}

		const directive = parseRewriteDirective(trimmed);
		if (directive?.kind === 'bypass' && review.active) {
			const original = directive.body || review.original;
			clearReviewKeepText();
			queueReady(original, alt);
			return true;
		}
		if (directive?.kind === 'level') {
			const settingsNow = assistantSettings.forProject(projectId);
			if (settingsNow.rewrite === 'off' || !rewritePrimary(settingsNow)) return false;
			const target = directive.body || (review.active ? review.original : lastDraftText);
			if (!target.trim()) return true;
			if (directive.body || target !== current) replaceFromAssist(target);
			beginReview(target, directive.level);
			return true;
		}

		if (review.active) {
			abortReviewRewrite();
			return false;
		}

		const parsed = parsePromptIntent(current);
		const settings = assistantSettings.forProject(projectId);
		const canClassify = settings.classify && classifyPrimary(settings) !== '';

		if (parsed.kind === 'schedule') {
			clearDebounce();
			autoHandledKey = contextKey + '\u0000' + current;
			onSchedule(parsed.body);
			return true;
		}

		if (parsed.kind === 'task') {
			if (!parsed.body.trim()) {
				clearDebounce();
				autoHandledKey = contextKey + '\u0000' + current;
				onTask(parsed.seed);
				return true;
			}
			if (canClassify) {
				clearDebounce();
				interceptPending({
					kind: 'task',
					parsed,
					sourceText: current,
					settings,
					needClassify: true,
					autoRewrite: false,
					alt
				});
				return true;
			}
			clearDebounce();
			autoHandledKey = contextKey + '\u0000' + current;
			onTask(parsed.seed);
			return true;
		}

		const needClassify = canClassify && shouldCheckPrompt(current, parsed);
		const autoRewrite = autoRewriteApplies(settings, current);
		if (!needClassify && !autoRewrite) return false;

		interceptPending({
			kind: 'chat',
			parsed,
			sourceText: current,
			settings,
			needClassify,
			autoRewrite,
			alt
		});
		return true;
	}

	function runCompositionCheck(draft: string): void {
		if (draft !== text || pendingSubmit) return;
		const trimmed = draft.trim();
		if (!trimmed) return;
		const parsed = parsePromptIntent(trimmed);
		const settings = assistantSettings.forProject(projectId);
		const canClassify = settings.classify && classifyPrimary(settings) !== '';

		if (parsed.kind === 'schedule') {
			const handleKey = contextKey + '\u0000' + draft;
			if (autoHandledKey !== handleKey) {
				autoHandledKey = handleKey;
				onSchedule(parsed.body);
			}
			return;
		}

		if (parsed.kind === 'task' && (!canClassify || !parsed.body.trim())) {
			const handleKey = contextKey + '\u0000' + draft;
			if (autoHandledKey !== handleKey) {
				autoHandledKey = handleKey;
				onTask(parsed.seed);
			}
			return;
		}

		if (!canClassify || review.active || !shouldCheckPrompt(draft, parsed)) return;
		const input = classifyInput(parsed, draft);
		const key = classifyKey(input, settings);
		if (cacheGet(classifyCache, key) !== undefined || classifyInflight?.key === key) return;
		const promise = ensureClassify(input, key, settings);
		// Un errore durante la composizione non tocca la bozza (CMP-058).
		promise.catch(() => {});
	}

	function scheduleCompositionCheck(draft: string): void {
		clearDebounce();
		if (!draft.trim()) return;
		const snapshot = draft;
		const context = contextKey;
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			if (context !== contextKey) return;
			runCompositionCheck(snapshot);
		}, DEBOUNCE_MS);
	}

	function handleUserTextChange(next: string, schedule = true): void {
		autoHandledKey = '';
		clearDebounce();
		abortClassify();
		if (pendingSubmit) cancelPending();
		if (review.active) {
			if (!next.trim()) {
				resetReview();
			} else {
				if (review.pending) {
					abortReviewRewrite();
					review.pending = null;
				}
				if (review.current === 'O') {
					review.original = next;
					review.versions = { O: next };
				} else {
					review.versions[review.current] = next;
				}
			}
		} else if (next.trim()) {
			const directive = parseRewriteDirective(next);
			if (!directive) lastDraftText = next;
		}
		if (schedule && next.trim()) scheduleCompositionCheck(next);
	}

	function handleContextChange(): void {
		cancelPending();
		clearDebounce();
		abortClassify();
		abortAutoRewrite();
		resetReview();
		expectedText = null;
		lastText = text;
		lastDraftText = '';
		autoHandledKey = '';
		if (text.trim()) scheduleCompositionCheck(text);
	}

	$effect(() => {
		const next = text;
		if (next === lastText) return;
		lastText = next;
		if (expectedText !== null && next === expectedText) {
			expectedText = null;
			return;
		}
		expectedText = null;
		handleUserTextChange(next);
	});

	$effect(() => {
		const key = contextKey;
		if (key === lastContext) return;
		lastContext = key;
		handleContextChange();
	});

	$effect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Enter') {
				if (event.repeat) return;
				enterPressSeq += 1;
				enterHeld = true;
				return;
			}
			if (event.key === 'Escape' && pendingSubmit && !event.defaultPrevented) {
				event.preventDefault();
				cancelPendingWait();
			}
		};
		const onKeyUp = (event: KeyboardEvent) => {
			if (event.key === 'Enter') enterHeld = false;
		};
		window.addEventListener('keydown', onKeyDown, true);
		window.addEventListener('keyup', onKeyUp, true);
		return () => {
			window.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('keyup', onKeyUp, true);
		};
	});

	// Bozza gia' presente all'apertura: avvia il controllo come se fosse appena scritta.
	let started = false;
	$effect(() => {
		if (started) return;
		started = true;
		if (text.trim()) scheduleCompositionCheck(text);
	});

	$effect(() => {
		return () => {
			clearDebounce();
			pendingSeq += 1;
			pendingSourceText = '';
			// Lo smontaggio (cambio progetto, task, domanda, superficie non
			// interattiva) annulla la richiesta in volo: anche il genitore non
			// deve restare con il pannello di attesa e «Annulla» inerte.
			setWaiting(false);
			abortClassify();
			abortAutoRewrite();
			abortReviewRewrite();
		};
	});

	const shownWaiting = $derived(pendingSubmit || waiting);
	const sliderValue = $derived(levelIndex(review.current));
	const assistText = $derived(
		pendingMode === 'rewrite' ? m.cmp_assist_rewriting() : m.cmp_assist_classifying()
	);
</script>

{#if shownWaiting || review.active}
	<div class="assist-stack">
		{#if shownWaiting}
			<div class="assist-tray" role="status" aria-live="polite">
				<span class="assist-icon" aria-hidden="true"><IconSparkles /></span>
				<span class="assist-text" title={assistText}>
					{assistText}
				</span>
				<span class="grow"></span>
				<button type="button" class="assist-cancel" onclick={cancelPendingWait}>
					{m.cmp_assist_cancel()}
				</button>
			</div>
		{/if}
		{#if review.active}
			<div class="assist-rewrite" role="group" aria-label={m.cmp_assist_level_aria()}>
				<div class="assist-controls">
					<span class="assist-icon" aria-hidden="true"><IconSparkles /></span>
					<input
						class="assist-slider"
						type="range"
						min="0"
						max="3"
						step="1"
						value={sliderValue}
						aria-label={m.cmp_assist_level_aria()}
						aria-valuetext={levelLabel(review.current)}
						oninput={onSliderInput}
					/>
					<strong class="assist-level">{levelLabel(review.current)}</strong>
					<!-- Slot dello spinner sempre largo 13 px: la comparsa non sposta il
					     resto dei controlli. -->
					<span class="assist-spinner-slot">
						{#if review.pending}
							<span class="assist-spinner" role="status" aria-label={m.cmp_assist_rewriting()}></span>
						{/if}
					</span>
				</div>
				<!-- Il gruppo azioni va a capo compatto e non si spezza al cambio di livello. -->
				<div class="assist-actions">
					<button type="button" class="assist-btn" onclick={bypassReview}>
						{m.cmp_assist_send_as_is()}
					</button>
					<button type="button" class="assist-btn assist-keep" onclick={keepReview}>
						<IconCheck aria-hidden="true" />
						<span>{m.cmp_assist_keep()}</span>
					</button>
				</div>
			</div>
		{/if}
	</div>
{/if}

<style>
	/* Il pannello vive sopra il bordo del composer invece che nel flusso: la
	   classificazione e la revisione non spostano editor, testo o barra. */
	.assist-stack {
		position: absolute;
		left: var(--composer-gutter, 14px);
		right: var(--composer-gutter, 14px);
		bottom: calc(100% + 8px);
		z-index: var(--z-sticky);
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		pointer-events: none;
	}

	.assist-tray,
	.assist-rewrite {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
		min-width: 0;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-dock);
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		line-height: 1.35;
		animation: assist-lift 180ms var(--ease-out);
	}

	.assist-tray {
		background: color-mix(in srgb, var(--tint) 70%, var(--bg-base));
		color: var(--ink);
	}

	.assist-icon {
		display: inline-flex;
		flex: none;
		color: var(--brand-ink);
		--icon-size: 14px;
	}

	.assist-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.grow {
		flex: 1 1 auto;
		min-width: 0;
	}

	.assist-cancel,
	.assist-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: none;
		min-height: 26px;
		padding: 2px 8px;
		border: 1px solid transparent;
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		cursor: pointer;
		transition: var(--transition-control);
	}

	.assist-cancel:hover,
	.assist-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.assist-btn:focus-visible,
	.assist-cancel:focus-visible,
	.assist-slider:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 1px;
	}

	.assist-keep {
		color: var(--brand-ink);
	}

	.assist-keep :global(svg) {
		--icon-size: 13px;
	}

	.assist-rewrite {
		flex-wrap: wrap;
		row-gap: 6px;
		color: var(--ink);
	}

	.assist-controls {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: 1 1 220px;
		min-width: 0;
	}

	.assist-actions {
		display: flex;
		align-items: center;
		gap: 4px;
		flex: none;
		margin-inline-start: auto;
	}

	.assist-slider {
		flex: 0 1 110px;
		min-width: 72px;
		height: 20px;
		accent-color: var(--brand-ink);
		cursor: pointer;
	}

	/* Larghezza fissa: «Originale» e «C Potenzia» occupano lo stesso spazio, cosi'
	   il cambio di livello non sposta i pulsanti accanto. */
	.assist-level {
		flex: 0 0 86px;
		inline-size: 86px;
		white-space: nowrap;
		font-weight: 600;
		color: var(--ink);
	}

	.assist-spinner-slot {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: 13px;
		height: 13px;
	}

	.assist-spinner {
		flex: none;
		width: 13px;
		height: 13px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink-muted);
		border-right-color: var(--ink-muted);
		border-radius: var(--radius-full);
		animation: assist-spin 900ms linear infinite;
	}

	@keyframes assist-lift {
		from {
			transform: translateY(3px);
			opacity: 0;
		}
	}

	@keyframes assist-spin {
		to {
			transform: rotate(360deg);
		}
	}

	@container (max-width: 480px) {
		.assist-stack {
			left: 6px;
			right: 6px;
		}

		.assist-tray,
		.assist-rewrite {
			padding: 6px 8px;
			gap: 6px;
		}

		.assist-btn {
			padding-inline: 6px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.assist-tray,
		.assist-rewrite,
		.assist-spinner {
			animation: none;
		}

		.assist-cancel,
		.assist-btn {
			transition: none;
		}
	}
</style>
