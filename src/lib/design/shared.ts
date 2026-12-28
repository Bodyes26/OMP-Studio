// Stili e script comuni di un design (SD-036): scritti una volta in
// `studio/shared.json` e iniettati nelle tavole interattive quando si leggono
// per disegnarle. L'HTML salvato resta quello dell'agente, senza: una
// riscrittura non li duplica. La superficie (archive.ts) e lo snapshot
// dell'estensione passano di qui, cosi' l'agente controlla cio' che vede
// l'utente. Lo stesso criterio sta in src-tauri/src/design.rs per dire quali
// tavole cambiano.
import type { PaperDocument } from './core.ts';
import { headStart } from './parts.ts';

export const SHARED_FILE = 'studio/shared.json';

export interface SharedStyles {
	css?: string;
	js?: string;
}

export interface SharedData extends SharedStyles {
	/**
	 * Eccezioni per tavola: null se ne fa a meno, altrimenti i suoi (una tavola
	 * ripristinata tiene quelli della versione da cui viene).
	 */
	boards?: Record<string, SharedStyles | null>;
}

export function parseShared(text: string | undefined): SharedData {
	if (!text) return {};
	try {
		const data = JSON.parse(text) as SharedData;
		return data && typeof data === 'object' ? data : {};
	} catch {
		return {};
	}
}

/** Null se non c'e' niente da conservare: il file non esiste. */
export function sharedText(data: SharedData): string | null {
	const boards = data.boards && Object.keys(data.boards).length ? data.boards : undefined;
	if (!data.css && !data.js && !boards) return null;
	return `${JSON.stringify({ css: data.css || undefined, js: data.js || undefined, boards }, null, 2)}\n`;
}

/** Cio' che vale per una tavola, o undefined se non riceve niente. */
export function sharedFor(data: SharedData, boardId: string): SharedStyles | undefined {
	const own = data.boards?.[boardId];
	if (own === null) return undefined;
	const { css, js } = own ?? data;
	return css || js ? { css: css || undefined, js: js || undefined } : undefined;
}

/** La pagina con gli stili comuni prima di tutto il contenuto di <head> della tavola. */
export function withShared(html: string, shared: SharedStyles | undefined): string {
	if (!shared?.css && !shared?.js) return html;
	// Il CSS su una riga non sposta le righe degli errori della tavola.
	const css = shared.css ? `<style data-studio-shared>${shared.css.replace(/\r?\n/g, ' ').replace(/<\/(style)/gi, '<\\/$1')}</style>` : '';
	const js = shared.js ? `<script data-studio-shared>${shared.js.replace(/<\/(script)/gi, '<\\/$1')}</script>` : '';
	const cut = headStart(html);
	return html.slice(0, cut) + css + js + html.slice(cut);
}

/** Il documento da disegnare: le tavole interattive con i loro stili comuni. */
export function docWithShared(doc: PaperDocument, data: SharedData): PaperDocument {
	let nodes: PaperDocument['nodes'] | null = null;
	for (const page of Object.values(doc.pages)) {
		for (const id of doc.nodes[page.rootId]?.children ?? []) {
			const node = doc.nodes[id];
			if (node?.component !== 'Embed' || node.html === undefined) continue;
			const html = withShared(node.html, sharedFor(data, id));
			if (html === node.html) continue;
			nodes ??= { ...doc.nodes };
			nodes[id] = { ...node, html };
		}
	}
	return nodes ? { ...doc, nodes } : doc;
}
