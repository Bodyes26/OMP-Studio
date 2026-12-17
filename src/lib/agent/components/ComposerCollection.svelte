<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconAttach, IconArrowUp, IconArrowDown, IconClose, IconFile, IconUndo } from '#lib/icons.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { chatReveal } from '../motion.ts';
	import { prepareImage } from '../images.ts';
	import { editPhoto } from '../photoEditor.svelte.ts';
	import type { ComposerAttachment } from './AttachmentThumb.svelte';

	let { attachments = $bindable(), covered, onMention, onInsert, onError } = $props<{
		attachments: ComposerAttachment[];
		covered: boolean;
		onMention: (text: string) => void;
		onInsert: (id: string | number) => void;
		onError: (reason: string) => void;
	}>();
	let expanded = $state(false);
	let removed = $state<{ item: ComposerAttachment; at: number } | null>(null);
	let anchor = $state<HTMLElement | null>(null);
	let selected = $state<ComposerAttachment['id'] | null>(null);
	let popup = $state<HTMLDivElement>();
	let picker = $state<HTMLInputElement>();
	let replacing: ComposerAttachment | undefined;
	const current = $derived(attachments.find((a: ComposerAttachment) => a.id === selected));
	const showList = $derived(attachments.length > 1 || (attachments.length === 1 && !covered));

	export function open(id: ComposerAttachment['id'], node: HTMLElement) {
		selected = id;
		anchor = node;
	}
	function close() { selected = null; anchor = null; }
	function release() {
		if (removed?.item.url?.startsWith('blob:')) URL.revokeObjectURL(removed.item.url);
		removed = null;
	}
	export function reset() { close(); release(); expanded = false; replacing = undefined; }
	$effect(() => () => release());
	$effect(() => {
		if (!current || !anchor) return;
		function outside(event: PointerEvent) {
			if (!event.composedPath().some(node => node === anchor || node === popup)) close();
		}
		function escape(event: KeyboardEvent) {
			if (event.key === 'Escape') {event.stopPropagation();anchor?.focus();close()}
		}
		document.addEventListener('pointerdown', outside, true);
		document.addEventListener('keydown', escape, true);
		return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true); };
	});
	function move(from: number, to: number) {
		const next = attachments.slice();
		next.splice(to, 0, ...next.splice(from, 1));
		attachments = next;
	}
	function remove(item: ComposerAttachment) {
		release();
		removed = {item, at: attachments.indexOf(item)};
		attachments = attachments.filter((a: ComposerAttachment) => a.id !== item.id);
		close();
	}
	function undo() {
		if (!removed) return;
		attachments.splice(removed.at, 0, removed.item);
		removed = null;
	}
	function update(original: ComposerAttachment, replacement: ComposerAttachment) {
		const i = attachments.indexOf(original);
		if (i >= 0) attachments[i] = { ...replacement, id: original.id };
	}
	async function replace() {
		const file = picker?.files?.[0], original = replacing;
		if (!original || !picker || !file) return;
		picker.value = '';
		replacing = undefined;
		const image = await prepareImage(file);
		if ('error' in image) { onError(image.error); return; }
		update(original, { id: original.id, kind: 'image', name: original.name, tokens: 1600,
			base64: image.data, mimeType: image.mimeType, size: Math.floor(image.data.length * .75), url: `data:${image.mimeType};base64,${image.data}` });
	}
</script>

<input hidden bind:this={picker} type="file" accept="image/*" onchange={replace} />
{#if showList || removed}
	<div class="summary" transition:chatReveal={{duration:160,distance:2}}>
		{#if showList}<button type="button" class="collection-toggle" aria-expanded={expanded} onclick={() => expanded = !expanded}><IconAttach />{m.cmp_collection({count:attachments.length})}</button>{/if}
		{#if removed}<button type="button" class="collection-toggle" onclick={undo}><IconUndo />{m.context_menu_item_undo()} · {removed.item.name}</button>{/if}
	</div>
	{#if expanded && showList}
		<div class="collection" transition:chatReveal={{duration:170,distance:3}}>
			{#each attachments as item, i (item.id)}
				<div class="asset">
					<button class="asset-name" type="button" onclick={e => open(item.id,e.currentTarget)}>{#if item.url && item.kind === 'image'}<img src={item.url} alt="" />{:else}<IconFile />{/if}<span>{item.name}</span></button>
					<button class="composer-icon-btn" type="button" disabled={!i} aria-label={m.cmp_up()} onclick={() => move(i,i-1)}><IconArrowUp /></button>
					<button class="composer-icon-btn" type="button" disabled={i === attachments.length-1} aria-label={m.cmp_down()} onclick={() => move(i,i+1)}><IconArrowDown /></button>
					<button class="composer-icon-btn" type="button" aria-label={m.chat_v2_composer_remove_attachment({name:item.name})} onclick={() => remove(item)}><IconClose /></button>
				</div>
			{/each}
		</div>
	{/if}
{/if}
{#if current && anchor}
	{@const item = current}
	<div class="asset-menu" bind:this={popup} role="dialog" aria-label={item.name} popover="manual" use:anchoredPopover={{anchor,placement:'top',offset:6,motion:true,constrainHeight:true}}>
		{#if item.kind === 'image'}
			<img class="sample" src={item.url} alt={item.name} />
			<input aria-label={m.cmp_name()} value={item.name} onchange={e => item.name = e.currentTarget.value.trim() || item.name} />
			<button type="button" onclick={() => {close();editPhoto(item, updated => update(item,updated),onMention)}}>{m.cmp_edit_image()}</button>
			<button type="button" onclick={() => {replacing = item; close(); picker?.click()}}>{m.cmp_replace()}</button>
		{:else}<span>{item.name}</span>{/if}
		<button type="button" onclick={() => {close(); void tick().then(() => onInsert(item.id))}}>{m.cmp_mention()}</button>
		<button type="button" onclick={() => remove(item)}>{m.chat_v2_queue_remove()}</button>
	</div>
{/if}

<style>
	.summary,.asset,.asset-name,.collection-toggle { display:flex; align-items:center; gap:5px; min-width:0 }
	.summary {padding:8px 12px 0;--icon-size:13px}
	.asset-name,.collection-toggle,.asset-menu button {border:none; background:none;color:var(--ink-muted);cursor:pointer;font:inherit; border-radius:var(--radius-md);padding:4px 7px;text-align:left;transition:background var(--dur-fast) var(--ease-out)}
	.collection-toggle {font-size:var(--text-label);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
	.asset-name:hover,.collection-toggle:hover,.asset-menu button:hover {background:var(--bg-hover);color:var(--ink)}
	.collection {max-height: min(170px,24vh);overflow:auto;padding:5px 10px}
	.asset-name {flex:1;font-size:var(--text-label)}
	.asset-name span {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
	.asset-name img {width:23px;height:23px;border-radius:50%;object-fit:cover}
	.asset-menu {margin:0;inset:auto;position:fixed;overflow:auto;max-width:min(240px,92vw);width:220px;border-radius:var(--radius-xl);padding:7px;background:var(--bg-overlay);color:var(--ink);border:1px solid var(--line);box-shadow:var(--shadow-dock);font-size:var(--text-body);overflow-wrap:anywhere}
	.asset-menu:popover-open {display:grid;gap:3px}
	.asset-menu input {min-width:0;border:1px solid var(--line);border-radius:var(--radius-md);background:var(--bg-base);color:inherit;padding:6px 7px}
	.sample {width:100%;height:100px;object-fit:contain;background:var(--bg-sunken);border-radius:var(--radius-md)}
</style>
