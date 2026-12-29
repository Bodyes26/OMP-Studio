//! Modulo puro per la gestione del documento dell'editor chat v2 (C19).
//! Gestisce i segmenti di testo e badge (@file, /comando e, nel companion,
//! #progetto e !ruolo), i riferimenti ad allegati e le citazioni, la
//! serializzazione verso il protocollo wire, il parsing da testo semplice
//! (set_editor_text, bozze e riferimenti @ref:) e la creazione dei badge DOM.

import { formatFileMention, findFileMentions } from './fileMentionSyntax.ts';
import { findReferences } from './referenceSyntax.ts';
import type { ReferenceKind } from './referenceSyntax.ts';
import {
	attachmentDisplayName,
	attachmentThumbnailSrc,
	ordinalFromLabel,
	quoteToWireText,
	replaceOrdinalInLabel,
	sameAttachmentId,
	type InlineAttachment
} from './composerInline.ts';

export type { ReferenceKind };
export type ComposerAttachmentLike = InlineAttachment;

export type ComposerSegment =
	| { t: 'text'; s: string }
	| { t: 'file'; path: string }
	| { t: 'cmd'; name: string }
	| { t: 'project'; name: string; label?: string; hue?: number }
	| { t: 'role'; value: string; label?: string; hue?: number }
	| { t: 'attachment'; id: string | number; label?: string }
	| {
			t: 'attachmentRef';
			mode: 'ordinal' | 'name';
			label: string;
			id?: string | number;
			/** Ordinale 1-based del posto tratteggiato o dell'ordinale esplicito. */
			slot?: number;
	  }
	| { t: 'reference'; label: string; text: string; kind?: ReferenceKind; locator?: string }
	| { t: 'quote'; s: string; block: boolean };

export const NBSP = '\u00A0';

/** Caratteri che aprono una palette: `@` file e `/` comandi ovunque; `#`
 *  progetto e `!` ruolo/modello solo dove l'editor li abilita (companion). */
export type ComposerTriggerKind = '@' | '/' | '#' | '!';

export interface ComposerTrigger {
	kind: ComposerTriggerKind;
	query: string;
	node: Text;
	start: number;
	caretRect: { left: number; top: number };
}

/** Scrive l'identita' (stringa o numero) di un allegato nel dataset del badge. */
export function writeBadgeId(el: HTMLElement, id: string | number): void {
	el.dataset.id = String(id);
	if (typeof id === 'number') el.dataset.idType = 'number';
	else el.removeAttribute('data-id-type');
}

/** Legge l'identita' di un allegato dal dataset del badge, preservandone il tipo. */
export function readBadgeId(el: HTMLElement): string | number | undefined {
	const raw = el.dataset.id;
	if (raw === undefined) return undefined;
	if (el.dataset.idType === 'number') {
		const value = Number(raw);
		return Number.isFinite(value) ? value : raw;
	}
	return raw;
}

function badgeNameSpan(el: HTMLElement): HTMLElement | null {
	const children = el.children;
	for (let i = 0; i < children.length; i++) {
		const child = children[i];
		if (child.classList?.contains('chat-badge-name')) return child as HTMLElement;
	}
	return null;
}

function badgeThumbSpan(el: HTMLElement): HTMLElement | null {
	const children = el.children;
	for (let i = 0; i < children.length; i++) {
		const child = children[i];
		if (child.classList?.contains('chat-badge-thumb')) return child as HTMLElement;
	}
	return null;
}

const FILE_ICON =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="chat-badge-glyph" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';
const IMAGE_ICON =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="chat-badge-glyph" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>';
const PLUS_ICON =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="chat-badge-glyph" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
const AT_ICON =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="chat-badge-glyph" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/></svg>';
const QUOTE_ICON =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="chat-badge-glyph" aria-hidden="true"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/></svg>';

function setThumbVisual(thumb: HTMLElement, attachment: InlineAttachment | undefined, plus = false): void {
	const src = attachmentThumbnailSrc(attachment);
	if (attachment && src) {
		let img = thumb.querySelector('img');
		if (!img) {
			thumb.innerHTML = '';
			img = document.createElement('img');
			img.alt = '';
			thumb.appendChild(img);
		}
		if (img.getAttribute('src') !== src) img.setAttribute('src', src);
		delete thumb.dataset.icon;
		return;
	}
	const html = plus ? PLUS_ICON : attachment?.kind === 'image' ? IMAGE_ICON : attachment ? FILE_ICON : plus ? PLUS_ICON : FILE_ICON;
	if (thumb.dataset.icon !== html) {
		thumb.innerHTML = html;
		thumb.dataset.icon = html;
	}
}

/**
 * Serializza l'albero DOM di contenteditable in un array compatto di segmenti.
 */
export function serializeEditorDom(ed: HTMLElement): ComposerSegment[] {
	const out: ComposerSegment[] = [];

	const appendText = (str: string) => {
		if (!str) return;
		const last = out[out.length - 1];
		if (last && last.t === 'text') {
			last.s += str;
		} else {
			out.push({ t: 'text', s: str });
		}
	};

	const walk = (node: Node) => {
		let skipNextBr = false;
		for (const child of Array.from(node.childNodes)) {
			if (skipNextBr) {
				skipNextBr = false;
				if (child instanceof HTMLElement && child.tagName === 'BR') continue;
			}
			if (child.nodeType === Node.TEXT_NODE) {
				const raw = child.textContent ?? '';
				appendText(raw.replaceAll(NBSP, ' '));
			} else if (child instanceof HTMLElement) {
				const kind = child.dataset.kind;
				if (kind === 'file') {
					const path = child.dataset.value ?? '';
					out.push({ t: 'file', path });
				} else if (kind === 'cmd') {
					const name = child.dataset.value ?? '';
					out.push({ t: 'cmd', name });
				} else if (kind === 'project' || kind === 'role') {
					const value = child.dataset.value ?? '';
					const label = child.dataset.label;
					const hue = child.dataset.hue ? Number(child.dataset.hue) : undefined;
					out.push(
						kind === 'project'
							? { t: 'project', name: value, ...(label ? { label } : {}), ...(hue !== undefined ? { hue } : {}) }
							: { t: 'role', value, ...(label ? { label } : {}), ...(hue !== undefined ? { hue } : {}) }
					);
				} else if (kind === 'attachment') {
					const id = readBadgeId(child);
					if (id !== undefined) {
						const label = child.dataset.label ?? child.textContent ?? '';
						out.push({ t: 'attachment', id, ...(label ? { label } : {}) });
					}
				} else if (kind === 'attachmentRef') {
					const id = readBadgeId(child);
					const slot = child.dataset.slot ? Number(child.dataset.slot) : undefined;
					const label = child.dataset.label ?? child.textContent ?? '';
					const mode = child.dataset.mode === 'name' ? 'name' : 'ordinal';
					out.push({
						t: 'attachmentRef',
						mode,
						label,
						...(id !== undefined ? { id } : {}),
						...(slot !== undefined && Number.isFinite(slot) ? { slot } : {})
					});
				} else if (kind === 'reference') {
					const label = child.dataset.label ?? child.textContent ?? '';
					const text = child.dataset.text ?? label;
					const refKind = child.dataset.refKind as ReferenceKind | undefined;
					const locator = child.dataset.refLocator;
					out.push({
						t: 'reference',
						label,
						text,
						...(refKind ? { kind: refKind } : {}),
						...(locator ? { locator } : {})
					});
				} else if (kind === 'quote') {
					const block = child.dataset.block === 'true';
					out.push({ t: 'quote', s: child.dataset.text ?? child.textContent ?? '', block });
					if (block) skipNextBr = true;
				} else if (child.tagName === 'BR') {
					appendText('\n');
				} else if (child.tagName === 'DIV' || child.tagName === 'P') {
					if (out.length > 0) {
						appendText('\n');
					}
					walk(child);
				} else {
					walk(child);
				}
			}
		}
	};

	walk(ed);

	// Pulizia spazi esterni
	const first = out[0];
	const last = out[out.length - 1];
	if (first && first.t === 'text') {
		first.s = first.s.trimStart();
	}
	if (last && last.t === 'text') {
		last.s = last.s.trimEnd();
	}

	return out.filter((seg) => seg.t !== 'text' || seg.s.length > 0);
}

/**
 * Converte i segmenti dell'editor in testo wire per omp:
 * - `@file` formattato con formatFileMention (virgolette con spazi: @"path con spazi")
 * - `/comando` normale -> `/name`
 * - `/skill` -> `/skill:name`
 * - allegati e riferimenti: la label corrente (parole scritte o nome aggiornato)
 * - riferimenti @ref: il testo canonico
 * - citazioni: «breve» in linea, blockquote `> ` per le lunghe
 */
export function segmentsToWireText(
	segs: ComposerSegment[],
	isSkill?: (name: string) => boolean,
	onAttachment?: (id: string | number, start: number, end: number) => void
): string {
	let result = '';

	for (let i = 0; i < segs.length; i++) {
		const seg = segs[i];
		const prev = segs[i - 1];

		if (seg.t === 'text') {
			result += seg.s;
		} else if (seg.t === 'file') {
			const formatted = formatFileMention(seg.path);
			// Se il segmento precedente era un file o un comando, o se il testo precedente
			// non termina con spazio, assicuriamo la spaziatura per il parser wire.
			if (prev && (prev.t === 'file' || prev.t === 'cmd')) {
				if (!result.endsWith(' ') && !result.endsWith('\n')) {
					result += ' ';
				}
			} else if (result.length > 0 && !/\s$/.test(result)) {
				result += ' ';
			}
			result += formatted;
		} else if (seg.t === 'cmd') {
			const clean = seg.name.replace(/^skill:/, '');
			const isSkillCmd = seg.name.startsWith('skill:') || (isSkill ? isSkill(clean) : false);
			const cmdWire = isSkillCmd ? `/skill:${clean}` : `/${clean}`;
			if (result.length > 0 && !/\s$/.test(result)) {
				result += ' ';
			}
			result += cmdWire;
		} else if (seg.t === 'attachment' || seg.t === 'attachmentRef') {
			const start = result.length;
			result += seg.label ?? String(seg.id);
			if (seg.id !== undefined) onAttachment?.(seg.id, start, result.length);
		} else if (seg.t === 'reference') {
			result += seg.text;
		} else if (seg.t === 'quote') {
			if (seg.block) {
				if (result.length > 0 && !result.endsWith('\n')) result += '\n';
				result += quoteToWireText(seg.s, true);
				const next = segs[i + 1];
				if (next && !(next.t === 'text' && next.s.startsWith('\n'))) result += '\n';
			} else {
				result += quoteToWireText(seg.s, false);
			}
		} else {
			// #progetto e !ruolo: la sintassi che il parser del companion
			// (quickTaskLocal) riconosce nel testo semplice.
			if (result.length > 0 && !/\s$/.test(result)) {
				result += ' ';
			}
			result += seg.t === 'project' ? `#${seg.name}` : `!${seg.value}`;
		}
	}

	return result;
}

/**
 * Analizza testo semplice (es. da `set_editor_text` o bozza salvata) ricostruendo i segmenti:
 * - Comando slash iniziale (/cmd o /skill:name)
 * - Riferimenti canonici @ref:<tipo>:<locator> (prima delle menzioni @file)
 * - Menzioni file (@percorso o @"percorso con spazi")
 * - Testo circostante
 */
export function parsePlainTextToSegments(
	text: string,
	isSkillName?: (name: string) => boolean
): ComposerSegment[] {
	if (!text) return [];

	const segs: ComposerSegment[] = [];

	// 1. Controlla se il testo inizia con un comando slash
	const slashMatch = text.match(/^[\s\u00A0]*\/([a-zA-Z0-9_:-]+)/);
	let remainingText = text;

	if (slashMatch) {
		const rawCmd = slashMatch[1];
		const isSkill = rawCmd.startsWith('skill:') || (isSkillName ? isSkillName(rawCmd) : false);
		const cleanName = rawCmd.replace(/^skill:/, '');
		const nameToStore = isSkill ? cleanName : rawCmd;

		segs.push({ t: 'cmd', name: nameToStore });
		remainingText = text.slice(slashMatch[0].length);
	}

	if (!remainingText) return segs;

	// 2. Trova riferimenti canonici e menzioni file nel testo rimanente.
	//    Un @ref:... contiene a volte / o estensioni: non deve passare per file.
	const references = findReferences(remainingText);
	const fileMentions = findFileMentions(remainingText).filter(
		(mention) => !references.some((ref) => mention.start < ref.end && mention.end > ref.start)
	);
	const spans: Array<{ start: number; end: number; seg: ComposerSegment }> = [];
	for (const ref of references) {
		spans.push({
			start: ref.start,
			end: ref.end,
			seg: {
				t: 'reference',
				label: ref.locator || ref.raw,
				text: ref.raw,
				kind: ref.kind,
				locator: ref.locator
			}
		});
	}
	for (const mention of fileMentions) {
		spans.push({ start: mention.start, end: mention.end, seg: { t: 'file', path: mention.path } });
	}
	spans.sort((left, right) => left.start - right.start);

	let lastIndex = 0;
	for (const span of spans) {
		if (span.start > lastIndex) {
			const slice = remainingText.slice(lastIndex, span.start).replaceAll(NBSP, ' ');
			if (slice) {
				segs.push({ t: 'text', s: slice });
			}
		}
		segs.push(span.seg);
		lastIndex = span.end;
	}

	if (lastIndex < remainingText.length) {
		const tail = remainingText.slice(lastIndex).replaceAll(NBSP, ' ');
		if (tail) {
			segs.push({ t: 'text', s: tail });
		}
	}

	// Unione segmenti testo adiacenti e pulizia
	const merged: ComposerSegment[] = [];
	for (const s of segs) {
		const prev = merged[merged.length - 1];
		if (prev && prev.t === 'text' && s.t === 'text') {
			prev.s += s.s;
		} else {
			merged.push(s);
		}
	}

	return merged;
}

/** Nome mostrato dal badge di una menzione: l'ultimo segmento del percorso. */
export function fileBadgeLabel(path: string): string {
	const parts = path.split(/[\\/]+/).filter(Boolean);
	return parts.at(-1) ?? path;
}

/**
 * Crea l'elemento DOM badge per una menzione file.
 */
export function createFileBadgeElement(path: string): HTMLElement {
	const el = document.createElement('span');
	el.contentEditable = 'false';
	el.dataset.kind = 'file';
	el.dataset.value = path;
	el.className = 'chat-badge chat-badge--file';
	el.title = path;

	// Icona SVG file identica ai componenti transcript
	el.innerHTML = FILE_ICON;

	const nameSpan = document.createElement('span');
	nameSpan.className = 'chat-badge-name';
	// Anche `\`: i percorsi trascinati da Windows arrivano con i separatori
	// nativi, e il badge deve mostrare il nome, non l'intero percorso.
	nameSpan.textContent = fileBadgeLabel(path);
	el.appendChild(nameSpan);

	return el;
}

/**
 * Crea l'elemento DOM badge per un comando slash.
 */
export function createCommandBadgeElement(name: string): HTMLElement {
	const el = document.createElement('span');
	el.contentEditable = 'false';
	el.dataset.kind = 'cmd';
	el.dataset.value = name;
	el.className = 'chat-badge chat-badge--cmd';

	const nameSpan = document.createElement('span');
	nameSpan.className = 'chat-badge-name';
	nameSpan.textContent = `/${name}`;
	el.appendChild(nameSpan);

	return el;
}

/**
 * Badge `#progetto` del companion: pallino nella tinta del progetto (punto
 * d'identita', D1) e nome leggibile; il valore resta il nome del progetto.
 */
export function createProjectBadgeElement(name: string, label: string, hue: number): HTMLElement {
	const el = document.createElement('span');
	el.contentEditable = 'false';
	el.dataset.kind = 'project';
	el.dataset.value = name;
	el.dataset.label = label;
	el.dataset.hue = String(hue);
	el.className = 'chat-badge chat-badge--project';
	el.style.setProperty('--badge-h', String(hue));

	const dot = document.createElement('span');
	dot.className = 'chat-badge-dot';
	el.appendChild(dot);

	const nameSpan = document.createElement('span');
	nameSpan.className = 'chat-badge-name';
	nameSpan.textContent = label;
	el.appendChild(nameSpan);

	return el;
}

/**
 * Badge `!ruolo` o `!modello` del companion. Un ruolo con tinta ha il pallino
 * della rampa dei ruoli, `default` il pallino `--brand-ink`; un modello non e'
 * un'identita' e resta senza pallino.
 */
export function createRoleBadgeElement(value: string, label: string, hue?: number): HTMLElement {
	const el = document.createElement('span');
	el.contentEditable = 'false';
	el.dataset.kind = 'role';
	el.dataset.value = value;
	el.dataset.label = label;
	el.className = 'chat-badge chat-badge--role';

	if (hue !== undefined || value === 'default') {
		const dot = document.createElement('span');
		dot.className = 'chat-badge-dot';
		if (hue !== undefined) {
			el.dataset.hue = String(hue);
			el.style.setProperty('--badge-h', String(hue));
		} else {
			dot.className += ' is-default';
		}
		el.appendChild(dot);
	}

	const nameSpan = document.createElement('span');
	nameSpan.className = 'chat-badge-name';
	nameSpan.textContent = label;
	el.appendChild(nameSpan);

	return el;
}

/**
 * Badge inline di un allegato incollato: miniatura (se immagine) e nome.
 * L'identita' resta l'id dell'allegato, non la posizione nel testo.
 */
export function createAttachmentBadgeElement(
	id: string | number,
	attachment?: ComposerAttachmentLike,
	fallbackLabel?: string
): HTMLElement {
	const el = document.createElement('span');
	el.contentEditable = 'false';
	el.draggable = true;
	el.dataset.kind = 'attachment';
	writeBadgeId(el, id);
	el.className = 'chat-badge chat-badge--attachment';
	const label = attachmentDisplayName(attachment, fallbackLabel ?? '');
	el.dataset.label = label;
	el.title = label;

	const thumb = document.createElement('span');
	thumb.className = 'chat-badge-thumb';
	thumb.setAttribute('aria-hidden', 'true');
	const src = attachmentThumbnailSrc(attachment);
	if (src) {
		const img = document.createElement('img');
		img.alt = '';
		img.src = src;
		thumb.appendChild(img);
	} else {
		thumb.innerHTML = attachment?.kind === 'image' ? IMAGE_ICON : FILE_ICON;
	}
	el.appendChild(thumb);

	const nameSpan = document.createElement('span');
	nameSpan.className = 'chat-badge-name';
	nameSpan.textContent = label;
	el.appendChild(nameSpan);

	return el;
}

export interface AttachmentRefCreateOptions {
	mode: 'ordinal' | 'name';
	label: string;
	id?: string | number;
	/** Ordinale esplicito 1-based (posto tratteggiato o prenotazione). */
	slot?: number;
	attachment?: ComposerAttachmentLike;
	ordinal?: number;
}

/**
 * Badge di riferimento a un allegato: miniatura + parole scritte o nome.
 * Senza id e con slot e' un posto ordinale tratteggiato da riempire.
 */
export function createAttachmentRefElement(options: AttachmentRefCreateOptions): HTMLElement {
	const el = document.createElement('span');
	el.contentEditable = 'false';
	el.draggable = true;
	el.dataset.kind = 'attachmentRef';
	el.dataset.mode = options.mode;
	el.dataset.label = options.label;
	el.title = options.label;
	el.className = 'chat-badge chat-badge--ref';

	const unresolved = options.id === undefined;
	if (options.id !== undefined) {
		writeBadgeId(el, options.id);
		if (options.attachment?.name) el.dataset.boundName = options.attachment.name.trim();
	} else {
		el.dataset.unresolved = 'true';
		el.classList.add('is-unresolved');
	}
	if (options.slot !== undefined) el.dataset.slot = String(options.slot);
	const ordinal = options.ordinal ?? options.slot ?? ordinalFromLabel(options.label) ?? 1;
	el.dataset.ordinal = String(ordinal);

	const thumb = document.createElement('span');
	thumb.className = 'chat-badge-thumb';
	thumb.setAttribute('aria-hidden', 'true');
	if (unresolved) {
		thumb.classList.add('chat-badge-thumb--add');
		thumb.innerHTML = PLUS_ICON;
	} else {
		const src = attachmentThumbnailSrc(options.attachment);
		if (src) {
			const img = document.createElement('img');
			img.alt = '';
			img.src = src;
			thumb.appendChild(img);
		} else {
			thumb.innerHTML = options.attachment ? FILE_ICON : PLUS_ICON;
		}
	}
	el.appendChild(thumb);

	const nameSpan = document.createElement('span');
	nameSpan.className = 'chat-badge-name';
	nameSpan.textContent = options.label;
	el.appendChild(nameSpan);

	return el;
}

/** Pulisce e aggiorna l'aspetto di un badge allegato diretto. */
export function refreshAttachmentBadgeElement(
	el: HTMLElement,
	attachment: ComposerAttachmentLike | undefined
): void {
	const nameSpan = badgeNameSpan(el);
	const thumb = badgeThumbSpan(el);
	const fallback = el.dataset.label ?? '';
	if (attachment) {
		el.removeAttribute('data-missing');
		el.removeAttribute('data-pending');
		el.classList.remove('is-missing', 'is-pending');
		const label = attachmentDisplayName(attachment, fallback);
		el.dataset.label = label;
		el.title = label;
		if (nameSpan) nameSpan.textContent = label;
		if (thumb) setThumbVisual(thumb, attachment, false);
		return;
	}
	if (el.dataset.pending === 'true') {
		if (thumb) setThumbVisual(thumb, undefined, true);
		return;
	}
	el.dataset.missing = 'true';
	el.classList.add('is-missing');
	if (nameSpan && !nameSpan.textContent) nameSpan.textContent = fallback;
	if (thumb) setThumbVisual(thumb, undefined, true);
}

/**
 * Aggiorna un riferimento in base all'ordine e ai nomi correnti degli
 * allegati: gli ordinali seguono la foto, i nomi seguono la rinomina, gli
 * allegati spariti restano segnalati in attesa di un annullamento.
 */
export function refreshAttachmentRefBadgeElement(
	el: HTMLElement,
	list: readonly ComposerAttachmentLike[]
): void {
	const nameSpan = badgeNameSpan(el);
	const thumb = badgeThumbSpan(el);
	const mode = el.dataset.mode === 'name' ? 'name' : 'ordinal';
	const id = readBadgeId(el);
	const slot = el.dataset.slot ? Number(el.dataset.slot) : undefined;
	let label = el.dataset.label ?? nameSpan?.textContent ?? '';

	if (id === undefined) {
		const ordinal = slot && Number.isFinite(slot) ? slot : (ordinalFromLabel(label) ?? 1);
		el.removeAttribute('data-missing');
		el.dataset.unresolved = 'true';
		el.dataset.ordinal = String(ordinal);
		el.classList.add('is-unresolved');
		el.classList.remove('is-missing');
		el.dataset.label = label;
		if (nameSpan) nameSpan.textContent = label;
		if (thumb) {
			thumb.classList.add('chat-badge-thumb--add');
			setThumbVisual(thumb, undefined, true);
		}
		return;
	}

	el.removeAttribute('data-unresolved');
	el.classList.remove('is-unresolved');
	const index = list.findIndex((item) => sameAttachmentId(item.id, id));
	const attachment = index >= 0 ? list[index] : undefined;

	if (!attachment) {
		if (el.dataset.pending === 'true') {
			el.classList.add('is-pending');
			return;
		}
		el.dataset.missing = 'true';
		el.classList.add('is-missing');
		el.dataset.label = label;
		if (nameSpan) nameSpan.textContent = label;
		if (thumb) {
			thumb.classList.remove('chat-badge-thumb--add');
			setThumbVisual(thumb, undefined, true);
		}
		return;
	}

	el.removeAttribute('data-missing');
	el.removeAttribute('data-pending');
	el.classList.remove('is-missing', 'is-pending');
	let ordinal = index + 1;
	if (slot !== undefined && Number.isFinite(slot) && slot > 0) {
		if (ordinal === slot) {
			// L'array ha raggiunto l'ordine del posto esplicito: da qui il
			// riferimento segue di nuovo la posizione della foto.
			el.removeAttribute('data-slot');
		} else {
			// Posto scelto prima delle foto: conserva l'ordinale assegnato
			// finche' l'ordine dell'array non coincide (nessuno scambio).
			ordinal = slot;
		}
	}
	if (mode === 'ordinal') {
		label = replaceOrdinalInLabel(label, ordinal);
	} else {
		const currentName = attachment.name?.trim() ?? '';
		const bound = el.dataset.boundName;
		if (currentName && bound !== currentName) {
			if (bound !== undefined || !label.trim()) {
				label = currentName;
			}
			el.dataset.boundName = currentName;
		} else if (!bound && currentName) {
			el.dataset.boundName = currentName;
		}
	}
	el.dataset.label = label;
	el.dataset.ordinal = String(ordinal);
	if (nameSpan) nameSpan.textContent = label;
	if (thumb) {
		thumb.classList.remove('chat-badge-thumb--add');
		setThumbVisual(thumb, attachment, false);
	}
}

/** Badge di riferimento generico: label leggibile, testo wire canonico. */
export function createReferenceBadgeElement(
	label: string,
	text: string,
	kind?: ReferenceKind,
	locator?: string
): HTMLElement {
	const el = document.createElement('span');
	el.contentEditable = 'false';
	el.draggable = true;
	el.dataset.kind = 'reference';
	const visible = label.trim() || text;
	el.dataset.label = visible;
	el.dataset.text = text;
	if (kind) el.dataset.refKind = kind;
	if (locator) el.dataset.refLocator = locator;
	el.className = 'chat-badge chat-badge--ref chat-badge--reference';
	el.title = visible;

	const icon = document.createElement('span');
	icon.className = 'chat-badge-glyph';
	icon.setAttribute('aria-hidden', 'true');
	icon.innerHTML = AT_ICON;
	el.appendChild(icon);

	const nameSpan = document.createElement('span');
	nameSpan.className = 'chat-badge-name';
	nameSpan.textContent = visible;
	el.appendChild(nameSpan);

	return el;
}

/** Citazione breve in linea, con icona e stile a pillola. */
export function createInlineQuoteElement(text: string): HTMLElement {
	const el = document.createElement('span');
	el.contentEditable = 'false';
	el.draggable = true;
	el.dataset.kind = 'quote';
	el.dataset.block = 'false';
	el.dataset.text = text;
	el.className = 'chat-badge chat-badge--quote';
	el.title = text;

	el.innerHTML = QUOTE_ICON;
	const nameSpan = document.createElement('span');
	nameSpan.className = 'chat-badge-name';
	nameSpan.textContent = text;
	el.appendChild(nameSpan);
	return el;
}

/**
 * Citazione lunga o su piu' righe: blocco piu' piccolo, sopra il commento,
 * limitato a due righe finche' non lo si espande con un clic.
 */
export function createQuoteBlockElement(text: string): HTMLElement {
	const el = document.createElement('div');
	el.contentEditable = 'false';
	el.dataset.kind = 'quote';
	el.dataset.block = 'true';
	el.dataset.text = text;
	el.className = 'composer-quote-block';
	el.setAttribute('role', 'button');
	el.setAttribute('aria-expanded', 'false');
	el.tabIndex = -1;
	el.title = text;

	const body = document.createElement('div');
	body.className = 'composer-quote-text';
	body.textContent = text;
	el.appendChild(body);
	return el;
}

export function createQuoteElementForText(text: string, block: boolean): HTMLElement {
	return block ? createQuoteBlockElement(text) : createInlineQuoteElement(text);
}

/** Aggiorna data-overflow del blocco citazione quando e' compresso. */
export function measureQuoteBlockOverflow(el: HTMLElement): void {
	if (el.dataset.expanded === 'true') return;
	const body = el.querySelector<HTMLElement>('.composer-quote-text');
	if (!body) return;
	el.dataset.overflow = body.scrollHeight > body.clientHeight + 1 ? 'true' : 'false';
}

function createBadgeElement(seg: Exclude<ComposerSegment, { t: 'text' }>): HTMLElement {
	switch (seg.t) {
		case 'file':
			return createFileBadgeElement(seg.path);
		case 'cmd':
			return createCommandBadgeElement(seg.name);
		case 'project':
			return createProjectBadgeElement(seg.name, seg.label ?? seg.name, seg.hue ?? 260);
		case 'role':
			return createRoleBadgeElement(seg.value, seg.label ?? seg.value, seg.hue);
		case 'attachment':
			return createAttachmentBadgeElement(seg.id, undefined, seg.label);
		case 'attachmentRef':
			return createAttachmentRefElement({
				mode: seg.mode,
				label: seg.label,
				id: seg.id,
				slot: seg.slot,
				ordinal: seg.mode === 'ordinal' ? (seg.slot ?? ordinalFromLabel(seg.label) ?? undefined) : undefined
			});
		case 'reference':
			return createReferenceBadgeElement(seg.label, seg.text, seg.kind, seg.locator);
		case 'quote':
			return createQuoteElementForText(seg.s, seg.block);
	}
}

/**
 * Frammento da incollare: i ritorni a capo diventano `<br>` (il contenteditable
 * non conserva `\n` dentro `insertHTML`) e ogni badge e' lo stesso span del
 * documento. Uno spazio dopo l'ultimo badge da' un posto al cursore.
 */
export function fillPasteFragment(segs: ComposerSegment[], parent: HTMLElement): void {
	for (let i = 0; i < segs.length; i++) {
		const seg = segs[i];
		if (seg.t === 'text') {
			const parts = seg.s.split('\n');
			for (let p = 0; p < parts.length; p++) {
				if (p > 0) parent.appendChild(document.createElement('br'));
				if (parts[p]) parent.appendChild(document.createTextNode(parts[p]));
			}
			continue;
		}
		if (seg.t === 'quote' && seg.block) {
			parent.appendChild(createQuoteBlockElement(seg.s));
			parent.appendChild(document.createElement('br'));
			continue;
		}
		parent.appendChild(createBadgeElement(seg));
		const next = segs[i + 1];
		// Spazio normale (non NBSP): fra piu' badge serve un punto di a capo
		// reale, altrimenti in colonna stretta la riga sborda e viene tagliata.
		if (!next || next.t !== 'text') parent.appendChild(document.createTextNode(' '));
	}
}

/**
 * Inserisce i segmenti nel container DOM dell'editor.
 */
export function renderSegmentsToDom(segs: ComposerSegment[], ed: HTMLElement): void {
	ed.innerHTML = '';
	for (let i = 0; i < segs.length; i++) {
		const seg = segs[i];
		if (seg.t === 'text') {
			ed.appendChild(document.createTextNode(seg.s));
			continue;
		}
		if (seg.t === 'quote' && seg.block) {
			ed.appendChild(createQuoteBlockElement(seg.s));
			const next = segs[i + 1];
			if (!next || !(next.t === 'text' && next.s.startsWith('\n'))) {
				ed.appendChild(document.createElement('br'));
			}
			continue;
		}
		ed.appendChild(createBadgeElement(seg));
		// Se il badge e' l'ultimo nodo o e' seguito da un altro badge, serve uno
		// spazio perche' il caret abbia dove posarsi; lo spazio normale (non
		// NBSP) permette anche l'a capo fra piu' allegati in colonna stretta.
		const next = segs[i + 1];
		if (!next || next.t !== 'text') {
			ed.appendChild(document.createTextNode(' '));
		}
	}
}
