// Token del prototipo conservati come token del documento (SD-002).
//
// L'import di OpenPaper risolve le proprieta' personalizzate dei fogli <style>
// nei valori: `var(--bg-sunken)` diventa `oklch(.155 0 0)` e il prototipo perde
// i token del progetto. Qui, prima dell'import, le dichiarazioni `--nome` dei
// blocchi `:root` / `html` di primo livello diventano token del documento e si
// tolgono dal foglio: i `var(--nome)` restano nei livelli e la tela li risolve
// con i token (renderDocumentHtml li scrive sul mondo).
//
// Restano nel foglio, e quindi risolti come prima, i valori che un token di
// OpenPaper non puo' tenere (ombre, curve, color-mix, alias verso valori non
// tipizzati) e le varianti dentro @media o con selettori diversi (temi).
import { createToken, OpError, updateToken, type Transaction, type TokenRecord } from './core.ts';

type TokenType = TokenRecord['type'];

const STYLE_ELEMENT = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
/** Blocco `:root {}` o `html {}` di primo livello: preceduto da inizio foglio, `}`, `;` (@import) o commenti, mai da `{` (@media). */
const ROOT_BLOCK = /(^|[};])((?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/)*)(:root|html)(\s*)\{([^{}]*)\}/g;
const DECLARATION = /(--[A-Za-z0-9_-]+)\s*:\s*([^;]+);?/g;
const PX = /^-?\d*\.?\d+px$/;

/** Tipo di token di OpenPaper per un valore, o null se nessun tipo lo descrive. */
function tokenType(name: string, value: string): TokenType | null {
	const lower = name.toLowerCase();
	if (/^var\(--[A-Za-z0-9_-]+\)$/.test(value)) return null; // alias: il tipo e' quello del bersaglio, deciso sotto
	if (/radius/.test(lower) && PX.test(value)) return 'radius';
	if (/(font|family)/.test(lower) && /[a-z]/i.test(value) && !PX.test(value) && !/^\d/.test(value)) return 'fontFamily';
	if (/(space|gap|pad|size)/.test(lower) && PX.test(value)) return 'spacing';
	return 'color';
}

export interface LiftedTokens {
	/** HTML con le dichiarazioni sollevate tolte dai fogli. */
	html: string;
	/** Nomi CSS (`--nome`) diventati token o aggiornati. */
	lifted: string[];
}

/**
 * Solleva le proprieta' personalizzate di `:root`/`html` in token del documento
 * dentro `tx`. Un nome gia' presente con un valore diverso viene aggiornato:
 * come per i @keyframes di write_html, l'ultima definizione vince.
 */
export function liftRootTokens(tx: Transaction, html: string): LiftedTokens {
	const lifted: string[] = [];
	const known = () => new Map<string, TokenRecord>(tx.getTokens().map((t) => [`--${t.name}`, t]));
	const tryLift = (name: string, raw: string): boolean => {
		const value = raw.trim();
		const alias = /^var\((--[A-Za-z0-9_-]+)\)$/.exec(value);
		const type = alias ? known().get(alias[1]!)?.type ?? null : tokenType(name, value);
		if (!type) return false;
		try {
			const existing = known().get(name);
			if (existing) {
				if (existing.value !== value) updateToken(tx, name, { value });
			} else {
				createToken(tx, { type, name, value });
			}
			lifted.push(name);
			return true;
		} catch (error) {
			// Valore che il tipo non accetta (es. color-mix, ombre): resta nel foglio.
			if (error instanceof OpError) return false;
			throw error;
		}
	};
	const out = html.replace(STYLE_ELEMENT, (_m, open: string, css: string, close: string) => {
		const next = css.replace(ROOT_BLOCK, (_b, before: string, gap: string, selector: string, gap2: string, body: string) => {
			const rest = body.replace(DECLARATION, (decl, name: string, value: string) => (tryLift(name, value) ? '' : decl));
			return `${before}${gap}${selector}${gap2}{${rest}}`;
		});
		return `${open}${next}${close}`;
	});
	return { html: out, lifted };
}
