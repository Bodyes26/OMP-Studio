<script lang="ts">
	import { isImeComposing } from '#lib/agent/askFocus.ts';
	import { m } from '#lib/paraglide/messages.js';
	// Cassetto del transcript di un subagent.
	//
	// Lettura incrementale: invia `get_subagent_messages { subagentId, fromByte }`,
	// avanza `fromByte` con `nextByte` e riparte da zero quando `reset` e' vero
	// (il file di sessione e' stato troncato o riscritto).
	//
	// All'apertura alza la sottoscrizione a `events`, alla chiusura la riporta
	// a `progress`: `events` inoltra ogni evento annidato di ogni subagent ed e'
	// costoso durante un fan-out a 32 worker.
	import { untrack } from 'svelte';
	import type { AgentSession, SystemChipEntry } from '../session.svelte';
	import type { AgentMessage, AgentProgress } from '../wire';
	import { IconSubagents, IconClose } from '#lib/icons.ts';
	import SubagentModelMeta from './SubagentModelMeta.svelte';
	import { classifySystemMessage, stripNoticeWrapper } from '../notices';
	import SystemChip from './SystemChip.svelte';
	import Markdown from './Markdown.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { lexMarkdown } from '../markdown';
	import { rvLift } from '../motion';
	import { motionReduced } from '../motionState.svelte';
	import { fade } from 'svelte/transition';
	import { trapFocus } from '#lib/focusTrap.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	// Etichette di ruolo tradotte. Ruoli di sistema (custom e developer)
	// vengono gestiti separatamente come chip e non passano da qui.
	// Funzione e non tabella costante: la lingua attiva si legge al momento
	// dell'uso, cosi' il cambio lingua aggiorna le etichette gia' a schermo.
	function roleLabel(role: string): string {
		switch (role) {
			case 'user':
				return m.l10n_agentcmp_role_user();
			case 'assistant':
				return m.l10n_agentcmp_role_assistant();
			case 'toolResult':
				return m.l10n_agentcmp_role_tool_result();
			default:
				return role;
		}
	}

	let {
		session,
		subagentId,
		onClose
	} = $props<{
		session: AgentSession;
		subagentId: string;
		onClose: () => void;
	}>();

	interface SubagentMessagesResponse {
		sessionFile?: string;
		fromByte?: number;
		nextByte?: number;
		reset?: boolean;
		messages?: AgentMessage[];
	}

	let messages = $state<AgentMessage[]>([]);
	let errorText = $state<string | null>(null);


	// Cerca sia per identita' del subagente (`id`) sia per `jobId` del manager,
	// cosi' un clic partito da un job con suffisso anti-collisione risolve comunque il transcript del figlio.
	const subagent = $derived(
		session.subagents.find((s: AgentProgress) => s.id === subagentId || s.jobId === subagentId)
	);
	const resolvedSubagentId = $derived(subagent?.id ?? subagentId);
	const isRunning = $derived(subagent?.status === 'running');
	const isPending = $derived(subagent?.status === 'pending');
	const canStop = $derived(isRunning || isPending);

	let isStopping = $state(false);
	let steerMessage = $state('');
	let isSteering = $state(false);

	async function handleStop() {
		if (isStopping || !canStop) return;
		isStopping = true;
		try {
			await session.cancelSubagent(resolvedSubagentId);
		} finally {
			isStopping = false;
		}
	}

	async function handleSteer() {
		const text = steerMessage.trim();
		if (!text || isSteering || !isRunning) return;
		isSteering = true;
		try {
			const ok = await session.steerSubagent(resolvedSubagentId, text);
			if (ok) {
				steerMessage = '';
			}
		} finally {
			isSteering = false;
		}
	}

	function handleSteerKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && !isImeComposing(event)) {
			event.preventDefault();
			void handleSteer();
		}
	}
	function textOf(content: AgentMessage['content']): string {
		if (!content) return '';
		if (typeof content === 'string') return content;
		if (!Array.isArray(content)) return '';
		return content
			.filter((block) => block.type === 'text' && typeof block.text === 'string')
			.map((block) => block.text ?? '')
			.join('\n');
	}

	type DrawerItem =
		| { type: 'system'; id: number; entry: SystemChipEntry }
		| { type: 'message'; id: number; msg: AgentMessage };

	const drawerItems = $derived.by(() => {
		const items: DrawerItem[] = [];
		for (let i = 0; i < messages.length; i++) {
			const msg = messages[i];
			if (msg.role === 'custom' || msg.role === 'developer') {
				const text = textOf(msg.content);
				const classified = classifySystemMessage({
					role: msg.role,
					customType: msg.customType,
					display: msg.display,
					details: msg.details,
					text
				});

				if (!classified) {
					const stripped = stripNoticeWrapper(text).trim();
					if (stripped) {
						items.push({
							type: 'system',
							id: i,
							entry: {
								id: i,
								kind: 'system-chip',
								customType: 'custom-message',
								title: msg.role === 'developer' ? m.l10n_agentcmp_chip_reminder() : m.l10n_agentcmp_system_chip_system(),
								body: stripped
							}
						});
					}
					continue;
				}

				if (classified.kind === 'todo-reminder') {
					// I promemoria sui todo duplicano lo stato gia' visibile e vanno omessi
					continue;
				}

				if (classified.kind === 'hidden') {
					// I messaggi marcati display: false si mostrano solo se l'utente ha attivato la diagnosi
					if (!settingsStore.general.showInternalAgentMessages) {
						continue;
					}
					items.push({
						type: 'system',
						id: i,
						entry: {
							id: i,
							kind: 'system-chip',
							customType: classified.customType,
							title: classified.title,
							body: classified.body,
							internal: true
						}
					});
					continue;
				}

				if (classified.kind === 'chip') {
					items.push({
						type: 'system',
						id: i,
						entry: {
							id: i,
							kind: 'system-chip',
							customType: classified.customType,
							title: classified.title,
							body: classified.body
						}
					});
					continue;
				}

				if (classified.kind === 'subagent-result') {
					const body =
						classified.jobs.length > 0
							? classified.jobs
									.map((j) => {
										const idLabel = j.agentId ?? j.envelope?.id ?? j.jobId;
										const statusTag =
											j.status ??
											(j.statusKind !== 'unknown' ? j.statusKind : undefined);
										const summary = j.envelope?.summaryLine ?? j.label ?? idLabel;
										if (statusTag && summary && summary !== idLabel) {
											return `${idLabel} [${statusTag}]: ${summary}`;
										}
										if (statusTag) {
											return `${idLabel} [${statusTag}]`;
										}
										return summary;
									})
									.join(' | ')
							: stripNoticeWrapper(text);
					items.push({
						type: 'system',
						id: i,
						entry: {
							id: i,
							kind: 'system-chip',
							customType: 'async-result',
							title: m.l10n_agentcmp_system_chip_async_result(),
							body
						}
					});
					continue;
				}

				if (classified.kind === 'irc') {
					const isIncoming = classified.direction === 'in';
					items.push({
						type: 'system',
						id: i,
						entry: {
							id: i,
							kind: 'system-chip',
							customType: isIncoming ? 'irc:incoming' : 'irc:autoreply',
							title: isIncoming
								? (classified.peer ? m.ui_subagentdrawer_messaggio_da_value1_5617({ value1: classified.peer }) : m.ui_subagentdrawer_messaggio_da_un_agente_6808())
								: m.ui_subagentdrawer_risposta_automatica_f42e(),
							body: classified.body
						}
					});
					continue;
				}
			} else {
				items.push({
					type: 'message',
					id: i,
					msg
				});
			}
		}
		return items;
	});

	// Polling con guardia di concorrenza, reset al cambio di subagentId e pulizia al dismount.
	//
	// L'effetto dipende dal solo id risolto: leggere `subagent` qui lo faceva
	// ripartire a ogni aggiornamento di progresso (nuovo oggetto nella lista),
	// azzerando `messages` e rileggendo il transcript da zero ogni volta. Il
	// file di sessione e lo stato si leggono dentro il poll, senza tracciare.
	$effect(() => {
		const currentId = resolvedSubagentId;
		let fromByte = 0;
		let isPolling = false;
		let destroyed = false;
		let timer: number | null = null;

		// Reset stato locale all'avvio o al cambio di id
		messages = [];
		errorText = null;

		// Alza sottoscrizione a `events` durante l'ispezione
		// La sottoscrizione e' un'ottimizzazione: un processo chiuso non deve
		// lasciare una promessa rifiutata senza gestore.
		void session.client
			.send({ type: 'set_subagent_subscription', level: 'events' })
			.catch((error: unknown) => console.warn('Sottoscrizione subagent:', error));

		/** Vero mentre il subagente lavora (o prima che il progresso arrivi). */
		function liveNow(): boolean {
			return untrack(() => {
				const status = subagent?.status;
				return status === undefined || status === 'running' || status === 'pending';
			});
		}

		/** Un giro riuscito legge la coda; `false` se salta il tick (finestra nascosta). */
		async function poll(): Promise<boolean> {
			if (destroyed || isPolling) return false;
			// Salta il tick se la finestra e' nascosta o minimizzata: il drawer e' contenuto visibile
			// quindi non limitiamo a focus (l'utente puo' osservarlo mentre lavora su un altro schermo).
			if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
			isPolling = true;
			try {
				const sessionFile = untrack(() => subagent?.sessionFile);
				const res: SubagentMessagesResponse = await session.client.send({
					type: 'get_subagent_messages',
					subagentId: currentId,
					...(sessionFile ? { sessionFile } : {}),
					fromByte
				});
				if (destroyed) return false;
				if (res.reset) {
					messages = [];
					fromByte = 0;
				}
				if (Array.isArray(res.messages) && res.messages.length > 0) {
					messages = [...messages, ...res.messages];
				}
				if (typeof res.nextByte === 'number') {
					fromByte = res.nextByte;
				}
				errorText = null;
				return true;
			} catch (error) {
				if (!destroyed) {
					errorText = error instanceof Error ? error.message : String(error);
				}
				return false;
			} finally {
				isPolling = false;
			}
		}

		function stopPolling() {
			if (timer !== null) {
				clearInterval(timer);
				timer = null;
			}
		}

		async function tick() {
			// Una lettura iniziata prima della conclusione puo' precedere le
			// ultime scritture. Fermarsi solo dopo una lettura finale stabile.
			const finalRead = !liveNow();
			const before = fromByte;
			const read = await poll();
			if (read && !destroyed && finalRead && before === fromByte && !liveNow()) stopPolling();
		}

		void tick();
		timer = window.setInterval(() => void tick(), 1500);

		return () => {
			destroyed = true;
			stopPolling();
			// Riporta a `progress` alla chiusura per risparmiare banda
			void session.client
				.send({ type: 'set_subagent_subscription', level: 'progress' })
				.catch((error: unknown) => console.warn('Sottoscrizione subagent:', error));
		};
	});

	function handleKeydown(e: KeyboardEvent) {
		const target = e.target as HTMLElement | null;
		if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
			return;
		}
		if (e.key === 'Escape') {
			e.stopPropagation();
			onClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="drawer-backdrop"
	onclick={onClose}
	transition:fade={{ duration: motionReduced() ? 0 : 240 }}
></div>

<div
	class="subagent-drawer"
	role="dialog"
	aria-modal="true"
	aria-label={m.subagents_transcript_aria()}
	use:trapFocus={{ restoreFocus: true, onEscape: onClose }}
	transition:rvLift={{ x: 12, distance: 0, duration: 240, blur: 3 }}
>
	<div class="drawer-head">
		<div class="head-info">
			<span class="glyph"><IconSubagents aria-hidden="true" /></span>
			<div class="head-text">
				<span class="title" title={resolvedSubagentId}>{resolvedSubagentId}</span>
				{#if subagent}
					<SubagentModelMeta progress={subagent} name={resolvedSubagentId} />
				{/if}
			</div>
		</div>
		<div class="head-actions">
			{#if canStop}
				<button
					type="button"
					class="btn-stop"
					disabled={isStopping}
					onclick={handleStop}
				>
					{m.subagent_action_stop()}
				</button>
			{/if}
			<Tooltip text={m.page_modal_restart_btn_close()} placement="bottom" offset={4}>
				<button type="button" class="btn-close" onclick={onClose} aria-label={m.page_modal_restart_btn_close()}><IconClose /></button>
			</Tooltip>
		</div>
	</div>

	{#if errorText}
		<div class="error-banner">{errorText}</div>
	{/if}

	<div class="messages-area">
		{#each drawerItems as item (item.id)}
			{#if item.type === 'system'}
				<div class="system-chip-wrap">
					<SystemChip entry={item.entry} />
				</div>
			{:else}
				{@const msg = item.msg}
				<div class="msg-row {msg.role}">
					<div class="msg-role">{roleLabel(msg.role)}</div>
					<div class="msg-body">
						{#each Array.isArray(msg.content) ? msg.content : [] as block, bIdx (bIdx)}
							{@const argsText = block.type === 'toolCall' && block.arguments ? JSON.stringify(block.arguments) : ''}
							{#if block.type === 'text' && block.text}
								<div class="text-content">
									<Markdown tokens={lexMarkdown(block.text)} />
								</div>
							{:else if block.type === 'toolCall'}
								<div class="tool-call-mini" title={argsText ? `${block.name} ${argsText}` : block.name}>
									<span class="tool-name">{block.name}</span>
									{#if argsText}
										<span class="tool-args" title={argsText}>{argsText}</span>
									{/if}
								</div>
							{/if}
						{/each}
					</div>
				</div>
			{/if}
		{:else}
			<div class="empty">{m.ui_subagentdrawer_in_attesa_dei_messaggi_del_subagent_76d6()}</div>
		{/each}
	</div>

	{#if isRunning}
		<div class="drawer-footer">
			<div class="steer-box">
				<input
					type="text"
					class="steer-input"
					placeholder={m.subagent_steer_placeholder()}
					bind:value={steerMessage}
					onkeydown={handleSteerKeydown}
					disabled={isSteering}
				/>
				<button
					type="button"
					class="steer-send-btn"
					disabled={!steerMessage.trim() || isSteering}
					onclick={handleSteer}
				>
					{m.subagent_steer_send()}
				</button>
			</div>
		</div>
	{/if}
</div>

<style>
	.drawer-backdrop {
		position: absolute;
		inset: 0;
		background: var(--backdrop);
		z-index: var(--z-backdrop);
	}

	.subagent-drawer {
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		width: 85%;
		max-width: 520px;
		box-sizing: border-box;
		background: var(--bg-overlay);
		box-shadow: var(--shadow-overlay);
		border-left: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		z-index: var(--z-dialog);
		overflow: hidden;
	}

	/* L'intestazione non si comprime: e' l'unico punto che identifica il
	   transcript e deve restare intera mentre il corpo scorre. */
	.drawer-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
	}

	.head-info {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		flex: 1;
		font-family: var(--font-mono);
		font-size: var(--text-trace);
	}

	.glyph {
		--icon-size: 16px;
		color: var(--brand-ink);
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
	}

	/* Il titolo resta l'unico peso forte della testata; i metadati del
	   modello scelgono i propri font nel componente condiviso. */
	.head-text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}

	.title {
		color: var(--ink);
		font-weight: 600;
		font-family: var(--font-mono);
		font-size: var(--text-base);
		line-height: 1.35;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.btn-close {
		--icon-size: 16px;
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
		cursor: pointer;
		line-height: 1;
		padding: 6px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		transition: var(--transition-control);
	}
	.btn-close:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}
	.btn-close:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
	}

	/* Il fondo d'errore resta su una tinta rossa minima invece del solo
	   testo colorato: lo stato si legge anche senza leggere la frase. */
	.error-banner {
		padding: var(--space-2) var(--space-3);
		background: color-mix(in srgb, var(--danger) 8%, var(--bg-sunken));
		border-bottom: 1px solid var(--line);
		color: var(--danger);
		font-size: var(--text-trace);
		line-height: 1.45;
	}

	.messages-area {
		flex: 1;
		/* Senza min-height: 0 il flex item non si comprime sotto l'altezza del proprio contenuto, quindi il contenitore lo taglia invece di far comparire la barra di scorrimento */
		min-height: 0;
		overflow-y: auto;
		/* Lo scorrimento resta dentro il cassetto: arrivati in fondo al
		   transcript non deve passare alla chat sottostante. */
		overscroll-behavior: contain;
		padding: var(--space-3);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		font-size: var(--text-trace);
		line-height: 1.5;
		scrollbar-gutter: stable;
	}

	.system-chip-wrap {
		display: flex;
		flex-direction: column;
	}

	.msg-row {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		font-size: var(--text-trace);
		line-height: 1.5;
	}

	.msg-role {
		font-family: var(--font-mono);
		color: var(--ink-faint);
		font-size: var(--text-meta);
	}
	/* L'assistente si distingue dall'utente per etichetta di ruolo
	   (parola e peso), non piu' per stroke laterale colorato. */
	.msg-row.assistant .msg-role {
		color: var(--ink-muted);
		font-weight: 600;
	}

	.msg-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
		font-size: var(--text-trace);
		line-height: 1.5;
	}

	.text-content {
		color: var(--ink-muted);
		user-select: text;
		font-size: var(--text-trace);
		line-height: 1.5;
		overflow-wrap: break-word;
	}

	/* Le istruzioni dell'utente sono il testo di riferimento del transcript:
	   stanno su ink pieno, mentre le risposte restano su ink-muted. */
	.msg-row.user .text-content {
		color: var(--ink);
	}

	/* Una strip sunken da 1px di filo raggruppa nome e argomenti del tool
	   senza trasformarlo in una card: resta largo quanto il contenuto. */
	.tool-call-mini {
		display: flex;
		align-self: flex-start;
		max-width: 100%;
		gap: var(--space-1);
		padding: 2px var(--space-2);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		font-family: var(--font-mono);
		font-size: var(--text-trace);
		line-height: 1.5;
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tool-name {
		flex-shrink: 0;
		color: var(--ink);
		font-weight: 500;
	}

	.tool-args {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.empty {
		color: var(--ink-faint);
		font-size: var(--text-trace);
		font-style: italic;
		line-height: 1.5;
		padding: var(--space-4) 0;
		text-align: center;
	}

	.head-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
	}

	.btn-stop {
		font-size: var(--text-xs);
		font-weight: 500;
		color: var(--danger);
		background: color-mix(in srgb, var(--danger) 10%, transparent);
		border: 1px solid color-mix(in srgb, var(--danger) 30%, transparent);
		border-radius: var(--radius-sm);
		padding: 3px 10px;
		cursor: pointer;
		line-height: 1.4;
		transition: var(--transition-control);
	}
	.btn-stop:hover:not(:disabled) {
		background: color-mix(in srgb, var(--danger) 18%, transparent);
		border-color: color-mix(in srgb, var(--danger) 50%, transparent);
	}
	.btn-stop:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
	}
	.btn-stop:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.drawer-footer {
		padding: var(--space-2) var(--space-3);
		border-top: 1px solid var(--line);
		background: var(--bg-base);
	}

	.steer-box {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.steer-input {
		flex: 1;
		min-width: 0;
		font-size: var(--text-base);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		padding: var(--space-1) var(--space-2);
		color: var(--ink);
		outline: none;
		transition: border-color var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out);
	}
	.steer-input::placeholder {
		color: var(--ink-faint);
	}
	/* Il campo annulla il contorno di default a riposo, quindi il fuoco
	   deve ridichiararlo qui: bordo in tinta e contorno esterno a 2px. */
	.steer-input:focus-visible {
		border-color: var(--focus);
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}

	/* Primaria tinta, non piena: l'accento resta raro e il cassetto non
	   accende un blocco di colore nel punto piu' basso. */
	.steer-send-btn {
		font-size: var(--text-label);
		font-weight: 600;
		padding: 5px var(--space-3);
		background: color-mix(in oklch, var(--brand) 16%, transparent);
		color: var(--brand-ink);
		border: 1px solid color-mix(in oklch, var(--brand) 45%, var(--line));
		border-radius: var(--radius-md);
		cursor: pointer;
		transition: var(--transition-control);
	}
	.steer-send-btn:hover:not(:disabled) {
		background: color-mix(in oklch, var(--brand) 26%, transparent);
		border-color: color-mix(in oklch, var(--brand) 60%, var(--line));
	}
	.steer-send-btn:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
	}
	.steer-send-btn:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
</style>
