// Misura di cosa sopravvive al giro HTML -> PaperDocument -> HTML.
//
// Serve alla prova tecnica di Studio Design (SD-002): i prototipi di Studio
// sono pagine HTML con stili in fogli <style>, stati CSS e script, mentre il
// nucleo di OpenPaper tiene solo livelli con stili in linea. Il censimento
// conta, prima e dopo, le cose che l'utente vede o usa.
import { parseDocument } from 'htmlparser2';
import type { ChildNode, Element } from 'domhandler';
import { newDesign, importPrototype } from './document.ts';
import { nodesToHtml, readerOf } from './core.ts';

/** Tag di struttura del documento: non sono elementi visibili. */
const DOCUMENT_TAGS = new Set(['html', 'head', 'body', 'meta', 'title', 'link', 'base', 'style', 'script', 'template', 'noscript']);
/** Elementi con cui si interagisce senza script. */
const CONTROL_TAGS = new Set(['button', 'input', 'textarea', 'select', 'option', 'dialog', 'details', 'summary', 'label', 'form']);
const STATE_ATTRS = /^aria-(pressed|expanded|current|checked|selected|disabled)$/;
const STATE_PSEUDO = /:(hover|focus|focus-visible|focus-within|active|checked|disabled|placeholder-shown|target)\b|::placeholder/;
const PSEUDO_ELEMENT = /::?(before|after)\b/;

export interface HtmlCensus {
	/** Elementi visibili (SVG contato come uno: diventa un solo livello). */
	elements: number;
	byTag: Record<string, number>;
	/** Testi non vuoti, spazi compattati. */
	texts: string[];
	scripts: number;
	scriptBytes: number;
	/** Attributi `on*` (gestori in linea). */
	inlineHandlers: number;
	/** Elementi con attributi `data-*`: agganci degli script. */
	dataHooks: number;
	/** Controlli nativi (button, input, textarea, select, dialog, details, label, form, a[href]). */
	controls: number;
	/** Attributi di stato ARIA (pressed, expanded, current...). */
	ariaStates: number;
	/** Elementi con `class`. */
	classed: number;
	css: {
		rules: number;
		/** Regole con stati (:hover, :focus...). */
		stateRules: number;
		/** Regole con ::before / ::after. */
		pseudoElementRules: number;
		/** @media, @supports, @container. */
		conditionalBlocks: number;
		keyframes: number;
		/** Dichiarazioni di proprieta' personalizzate (token). */
		customProperties: number;
		/** Usi di var(--...), nei fogli e negli stili in linea. */
		varUses: number;
		/** Dichiarazioni transition, nei fogli e negli stili in linea. */
		transitions: number;
	};
}

function collapse(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

function cssCensus(sheets: string[], inline: string[]): HtmlCensus['css'] {
	const all = sheets.join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
	const out = { rules: 0, stateRules: 0, pseudoElementRules: 0, conditionalBlocks: 0, keyframes: 0, customProperties: 0, varUses: 0, transitions: 0 };
	// Prelude di ogni blocco: il testo tra la chiusura precedente e la graffa aperta.
	for (const match of all.matchAll(/([^{};]+)\{/g)) {
		const prelude = match[1]!.trim();
		if (prelude.startsWith('@')) {
			if (/^@(media|supports|container)\b/.test(prelude)) out.conditionalBlocks++;
			else if (/^@keyframes\b/.test(prelude)) out.keyframes++;
			continue;
		}
		// Selettori dei keyframe (from, to, 50%): non sono regole sulla pagina.
		if (/^(from|to|[\d.]+%)(\s*,\s*(from|to|[\d.]+%))*$/.test(prelude)) continue;
		out.rules++;
		if (STATE_PSEUDO.test(prelude)) out.stateRules++;
		if (PSEUDO_ELEMENT.test(prelude)) out.pseudoElementRules++;
	}
	const text = `${all}\n${inline.join(';')}`;
	out.customProperties = [...all.matchAll(/(^|[;{\s])--[\w-]+\s*:/g)].length;
	out.varUses = [...text.matchAll(/var\(--/g)].length;
	out.transitions = [...text.matchAll(/(^|[;{\s])transition\s*:/g)].length;
	return out;
}

export function censusHtml(html: string): HtmlCensus {
	const dom = parseDocument(html, { lowerCaseTags: true, lowerCaseAttributeNames: true });
	const census: Omit<HtmlCensus, 'css'> = {
		elements: 0,
		byTag: {},
		texts: [],
		scripts: 0,
		scriptBytes: 0,
		inlineHandlers: 0,
		dataHooks: 0,
		controls: 0,
		ariaStates: 0,
		classed: 0
	};
	const sheets: string[] = [];
	const inline: string[] = [];
	const textOf = (el: Element) =>
		el.children.map((c) => ('data' in c && c.type === 'text' ? c.data : '')).join('');
	const visit = (nodes: ChildNode[]) => {
		for (const node of nodes) {
			if (node.type === 'text') {
				const text = collapse(node.data);
				if (text) census.texts.push(text);
				continue;
			}
			if (node.type !== 'tag' && node.type !== 'script' && node.type !== 'style') continue;
			const el = node as Element;
			const tag = el.name;
			if (tag === 'script') {
				census.scripts++;
				census.scriptBytes += textOf(el).length;
				continue;
			}
			if (tag === 'style') {
				sheets.push(textOf(el));
				continue;
			}
			if (tag === 'title') continue;
			const attrs = el.attribs ?? {};
			if (attrs.style) inline.push(attrs.style);
			for (const name of Object.keys(attrs)) {
				if (name.startsWith('on')) census.inlineHandlers++;
				if (STATE_ATTRS.test(name)) census.ariaStates++;
			}
			if (Object.keys(attrs).some((name) => name.startsWith('data-'))) census.dataHooks++;
			if (attrs.class) census.classed++;
			if (!DOCUMENT_TAGS.has(tag)) {
				census.elements++;
				census.byTag[tag] = (census.byTag[tag] ?? 0) + 1;
				if (CONTROL_TAGS.has(tag) || (tag === 'a' && 'href' in attrs) || 'contenteditable' in attrs) census.controls++;
			}
			// Il disegno SVG resta un solo livello: i suoi figli non sono elementi della pagina.
			// `template` e `noscript` non si vedono mai.
			if (tag !== 'svg' && tag !== 'template' && tag !== 'noscript') visit(el.children);
		}
	};
	visit(dom.children);
	return { ...census, css: cssCensus(sheets, inline) };
}

export interface RoundTripReport {
	source: HtmlCensus;
	exported: HtmlCensus;
	/** Livelli creati nel documento, per tipo. */
	layers: Record<string, number>;
	warnings: string[];
	keyframes: string[];
	/** Testi del sorgente che non compaiono nell'HTML riesportato. */
	missingTexts: string[];
	exportedHtml: string;
	importMs: number;
}

/** Importa `html` in una tavola nuova, la riesporta con `nodesToHtml` e confronta i censimenti. */
export function roundTrip(html: string, opts: { name: string; width: number; height: number }): RoundTripReport {
	const started = performance.now();
	const imported = importPrototype(newDesign(opts.name), html, opts);
	const importMs = performance.now() - started;
	const { doc, artboardId } = imported;
	const layers: Record<string, number> = {};
	for (const id of imported.createdIds) {
		const component = doc.nodes[id]?.component ?? 'unknown';
		layers[component] = (layers[component] ?? 0) + 1;
	}
	const exportedHtml = nodesToHtml(readerOf(doc), [artboardId]);
	const source = censusHtml(html);
	const exported = censusHtml(exportedHtml);
	const exportedText = collapse(exported.texts.join(' '));
	return {
		source,
		exported,
		layers,
		warnings: imported.warnings,
		keyframes: imported.keyframesDefined,
		missingTexts: [...new Set(source.texts.filter((t) => !exportedText.includes(t)))],
		exportedHtml,
		importMs
	};
}
