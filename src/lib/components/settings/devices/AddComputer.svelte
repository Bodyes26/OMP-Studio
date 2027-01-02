<!--
  Collegare un computer: in rete locale con le sei cifre (R-MI-54), oppure con
  un codice mostrato o scritto (R-MI-53, R-MI-55).
-->
<script module lang="ts">
	export type ComputerStep = '' | 'lan' | 'show' | 'enter';
</script>

<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore, type DiscoveredMachine, type PairingCode } from '#lib/backend/link.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { IconCheck, IconChevronRight, IconCopy, IconHash, IconKeyboard, IconLoader, IconMonitor } from '#lib/icons.ts';
	import Countdown from './Countdown.svelte';
	import Fold from './Fold.svelte';

	let { how = $bindable(), onDone }: {
		how: ComputerStep;
		onDone: (id: string, name: string) => void;
	} = $props();

	let error = $state('');
	let notice = $state('');
	let copied = $state<'short' | 'full' | null>(null);

	const peerIds = (): ReadonlySet<string> => new Set(linkStore.status.peers.map((peer) => peer.id));
	const newPeer = (before: ReadonlySet<string>) => linkStore.status.peers.find((peer) => !before.has(peer.id));
	const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

	// --- rete locale -------------------------------------------------------
	// La scoperta si accende con la schermata e si spegne sempre all'uscita:
	// annunciarsi in rete quando nessuno sta abbinando e' vietato (R-MI-54).
	const discovering = $derived(how === '' || how === 'lan');
	$effect(() => {
		if (!discovering) return;
		Promise.resolve(linkStore.startDiscovery()).catch((reason: unknown) => { error = message(reason); });
		return () => { Promise.resolve(linkStore.stopDiscovery()).catch(() => {}); };
	});

	let pairing = $state<DiscoveredMachine | null>(null);
	// Dopo il si' la richiesta esce dall'elenco: si resta in attesa dell'altro.
	let confirmed = $state(false);
	/** Annullato da qui: l'errore di ritorno non dice niente di nuovo. */
	let cancelled = false;
	// Le stesse 6 cifre dell'altra macchina arrivano come richiesta in uscita.
	const outgoing = $derived(
		linkStore.pairRequests.find((request) => request.peerId === pairing?.id && request.direction === 'outgoing') ?? null
	);

	async function choose(machine: DiscoveredMachine): Promise<void> {
		error = '';
		confirmed = false;
		cancelled = false;
		pairing = machine;
		how = 'lan';
		const before = peerIds();
		try {
			await linkStore.pairLan(machine.id);
			onDone(newPeer(before)?.id ?? machine.id, machine.name);
		} catch (reason) {
			if (!cancelled) error = message(reason);
			how = '';
		} finally {
			pairing = null;
		}
	}

	async function answer(accept: boolean): Promise<void> {
		const request = outgoing;
		if (!request) return;
		error = '';
		confirmed = accept;
		if (!accept) {
			cancelled = true;
			how = '';
		}
		try {
			await linkStore.answerPairRequest(request.requestId, accept);
		} catch (reason) {
			error = message(reason);
		}
	}

	// --- codice mostrato ----------------------------------------------------
	let generated = $state<PairingCode | null>(null);
	let generating = $state(false);
	let before = $state<ReadonlySet<string>>(new Set());

	async function generate(): Promise<void> {
		how = 'show';
		error = '';
		generated = null;
		generating = true;
		before = peerIds();
		try {
			generated = await linkStore.pairingCode();
		} catch (reason) {
			error = message(reason);
		} finally {
			generating = false;
		}
	}

	// Chi mostra il codice apprende l'abbinamento dall'arrivo del nuovo computer.
	$effect(() => {
		if (how !== 'show' || !generated) return;
		const peer = newPeer(before);
		if (peer?.online) onDone(peer.id, peer.name);
	});

	async function copy(text: string, which: 'short' | 'full'): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			copied = which;
			setTimeout(() => { if (copied === which) copied = null; }, 1600);
		} catch {
			error = m.devices_copy_failed();
		}
	}

	// --- codice scritto -----------------------------------------------------
	let pasted = $state('');
	let codeServer = $state('');
	let progress = $state<'starting' | 'server' | 'configuration' | 'peer' | null>(null);
	let mismatchUrl = $state<string | null>(null);
	const needsServer = $derived(!remoteStore.status.relayUrl && !!pasted.trim() && !pasted.trim().startsWith('studio1:'));
	const ready = $derived(!!pasted.trim() && (!needsServer || !!codeServer.trim()) && !linkStore.busy);
	const stage = $derived(progress === 'peer' ? 3 : progress === 'configuration' ? 2 : 1);

	async function pair(adoptRelay: boolean): Promise<void> {
		error = '';
		notice = '';
		progress = 'starting';
		const known = peerIds();
		try {
			await linkStore.pair(pasted.trim(), {
				adoptRelay,
				server: needsServer ? codeServer.trim() : undefined,
				onProgress: (next) => { progress = next; }
			});
			pasted = '';
			mismatchUrl = null;
			const peer = newPeer(known);
			if (peer) onDone(peer.id, peer.name);
			else notice = m.devices_paired_ok();
		} catch (reason) {
			const text = message(reason);
			// Relay diverso: la scelta spetta all'utente (R-MI-53).
			if (text.startsWith('relay_mismatch:')) mismatchUrl = text.slice('relay_mismatch:'.length);
			else error = text;
		} finally {
			progress = null;
		}
	}
</script>

{#if how === ''}
	<h5>{m.stg_devices_this_network()}</h5>
	{#if linkStore.discovery.length === 0}
		<p class="dv-busy"><IconLoader class="dv-spin" />{m.devices_lan_searching()}</p>
	{:else}
		<ul>
			{#each linkStore.discovery as machine (machine.id)}
				<li>
					<IconMonitor />
					<span><strong>{machine.name}</strong><small>{machine.platform}</small></span>
					<button type="button" class="ui-button ui-button-primary" disabled={pairing !== null || linkStore.busy} onclick={() => void choose(machine)}>{m.stg_devices_link()}</button>
				</li>
			{/each}
		</ul>
	{/if}
	<p class="dv-text">{m.stg_devices_lan_note()}</p>
	<h5>{m.stg_devices_other_network()}</h5>
	<div class="dv-cards">
		<button type="button" class="dv-card" disabled={linkStore.busy} onclick={() => void generate()}>
			<IconHash /><strong>{m.stg_devices_show_code()}</strong><span>{m.stg_devices_show_code_text()}</span><IconChevronRight />
		</button>
		<button type="button" class="dv-card" disabled={linkStore.busy} onclick={() => { how = 'enter'; error = ''; notice = ''; }}>
			<IconKeyboard /><strong>{m.stg_devices_have_code()}</strong><span>{m.stg_devices_have_code_text()}</span><IconChevronRight />
		</button>
	</div>
{:else if how === 'lan'}
	{#if outgoing}
		<h5>{m.stg_devices_sas_title()}</h5>
		<p class="dv-digits" role="status">{outgoing.sas}</p>
		<p class="dv-text">{m.stg_devices_sas_text()}</p>
		<div class="dv-actions">
			<button type="button" class="ui-button ui-button-secondary" onclick={() => void answer(false)}>{m.stg_devices_sas_differ()}</button>
			<button type="button" class="ui-button ui-button-primary" onclick={() => void answer(true)}>{m.stg_devices_sas_same()}</button>
		</div>
	{:else}
		<h5>{m.stg_devices_lan_linking({ name: pairing?.name ?? '' })}</h5>
		<p class="dv-busy" role="status">
			<IconLoader class="dv-spin" />{confirmed ? m.stg_devices_lan_waiting({ name: pairing?.name ?? '' }) : m.devices_lan_waiting()}
		</p>
	{/if}
{:else if how === 'show'}
	<h5>{m.stg_devices_show_title()}</h5>
	{#if generating}
		<p class="dv-busy" role="status"><IconLoader class="dv-spin" />{m.devices_generating()}</p>
	{:else if generated}
		{@const code = generated}
		{#if code.shortCode}
			<p class="dv-digits">{code.shortCode}</p>
			<div class="dv-actions">
				<Countdown expiresAt={code.expiresAt} />
				<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(code.shortCode ?? '', 'short')}>
					<IconCopy />{copied === 'short' ? m.devices_copied() : m.stg_devices_copy()}
				</button>
				<button type="button" class="ui-button ui-button-ghost" disabled={linkStore.busy} onclick={() => void generate()}>{m.stg_devices_new_code()}</button>
			</div>
		{:else}
			<p class="dv-text">{m.devices_code_short_unavailable()}</p>
			<div class="dv-actions">
				<Countdown expiresAt={code.expiresAt} />
				<button type="button" class="ui-button ui-button-primary" onclick={() => void copy(code.code, 'full')}>
					<IconCopy />{copied === 'full' ? m.devices_copied() : m.devices_copy_full()}
				</button>
				<button type="button" class="ui-button ui-button-ghost" disabled={linkStore.busy} onclick={() => void generate()}>{m.stg_devices_new_code()}</button>
			</div>
		{/if}
		<ol class="dv-steps">
			<li><b>1</b>{m.stg_devices_show_step1()}</li>
			<li><b>2</b>{m.stg_devices_show_step2()}</li>
			<li><b>3</b>{m.stg_devices_show_step3()}</li>
		</ol>
		<p class="dv-busy" role="status"><IconLoader class="dv-spin" />{m.stg_devices_show_waiting()}</p>
		{#if code.shortCode}
			<Fold title={m.stg_devices_show_full_title()}>
				<p class="dv-text">{m.stg_devices_show_full_text()}</p>
				<div>
					<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(code.code, 'full')}>
						<IconCopy />{copied === 'full' ? m.devices_copied() : m.devices_copy_full()}
					</button>
				</div>
			</Fold>
		{/if}
	{:else}
		<div><button type="button" class="ui-button ui-button-primary" disabled={linkStore.busy} onclick={() => void generate()}>{m.devices_generate_code()}</button></div>
	{/if}
{:else}
	<h5>{m.stg_devices_enter_title()}</h5>
	{#if progress}
		<ol class="dv-steps" role="status">
			{#each [m.stg_devices_step_server(), m.stg_devices_step_config(), m.stg_devices_step_peer()] as label, index (index)}
				<li class={stage > index + 1 ? 'ok' : stage === index + 1 ? 'now' : ''}>
					{#if stage > index + 1}<IconCheck />{:else if stage === index + 1}<IconLoader class="dv-spin" />{:else}<b>{index + 1}</b>{/if}
					{label}
				</li>
			{/each}
		</ol>
	{:else}
		<form onsubmit={(event) => { event.preventDefault(); if (ready) void pair(false); }}>
			<label class="dv-field">
				{m.stg_devices_enter_label()}
				<input class="ui-input" bind:value={pasted} spellcheck="false" autocomplete="off" placeholder={m.devices_code_placeholder()} />
			</label>
			{#if needsServer}
				<label class="dv-field">
					{m.devices_server_label()}
					<input class="ui-input" type="url" bind:value={codeServer} required />
				</label>
				<p class="dv-text">{m.devices_code_server_hint()}</p>
			{/if}
			<p class="dv-text">{m.stg_devices_enter_hint()}</p>
			<div class="dv-actions"><button type="submit" class="ui-button ui-button-primary" disabled={!ready}>{m.stg_devices_link()}</button></div>
		</form>
	{/if}
{/if}

{#if error}<p class="dv-error" role="alert">{error}</p>{/if}
{#if notice}<p class="dv-text" role="status">{notice}</p>{/if}

<ConfirmDialog
	open={mismatchUrl !== null}
	title={m.devices_mismatch_title()}
	message={m.devices_mismatch_message({ url: mismatchUrl ?? '' })}
	confirmLabel={m.devices_mismatch_adopt()}
	tone="primary"
	onCancel={() => (mismatchUrl = null)}
	onConfirm={() => {
		mismatchUrl = null;
		void pair(true);
	}}
/>

<style>
	h5 { margin: 0; font-size: var(--text-body); font-weight: 600; }
	form { display: flex; flex-direction: column; gap: var(--space-3); }
	ul { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; gap: 12px; }
	ul li { padding: 10px 12px; border-radius: var(--radius-md); background: var(--bg-raised); }
	ul li span { flex: 1; min-width: 0; }
	ul strong, ul small { display: block; }
	ul strong { font-size: var(--text-label); }
	ul small { color: var(--ink-muted); font-size: var(--text-caption); }
	.dv-digits { margin: 0; }
</style>
