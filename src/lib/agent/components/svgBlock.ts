// Riconosce un blocco ```svg completo (GRA-017). Il disegno passa sempre dalla
// sanificazione e dall'iframe di `svgSandbox`: qui si decide solo se la sorgente
// e' ben formata, cioe' se si puo' mostrare come immagine invece che come codice.
// Controllo senza DOM, cosi' e' identico in WebView, PWA e nei test.

export interface SvgBlock {
	/** Lato orizzontale e verticale in unita' utente, se dichiarati. */
	width: number | null;
	height: number | null;
}

// Commenti, CDATA, istruzioni, DOCTYPE, tag di chiusura, tag di apertura, testo.
const TOKEN =
	/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>|<\/([A-Za-z_][\w.:-]*)\s*>|<([A-Za-z_][\w.:-]*)((?:\s+[^\s"'<>/=]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|[^<]+/y;

function attribute(attrs: string, name: string): string | null {
	const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
	return match ? (match[1] ?? match[2]) : null;
}

function length(value: string | null): number | null {
	const match = value === null ? null : /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/.exec(value);
	return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}

/** `null` se il testo non e' un documento SVG intero e ben formato. */
export function parseSvgBlock(source: string): SvgBlock | null {
	const text = source.trim();
	// Scarto rapido durante lo streaming: senza chiusura non si scandisce nulla.
	if (!text.endsWith('</svg>') && !text.endsWith('/>')) return null;

	const open: string[] = [];
	let rootAttrs: string | null = null;
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < text.length) {
		const match = TOKEN.exec(text);
		if (!match) return null;
		const [token, closing, opening, attrs, selfClosing] = match;
		if (closing !== undefined) {
			if (open.pop() !== closing) return null;
		} else if (opening !== undefined) {
			if (open.length === 0) {
				if (rootAttrs !== null || opening !== 'svg') return null;
				rootAttrs = attrs;
			}
			if (!selfClosing) open.push(opening);
		} else if (open.length === 0 && token[0] !== '<' && token.trim() !== '') {
			return null;
		}
	}
	if (rootAttrs === null || open.length > 0) return null;

	const box = attribute(rootAttrs, 'viewBox')?.trim().split(/[\s,]+/).map(Number);
	const boxed = box?.length === 4 && box[2] > 0 && box[3] > 0;
	return {
		width: length(attribute(rootAttrs, 'width')) ?? (boxed ? box[2] : null),
		height: length(attribute(rootAttrs, 'height')) ?? (boxed ? box[3] : null)
	};
}
