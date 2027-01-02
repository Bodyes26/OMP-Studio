<!--
  Guida al server: a cosa serve, indirizzi, file Docker generati con chiavi
  nuove e controllo che tutto risponda.
-->
<script module lang="ts">
	/** Cosa passa dalla guida al collegamento di questo computer. */
	export interface ServerSeed {
		url: string;
		adminToken: string;
		irohToken: string;
		irohUrl: string;
	}
</script>

<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';
	import { IconCheck, IconCircleAlert, IconClose, IconCopy, IconFolderDown, IconLaptop, IconLoader, IconMonitor, IconPhone, IconServer } from '#lib/icons.ts';
	import Fold from './Fold.svelte';
	import { buildServerFiles, maskKeys, normalizeDomain, randomHex, serverUrl, validDomain } from './serverFiles.ts';
	import { applyServerSeed } from './serverSeed.ts';

	let { step = $bindable(), onNext, onJoined }: {
		step: number;
		/** Il computer va ancora abbinato: si passa a indirizzo e codice. */
		onNext: (seed: ServerSeed) => void;
		/** Gia' abbinato a questo server: basta applicare le chiavi. */
		onJoined: () => void;
	} = $props();

	const adminToken = randomHex();
	const irohToken = randomHex();

	let domainInput = $state('');
	let proxy = $state<'caddy' | 'own'>('caddy');
	let network = $state('proxy');
	let file = $state('');
	let reveal = $state(false);
	let saving = $state(false);
	let choosingFolder = $state(false);
	let savedIn = $state('');
	let copied = $state('');
	let error = $state('');
	/** `null` mai controllato; `passed` = passi riusciti. */
	let check = $state<{ passed: number; detail: string | null } | null>(null);
	let checking = $state(false);
	let linking = $state(false);

	const domain = $derived(normalizeDomain(domainInput));
	const domainOk = $derived(validDomain(domain));
	const files = $derived(buildServerFiles({ domain: domain || 'example.com', ownProxy: proxy === 'own', network: network.trim() || 'proxy', adminToken, irohToken }));
	const names = $derived(Object.keys(files));
	const steps = $derived([m.stg_devices_step_why(), m.stg_devices_step_addresses(), m.stg_devices_step_files(), m.stg_devices_step_start()]);
	const prompt = $derived(m.stg_devices_agent_prompt_body({ files: names.join(', '), domain }));
	const checks = $derived([
		{ label: m.stg_devices_check_dns(), fail: m.stg_devices_check_dns_fail({ host: check?.detail ?? '' }) },
		{ label: m.stg_devices_check_tls(), fail: m.stg_devices_check_tls_fail({ domain }) },
		{ label: m.stg_devices_check_remote(), fail: m.stg_devices_check_remote_fail({ detail: check?.detail ?? '' }) },
		{ label: m.stg_devices_check_bridge(), fail: m.stg_devices_check_bridge_fail({ domain }) }
	]);

	const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

	async function copy(text: string, what: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			copied = what;
			setTimeout(() => { if (copied === what) copied = ''; }, 1600);
		} catch {
			error = m.devices_copy_failed();
		}
	}

	async function save(folder: string): Promise<void> {
		choosingFolder = false;
		saving = true;
		error = '';
		savedIn = '';
		try {
			await invoke('devices_save_server_files', { folder, files: names.map((name) => ({ name, content: files[name] })) }, { machine: LOCAL_MACHINE });
			savedIn = folder;
		} catch (reason) {
			error = message(reason);
		} finally {
			saving = false;
		}
	}

	async function runCheck(): Promise<void> {
		checking = true;
		check = null;
		error = '';
		try {
			check = await invoke<{ passed: number; detail: string | null }>('devices_check_server', { domain }, { machine: LOCAL_MACHINE });
		} catch (reason) {
			error = message(reason);
		} finally {
			checking = false;
		}
	}

	async function linkThisComputer(): Promise<void> {
		const seed: ServerSeed = { url: serverUrl(domain), adminToken, irohToken, irohUrl: `https://relay.${domain}/` };
		if (!remoteStore.status.paired || remoteStore.status.relayUrl?.replace(/\/$/, '') !== seed.url) {
			onNext(seed);
			return;
		}
		linking = true;
		error = '';
		try {
			await applyServerSeed(seed);
			onJoined();
		} catch (reason) {
			error = message(reason);
		} finally {
			linking = false;
		}
	}
</script>

<ol class="stepper">
	{#each steps as label, index (index)}
		<li class={index < step ? 'ok' : index === step ? 'now' : ''} aria-current={index === step ? 'step' : undefined}>
			{#if index < step}<IconCheck />{:else}<b>{index + 1}</b>{/if}{label}
		</li>
	{/each}
</ol>

{#if step === 0}
	<div class="why">
		<div aria-hidden="true"><IconPhone /><i></i><span><IconServer />{m.stg_devices_why_server()}</span><i></i><IconLaptop /></div>
		<p class="dv-text">{m.stg_devices_why_text()}</p>
	</div>
	<div class="dv-need"><IconPhone /><div><strong>{m.stg_devices_studio_remote()}</strong><p class="dv-text">{m.stg_devices_part_remote_text()}</p></div></div>
	<div class="dv-need"><IconMonitor /><div><strong>{m.stg_devices_part_bridge()}</strong><p class="dv-text">{m.stg_devices_part_bridge_text()}</p></div></div>
	<h5>{m.stg_devices_need_list_title()}</h5>
	<ul class="dv-steps">
		{#each [m.stg_devices_need_vps(), m.stg_devices_need_domain(), m.stg_devices_need_ports()] as item (item)}
			<li><IconCheck />{item}</li>
		{/each}
	</ul>
	<div class="next"><button type="button" class="ui-button ui-button-primary" onclick={() => (step = 1)}>{m.stg_devices_start()}</button></div>
{:else if step === 1}
	<label class="dv-field">
		{m.stg_devices_domain_label()}
		<input class="ui-input" bind:value={domainInput} placeholder="example.com" spellcheck="false" autocomplete="off" />
		<span class="dv-text">{m.stg_devices_domain_text()}</span>
	</label>
	<dl>
		<dt class="dv-mono">studio.{domain || 'example.com'}</dt><dd>{m.stg_devices_studio_remote()}</dd>
		<dt class="dv-mono">relay.{domain || 'example.com'}</dt><dd>{m.stg_devices_part_bridge()}</dd>
	</dl>
	<p class="dv-text">{m.stg_devices_dns_text()}</p>
	<div class="dv-field">
		<span>{m.stg_devices_proxy_label()}</span>
		<div>
			<Segmented boxed ariaLabel={m.stg_devices_proxy_label()} value={proxy} options={[{ value: 'caddy' as const, label: m.stg_devices_proxy_caddy() }, { value: 'own' as const, label: m.stg_devices_proxy_own() }]} onChange={(value) => { proxy = value; file = ''; }} />
		</div>
	</div>
	{#if proxy === 'own'}
		<label class="dv-field">
			{m.stg_devices_proxy_network()}
			<input class="ui-input" bind:value={network} spellcheck="false" />
		</label>
		<p class="dv-text">{m.stg_devices_proxy_own_text({ domain: domain || 'example.com' })}</p>
	{/if}
	<div class="next"><button type="button" class="ui-button ui-button-primary" disabled={!domainOk} onclick={() => (step = 2)}>{m.stg_devices_continue()}</button></div>
{:else if step === 2}
	<h5>1. {m.stg_devices_files_title()}</h5>
	<p class="dv-text">{m.stg_devices_files_text()}</p>
	<div class="dv-actions">
		{#each names as name (name)}
			<button type="button" class="ui-chip" aria-pressed={file === name} aria-expanded={file === name} onclick={() => (file = file === name ? '' : name)}>{name}</button>
		{/each}
		<span class="dv-grow"></span>
		{#if files[file]}
			<button type="button" class="ui-button ui-button-ghost" onclick={() => void copy(files[file], file)}><IconCopy />{copied === file ? m.devices_copied() : m.stg_devices_copy()}</button>
		{/if}
		<button type="button" class="ui-button ui-button-secondary" disabled={saving} aria-expanded={choosingFolder} onclick={() => (choosingFolder = !choosingFolder)}><IconFolderDown />{m.stg_devices_files_save()}</button>
	</div>
	{#if choosingFolder}
		<div class="browser">
			<PathBrowser mode="folders" showMachine={false} actionLabel={m.stg_devices_files_save_here()} onSelect={(selection) => { const folder = selection.paths[0]; if (folder) void save(folder); }} onCancel={() => (choosingFolder = false)} />
		</div>
	{/if}
	{#if savedIn}<p class="dv-text" role="status">{m.stg_devices_files_saved({ folder: savedIn })}</p>{/if}
	{#if files[file]}
		<pre>{reveal ? files[file] : maskKeys(files[file])}</pre>
		{#if maskKeys(files[file]) !== files[file]}
			<div><button type="button" class="ui-button ui-button-ghost" aria-pressed={reveal} onclick={() => (reveal = !reveal)}>{reveal ? m.stg_devices_keys_hide() : m.stg_devices_keys_show()}</button></div>
		{/if}
	{/if}
	<p class="dv-warn">{m.stg_devices_keys_note()}</p>
	<h5>2. {m.stg_devices_run_title()}</h5>
	<p class="dv-text">{m.stg_devices_run_text()}</p>
	<div class="command">
		<code>docker compose up -d</code>
		<button type="button" class="ui-button ui-button-ghost" aria-label={m.stg_devices_copy()} onclick={() => void copy('docker compose up -d', 'run')}>{#if copied === 'run'}<IconCheck />{:else}<IconCopy />{/if}</button>
	</div>
	<Fold title={m.stg_devices_agent_prompt()}>
		<p class="dv-text">{prompt}</p>
		<div><button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(prompt, 'agent')}><IconCopy />{copied === 'agent' ? m.devices_copied() : m.stg_devices_agent_prompt_copy()}</button></div>
	</Fold>
	<div class="next"><button type="button" class="ui-button ui-button-primary" onclick={() => { check = null; step = 3; }}>{m.stg_devices_continue()}</button></div>
{:else}
	<h5>{m.stg_devices_check_title()}</h5>
	<ol class="dv-steps" role="status">
		{#each checks as item, index (index)}
			{@const ok = (check?.passed ?? 0) > index}
			{@const bad = check !== null && check.passed === index}
			<li class={ok ? 'ok' : bad ? 'bad' : checking ? 'now' : ''}>
				{#if ok}<IconCheck />{:else if bad}<IconClose />{:else if checking}<IconLoader class="dv-spin" />{:else}<b>{index + 1}</b>{/if}
				<span>{item.label}{#if bad}<small>{item.fail}</small>{/if}</span>
			</li>
		{/each}
	</ol>
	{#if check && check.passed < 4}
		<p class="dv-text">{m.stg_devices_check_logs()}</p>
		<div class="command">
			<code>docker compose logs --tail 30</code>
			<button type="button" class="ui-button ui-button-ghost" aria-label={m.stg_devices_copy()} onclick={() => void copy('docker compose logs --tail 30', 'logs')}>{#if copied === 'logs'}<IconCheck />{:else}<IconCopy />{/if}</button>
		</div>
	{/if}
	<div class="next">
		{#if check?.passed === 4}
			<button type="button" class="ui-button ui-button-primary" disabled={linking} onclick={() => void linkThisComputer()}>{m.stg_devices_check_next()}</button>
		{:else}
			<button type="button" class="ui-button ui-button-primary" disabled={checking} onclick={() => void runCheck()}>
				{checking ? m.stg_devices_checking() : check ? m.stg_devices_check_again() : m.stg_devices_check()}
			</button>
		{/if}
	</div>
{/if}

{#if error}<p class="dv-error" role="alert"><IconCircleAlert /> {error}</p>{/if}

<style>
	h5 { margin: 0; font-size: var(--text-body); font-weight: 600; }
	.stepper { display: flex; gap: 6px; margin: 0; padding: 0; list-style: none; }
	.stepper li { display: flex; flex: 1; align-items: center; gap: 8px; padding-top: 9px; border-top: 2px solid var(--line); color: var(--ink-faint); font-size: var(--text-label); }
	.stepper li.now { border-color: var(--brand); color: var(--ink); font-weight: 550; }
	.stepper li.ok { border-color: var(--success); color: var(--ink-muted); }
	.why { display: flex; flex-wrap: wrap; align-items: center; gap: 24px; }
	.why > div { display: flex; align-items: center; gap: 9px; padding: 18px 20px; border-radius: var(--radius-md); background: var(--bg-raised); color: var(--ink-muted); }
	.why i { width: 24px; border-top: 2px dashed var(--brand); }
	.why span { display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: var(--text-caption); }
	.why p { flex: 1; min-width: 220px; }
	dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 16px; margin: 0; font-size: var(--text-label); }
	dd { margin: 0; color: var(--ink-muted); }
	pre { margin: 0; padding: 10px; border-radius: var(--radius-md); background: var(--bg-sunken); font-family: var(--font-mono); font-size: var(--text-caption); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
	.command { display: flex; align-items: center; gap: var(--space-2); padding: 4px 4px 4px 12px; border-radius: var(--radius-md); background: var(--bg-sunken); }
	.command code { flex: 1; font-family: var(--font-mono); font-size: var(--text-caption); }
	.browser { border: 1px solid var(--line); border-radius: var(--radius-md); overflow: hidden; }
	.next { display: flex; justify-content: flex-end; }
</style>
