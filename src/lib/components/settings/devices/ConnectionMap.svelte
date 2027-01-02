<!--
  Mappa dei collegamenti: e' anche l'elenco dei dispositivi. Questo computer a
  sinistra, il server in mezzo, computer e telefoni a destra; ogni nodo apre il
  suo dettaglio sotto.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconLaptop, IconMonitor, IconPhone, IconPlus, IconServer } from '#lib/icons.ts';
	import { mapLayout, type DeviceMark } from './deviceStatus.ts';

	export interface MapDevice {
		id: string;
		kind: 'computer' | 'phone';
		name: string;
		mark: DeviceMark;
		text: string;
		/** Diretto dal computer oppure passando dal server. */
		direct: boolean;
	}

	let { home, devices, server, selected, onPick, onAdd }: {
		home: string;
		devices: MapDevice[];
		/** `null`: nessun server ancora preparato. */
		server: { mark: DeviceMark; text: string } | null;
		selected: string;
		onPick: (id: string) => void;
		onAdd: (kind: 'computer' | 'phone' | 'server') => void;
	} = $props();

	const direct = $derived(devices.filter((device) => device.direct));
	const via = $derived(devices.filter((device) => !device.direct));
	const ordered = $derived([...direct, ...via]);
	const layout = $derived(mapLayout(direct.length, via.length));
	const empty = $derived(devices.length === 0);
	const height = $derived(empty ? 176 : layout.height);

	function path(x1: number, y1: number, x2: number, y2: number): string {
		const middle = (x1 + x2) / 2;
		return `M${x1} ${y1} C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`;
	}

	const lines = $derived.by(() => {
		if (empty) return [];
		const list: { d: string; mark: DeviceMark }[] = [];
		direct.forEach((device, index) => list.push({ mark: device.mark, d: path(25, layout.meY, 69, layout.direct[index]) }));
		if (server) {
			const linkMark = via.some((device) => device.mark === 'work') ? 'work' : server.mark;
			list.push({ mark: linkMark, d: path(25, layout.meY, 38, layout.serverY) });
		}
		via.forEach((device, index) =>
			list.push({ mark: device.mark, d: path(server ? 57 : 25, server ? layout.serverY : layout.meY, 69, layout.viaServer[index]) })
		);
		return list;
	});
</script>

<section aria-label={m.stg_devices_map_label()}>
	<div class="map" style:--map-height="{height}px">
		<svg viewBox="0 0 100 {height}" preserveAspectRatio="none" aria-hidden="true">
			{#each lines as line, index (index)}
				<path class={line.mark} d={line.d} />
			{/each}
		</svg>
		<button type="button" class="node me" class:sel={selected === 'me'} aria-pressed={selected === 'me'} style:--y="{empty ? 88 : layout.meY}px" onclick={() => onPick('me')}>
			<IconLaptop /><span><strong>{home}</strong><small><i class="dv-dot idle"></i>{m.stg_devices_this_computer()}</small></span>
		</button>
		{#if server}
			<button type="button" class="node srv" class:sel={selected === 'server'} aria-pressed={selected === 'server'} style:--y="{empty ? 88 : layout.serverY}px" onclick={() => onPick('server')}>
				<IconServer /><span><strong>{m.stg_devices_server()}</strong><small><i class="dv-dot {server.mark}"></i>{server.text}</small></span>
			</button>
		{:else}
			<button type="button" class="node srv ghost" style:--y="{empty ? 88 : layout.serverY}px" onclick={() => onAdd('server')}>
				<IconServer /><span><strong>{m.stg_devices_server()}</strong><small>{m.stg_devices_server_todo()}</small></span>
			</button>
		{/if}
		{#if empty}
			<button type="button" class="node dev ghost" style:--y="54px" onclick={() => onAdd('computer')}>
				<IconPlus /><span><strong>{m.stg_devices_ghost_computer()}</strong><small>{m.stg_devices_ghost_sub()}</small></span>
			</button>
			<button type="button" class="node dev ghost" style:--y="122px" onclick={() => onAdd('phone')}>
				<IconPlus /><span><strong>{m.stg_devices_ghost_phone()}</strong><small>{m.stg_devices_ghost_sub()}</small></span>
			</button>
		{:else}
			{#each ordered as device, index (device.id)}
				<button
					type="button"
					class="node dev"
					class:sel={selected === device.id}
					aria-pressed={selected === device.id}
					style:--y="{index < direct.length ? layout.direct[index] : layout.viaServer[index - direct.length]}px"
					onclick={() => onPick(device.id)}
				>
					{#if device.kind === 'phone'}<IconPhone />{:else}<IconMonitor />{/if}
					<span><strong>{device.name}</strong><small><i class="dv-dot {device.mark}"></i>{device.text}</small></span>
				</button>
			{/each}
		{/if}
	</div>
	{#if !empty}
		<ul class="legend">
			<li><i class="work"></i>{m.stg_devices_legend_work()}</li>
			<li><i class="idle"></i>{m.stg_devices_legend_idle()}</li>
			<li><i class="down"></i>{m.stg_devices_legend_down()}</li>
		</ul>
	{/if}
</section>

<style>
	section { container-type: inline-size; }
	.map { position: relative; height: var(--map-height); }
	svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
	path { fill: none; vector-effect: non-scaling-stroke; stroke: var(--ink-faint); stroke-width: 1.5; stroke-dasharray: 2 5; }
	path.idle { stroke: var(--success); stroke-dasharray: none; }
	path.warn { stroke: var(--warn); }
	path.work { stroke: var(--brand); stroke-width: 2; stroke-dasharray: 7 5; animation: flow var(--dur-breathing) linear infinite; }
	@keyframes flow { to { stroke-dashoffset: -12; } }
	:global(:root[data-animations='false']) path.work { animation: none; }
	@media (prefers-reduced-motion: reduce) { path.work { animation: none; } }
	.node {
		position: absolute;
		top: calc(var(--y) - 24px);
		display: flex;
		align-items: center;
		gap: 10px;
		height: 48px;
		box-sizing: border-box;
		padding: 0 11px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.node.me { left: 0; width: 25%; }
	.node.srv { left: 38%; width: 19%; }
	.node.dev { left: 69%; width: 31%; }
	.node:hover { border-color: var(--line-strong); }
	.node:focus-visible { box-shadow: var(--focus-wash); }
	.node.sel { border-color: var(--brand); background: var(--bg-hover); }
	.node.ghost { border-style: dashed; border-color: var(--line-strong); background: var(--bg-base); }
	.node > :global(svg) { flex: none; color: var(--ink-muted); }
	.node span { min-width: 0; }
	strong, small { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	strong { font-size: var(--text-label); font-weight: 600; }
	small { margin-top: 1px; color: var(--ink-muted); font-size: var(--text-caption); }
	.legend { display: flex; gap: 20px; margin: 14px 0 0; padding: 0; list-style: none; color: var(--ink-muted); font-size: var(--text-caption); }
	.legend li { display: flex; align-items: center; gap: 7px; }
	.legend i { width: 20px; border-top: 2px dotted var(--ink-faint); }
	.legend i.work { border-top: 2px dashed var(--brand); }
	.legend i.idle { border-top: 2px solid var(--success); }
	/* Finestra stretta: i nodi tornano un elenco, le linee non si leggerebbero. */
	@container (max-width: 460px) {
		.map { display: flex; flex-direction: column; gap: var(--space-2); height: auto; }
		svg { display: none; }
		.node, .node.me, .node.srv, .node.dev { position: static; width: 100%; }
	}
</style>
