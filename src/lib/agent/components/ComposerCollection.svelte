<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconAttach, IconArrowUp, IconArrowDown, IconClose, IconFile, IconUndo } from '#lib/icons.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { chatReveal } from '../motion.ts';
	import { prepareImage } from '../images.ts';
	import { editPhoto } from '../photoEditor.svelte.ts';
	import type { ComposerAttachment } from './AttachmentThumb.svelte';
	import type { ComposerSegment } from '../composerDoc.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';

	// Unico modo di mostrare gli allegati di un composer (CMP-032, CMP-091): il
	// badge nel testo, e questa raccolta discreta solo quando non basta.
	let { attachments = $bindable(), segments, onMention, onInsert, onError, getComposerText, canEdit = true } = $props<{
		attachments: ComposerAttachment[];
		/** Documento corrente dell'editor: dice se l'unico allegato ha gia' il suo badge. */
		segments: ComposerSegment[];
		onMention: (text: string) => void;
		onInsert: (id: string | number) => void;
		onError: (reason: string) => void;
		/** Testo corrente del composer: l'editor foto lo usa per evidenziare i richiami. */
		getComposerText?: () => string;
		/** Falso dove l'editor foto non esiste (Studio Remote). */
		canEdit?: boolean;
	}>();
	let expanded = $state(false);
	let removed = $state<{ item: ComposerAttachment; at: number } | null>(null);
	let anchor = $state<HTMLElement | null>(null);
	let selected = $state<ComposerAttachment['id'] | null>(null);
	let popup = $state<HTMLDivElement>();
	let picker = $state<HTMLInputElement>();
	let replacing: ComposerAttachment | undefined;
	// Il badge che apre il popover non e' focusabile: a Esc si deve tornare
	// all'elemento che aveva il fuoco prima dell'apertura (l'editor), non al body.
	let returnFocus: HTMLElement | null = null;
	const current = $derived(attachments.find((a: ComposerAttachment) => a.id === selected));
	const covered = $derived(segments.some((s: ComposerSegment) =>
		(s.t === 'attachment' || s.t === 'attachmentRef') && s.id === attachments[0]?.id));
	const showList = $derived(attachments.length > 1 || (attachments.length === 1 && !covered));

	/**
	 * Mette nel testo il badge di un allegato appena aggiunto. Se riempie un
	 * posto ordinale («la seconda foto»), la raccolta segue quell'ordine.
	 */
	export async function insert(
		editor: { insertAttachment: (id: string | number) => { kind: string; ordinal?: number } } | null | undefined,
		id: ComposerAttachment['id']
	): Promise<void> {
		await tick();
		if (!editor || !attachments.some((a: ComposerAttachment) => a.id === id)) return;
		const result = editor.insertAttachment(id);
		if (result.kind !== 'filled-slot' || result.ordinal === undefined) return;
		const from = attachments.findIndex((a: ComposerAttachment) => a.id === id);
		const to = Math.min(attachments.length - 1, result.ordinal - 1);
		if (from >= 0 && from !== to) move(from, to);
	}

	export function open(id: ComposerAttachment['id'], node: HTMLElement, focusFirst = false) {
		selected = id;
		anchor = node;
		const active = typeof document !== 'undefined' ? document.activeElement : null;
		const editable = node.closest<HTMLElement>('[contenteditable="true"], [contenteditable=""]');
		returnFocus =
			active instanceof HTMLElement && active !== document.body
				? active
				: editable;
		// Un'apertura da tastiera porta subito il fuoco nel popover, cosi' Tab
		// non attraversa i controlli della raccolta prima del menu.
		if (focusFirst) {
			void tick().then(() =>
				popup?.querySelector<HTMLElement>('input, button, select, textarea, [tabindex]:not([tabindex="-1"])')?.focus()
			);
		}
	}
	export function annotate(id: ComposerAttachment['id']): Promise<void> | undefined {
		const item = attachments.find((a: ComposerAttachment) => a.id === id);
		return item && editPhoto(item, updated => update(item, updated), onMention, { getComposerText });
	}
	function close(restoreFocus = false) {
		const target = restoreFocus ? returnFocus : null;
		selected = null;
		anchor = null;
		returnFocus = null;
		if (target && target.isConnected && !popup?.contains(target)) target.focus();
	}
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
			// Il focus torna a chi lo aveva prima del popover: il badge non e'
			// focusabile, quindi `anchor.focus()` lasciava il body attivo (D045).
			if (event.key === 'Escape') {
				event.stopPropagation();
				close(true);
			}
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
		const next = attachments.slice();
		next.splice(removed.at, 0, removed.item);
		// Riassegnare l'array: il figlio bindable notifica il genitore solo con
		// una nuova identita', non con mutazioni sul posto (badge e wire testo).
		attachments = next;
		removed = null;
	}
	function update(original: ComposerAttachment, replacement: ComposerAttachment) {
		const i = attachments.indexOf(original);
		if (i < 0) return;
		attachments = attachments.map((item: ComposerAttachment, index: number) =>
			index === i ? { ...replacement, id: original.id } : item
		);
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
		{#if showList}<button type="button" class="collection-toggle" aria-expanded={expanded} title={m.cmp_collection({count:attachments.length})} onclick={() => expanded = !expanded}><IconAttach />{m.cmp_collection({count:attachments.length})}</button>{/if}
		{#if removed}<button type="button" class="collection-toggle" title={`${m.context_menu_item_undo()} · ${removed.item.name}`} onclick={undo}><IconUndo />{m.context_menu_item_undo()} · {removed.item.name}</button>{/if}
	</div>
	{#if expanded && showList}
		<div class="collection" transition:chatReveal={{duration:170,distance:3}}>
			{#each attachments as item, i (item.id)}
				<div class="asset">
					<button class="asset-name" type="button" title={item.name} onclick={e => open(item.id,e.currentTarget,e.detail === 0)}>{#if item.url && item.kind === 'image'}<img src={item.url} alt="" />{:else}<IconFile />{/if}<span>{item.name}</span></button>
					<Tooltip text={m.cmp_up()} placement="top" offset={6}>
						<button class="composer-icon-btn" type="button" disabled={!i} aria-label={m.cmp_up()} onclick={() => move(i,i-1)}><IconArrowUp /></button>
					</Tooltip>
					<Tooltip text={m.cmp_down()} placement="top" offset={6}>
						<button class="composer-icon-btn" type="button" disabled={i === attachments.length-1} aria-label={m.cmp_down()} onclick={() => move(i,i+1)}><IconArrowDown /></button>
					</Tooltip>
					<Tooltip text={m.chat_v2_composer_remove_attachment({ name: item.name })} placement="top" offset={6}>
						<button class="composer-icon-btn" type="button" aria-label={m.chat_v2_composer_remove_attachment({name:item.name})} onclick={() => remove(item)}><IconClose /></button>
					</Tooltip>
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
			<input
				aria-label={m.cmp_name()}
				value={item.name}
				onchange={(e) => {
					// Un nome svuotato torna a mostrare quello conservato, invece
					// di restare vuoto fino alla riapertura del popover (D097).
					const next = e.currentTarget.value.trim() || item.name;
					e.currentTarget.value = next;
					if (next !== item.name) update(item, { ...item, name: next });
				}}
			/>
			<button type="button" onclick={() => {close();editPhoto(item, updated => update(item,updated),onMention,{getComposerText})}}>{m.cmp_edit_image()}</button>
			<button type="button" onclick={() => {replacing = item; close(); picker?.click()}}>{m.cmp_replace()}</button>
		{:else}<span>{item.name}</span>{/if}
		<button type="button" onclick={() => {close(); void tick().then(() => onInsert(item.id))}}>{m.cmp_mention()}</button>
		<button type="button" onclick={() => remove(item)}>{m.chat_v2_queue_remove()}</button>
	</div>
{/if}

<style>
	.summary,.asset,.asset-name,.collection-toggle { display:flex; align-items:center; gap:5px; min-width:0 }
	.summary {padding:8px var(--composer-gutter, 14px) 0;--icon-size:13px}
	.asset-name,.collection-toggle,.asset-menu button {border:none; background:none;color:var(--ink-muted);cursor:pointer;font:inherit; border-radius:var(--radius-md);padding:4px 7px;text-align:left;transition:background var(--dur-fast) var(--ease-out)}
	.collection-toggle {font-size:var(--text-label);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
	.asset-name:hover,.collection-toggle:hover,.asset-menu button:hover {background:var(--bg-hover);color:var(--ink)}
	.collection {max-height: min(170px,24vh);overflow:auto;padding:5px var(--composer-gutter, 14px)}
	.asset :global(.tooltip-wrapper) {flex:none}
	.asset-name {flex:1;font-size:var(--text-label)}
	.asset-name span {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
	.asset-name img {width:23px;height:23px;border-radius:50%;object-fit:cover}
	.asset-menu {margin:0;inset:auto;position:fixed;overflow:auto;max-width:min(240px,92vw);width:220px;border-radius:var(--radius-xl);padding:7px;background:var(--bg-overlay);color:var(--ink);border:1px solid var(--line);box-shadow:var(--shadow-dock);font-size:var(--text-body);overflow-wrap:anywhere}
	.asset-menu:popover-open {display:grid;gap:3px}
	.asset-menu input {min-width:0;border:1px solid var(--line);border-radius:var(--radius-md);background:var(--bg-base);color:inherit;padding:6px 7px;font:inherit}
	.sample {width:100%;height:100px;object-fit:contain;background:var(--bg-sunken);border-radius:var(--radius-md)}
</style>
