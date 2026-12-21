<script lang="ts">
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import type { MachineChoice } from '#lib/agent/machineChoice.ts';
	import { alternative, assess, hints, safeReport, systems, tools, type Environment, type Workstation } from '#lib/agent/workstation.ts';
	import { terminalFontFamily } from '#lib/terminal/terminalFont.ts';
	import { untrack } from 'svelte';

	let { machines, current, prompt = '', onClose }: {
		machines: MachineChoice[]; current: string; prompt?: string; onClose: () => void;
	} = $props();
	const initial = untrack(() => hints(prompt));
	let os = $state(initial.os);
	let required = $state(initial.required);
	let results = $state<Record<string, Environment>>({});
	let busy = $state(true);
	let refresh = $state(0);
	let copied = $state('');
	let font = $state<'ready' | 'unknown' | 'missing'>('unknown');
	const choices = $derived.by((): MachineChoice[] => {
		const available = machines.length ? machines : [{ id: LOCAL_MACHINE, name: m.machine_indicator_this_device(), online: true }];
		if (!current || available.some(c => c.id === current || c.absoluteId === current)) return available;
		return [{ id: current, name: m.env_unavailable(), online: false }, ...available];
	});
	const rows: Workstation[] = $derived(choices.map(machine => ({ machine, environment: results[machine.id] })));
	const suggested = $derived(alternative(rows, current, os, required));
	const report = $derived(safeReport(rows, navigator.userAgent));
	const labels = $derived({ offline: m.machine_indicator_offline(), unknown: m.env_unknown(), system: m.env_system(), missing: m.env_missing(), compatible: m.env_ok() });
	const key = $derived(JSON.stringify(choices.map(c => [c.id, c.online])));
	$effect(() => {
		void refresh;
		void key;
		let active = true;
		busy = true;
		copied = '';
		results = {};
		const targets = untrack(() => choices.filter(c => c.online));
		void Promise.allSettled(targets.map(async ({ id }) => {
			const env = id === LOCAL_MACHINE
				? await invoke<Environment>('workstation_local_report')
				: await invoke<Environment>('workstation_versions', {}, { machine: id });
			if (active) results[id] = env;
		})).then(() => { if (active) busy = false; });
		return () => { active = false; };
	});
	$effect(() => {
		let active = true;
		void document.fonts.load('16px "Studio Mono NF"', '\ue0b0').then(faces => {
			if (active) font = faces.length ? 'ready' : 'missing';
		}, () => { if (active) font = 'missing'; });
		return () => { active = false; };
	});
	async function copy() {
		try { await navigator.clipboard.writeText(report); copied = m.devices_copied(); }
		catch { copied = m.project_popover_toast_copy_failed(); }
	}
</script>

<Dialog open title={m.env_title()} {onClose}>
	{#snippet body()}
		<div class="environment">
			<label class="system">{m.env_need()}
				<select bind:value={os}>
					<option value="">{m.env_any()}</option>
					{#each systems as system}<option value={system}>{system}</option>{/each}
				</select>
			</label>
			<div class="tools">
				{#each tools as tool}
					<label><input type="checkbox" bind:group={required} value={tool} />{tool}</label>
				{/each}
			</div>
			<div aria-live="polite" class="advice">
				{#if busy}{m.env_checking()}
				{:else if suggested}{m.env_advice({ name: suggested.name })}
				{:else if !rows.some(row => assess(row, os, required) === 'compatible')}{m.env_none()}
				{/if}
			</div>
			{#each rows as row, index (row.machine.id)}
				{@const env = row.environment}
				{@const selected = row.machine.id === current || row.machine.absoluteId === current}
				<section>
					<div class="heading"><strong>#{index + 1} {row.machine.name}{selected ? ` · ${m.env_selected()}` : ''}</strong>
						<span>{busy && row.machine.online && !env ? '…' : labels[assess(row, os, required)]}</span>
					</div>
					{#if env}
						<details open={required.length > 0}>
							<summary>{env.os} · Studio {env.studio}</summary>
							{#each [...env.tools].sort((a,b) => Number(required.includes(b.name)) - Number(required.includes(a.name)) || Number(!!a.version) - Number(!!b.version)) as tool}
								<div class="tool" class:needed={required.includes(tool.name)}><span>{tool.name}</span>
									<span>{tool.version ?? (tool.found ? m.env_unknown() : m.env_path_missing())}</span>
									{#if row.machine.id === LOCAL_MACHINE && tool.path}<small>{tool.path}</small>{/if}
								</div>
							{/each}
						</details>
						{#if required.some(name => !env.tools.find(tool => tool.name === name)?.version)}
							<p>{m.env_path_hint()}</p>
						{/if}
					{/if}
				</section>
			{/each}
			<details>
				<summary>{m.env_visual()}</summary>
				<p>{report.split('\n')[0]}</p>
				<code style:font-family={terminalFontFamily()}>A ─┬─ ✓ ↗ {String.fromCodePoint(0xe0b0, 0xe0b2, 0xe0a0)} 0123</code>
				<p>{font === 'missing' ? m.env_font_missing() : m.env_font_hint()}</p>
			</details>
			{#if !busy}
				<details><summary>{m.env_report()}</summary>
					<pre>{report}</pre>
					<button class="ui-button ui-button-secondary" type="button" onclick={copy}>{m.env_copy()}</button>
					<span role="status">{copied}</span>
				</details>
			{/if}
		</div>
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-ghost" disabled={busy} onclick={() => refresh++}>{m.env_refresh()}</button>
		<button type="button" class="ui-button ui-button-primary" onclick={onClose}>{m.common_close()}</button>
	{/snippet}
</Dialog>

<style>
	.environment { display: grid; gap: var(--space-3); font-size: var(--text-body); overflow-wrap: anywhere; }
	.system, .heading, .tool { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
	select { appearance: none; background: var(--bg-raised); color: var(--ink); font: inherit; border: 1px solid var(--line-strong); border-radius: var(--radius-sm); padding: 4px 8px; cursor: pointer; }
	.tools { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.advice:empty { display: none; }
	.tools label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
	section { border-block: 1px solid var(--line-strong); padding-block: var(--space-2); }
	section + section { border-top: 0; padding-top: 0; }
	summary { cursor: pointer; padding-block: 4px; }
	.tool, pre, code { font-family: var(--font-mono); }
	.tool, small, p { color: var(--ink-muted); font-size: var(--text-caption); }
	.tool { padding-block: 4px; }
	.needed { color: var(--ink); font-weight: 600; }
	small { width: 100%; font-weight: 400; }
	pre { white-space: pre-wrap; }
	code { font-size: 1.1rem; }
</style>
