// Due inciampi di chi riempie una parte senza vedere il resto (SD-035): uno
// stile che prende il contenitore, cioe' la disposizione dello scheletro, e un
// id che nella tavola c'e' gia'. Si avvisa, non si blocca: la pagina resta di
// chi la scrive.
import { is } from "css-select";
import { parse, stringify, type Selector } from "css-what";
import { Comment, Element, type ChildNode, type ParentNode } from "domhandler";
import { parseDocument } from "htmlparser2";
import { cssBlocks } from "../../vendor/openpaper-core/src/animation/keyframes.ts";
import { listParts } from "../../src/lib/design/parts.ts";

const MARKER = /^\s*part:([a-z0-9-]{1,32})(?:\s|$)/;
const CLOSE = /^\s*\/part:/;
/** Regole raggruppate il cui contenuto vale come il resto del foglio. */
const GROUPING = /^@(?:media|supports|layer|container|scope|starting-style)\b/i;
const COMBINATORS = new Set(["descendant", "child", "adjacent", "sibling", "parent", "column-combinator"]);
const MAX_WARNINGS = 12;

interface PartNodes {
	id: string;
	container: Element | null;
	elements: Element[];
}

/** Il selettore che prende il contenitore o la pagina intera, o null. */
function hits(selector: Selector[], container: Element | null): "page" | "container" | null {
	let start = selector.length;
	while (start > 0 && !COMBINATORS.has(selector[start - 1]!.type)) start--;
	const last = selector.slice(start);
	// Un riquadro generato (::before) non e' il contenitore.
	if (last.some((token) => token.type === "pseudo-element")) return null;
	if (last.some((token) => (token.type === "tag" && (token.name === "html" || token.name === "body")) || (token.type === "pseudo" && token.name === "root"))) return "page";
	if (!container) return null;
	const classes = (container.attribs.class ?? "").split(/\s+/);
	let own = false;
	for (const token of last) {
		if (token.type !== "attribute") continue;
		// L'id e' solo suo: vale anche con classi o stati che arrivano dopo.
		if (token.name === "id" && token.action === "equals" && token.value === container.attribs.id) return "container";
		if (token.name === "class" && token.action === "element" && classes.includes(token.value)) own = true;
	}
	if (!own) return null;
	try {
		// Senza pseudo-classi: `.scheda:hover` e' pur sempre la scheda.
		return is(container, stringify([selector.filter((token) => token.type !== "pseudo")])) ? "container" : null;
	} catch {
		return null;
	}
}

function* selectors(css: string): Generator<[string, Selector[]]> {
	for (const [prelude, body] of cssBlocks(css)) {
		if (prelude.startsWith("@")) {
			if (GROUPING.test(prelude)) yield* selectors(body);
			continue;
		}
		let list: Selector[][];
		try {
			list = parse(prelude);
		} catch {
			continue;
		}
		for (const selector of list) yield [stringify([selector]), selector];
	}
}

const describe = (element: Element) => `<${element.name}${element.attribs.id ? ` id="${element.attribs.id}"` : element.attribs.class ? ` class="${element.attribs.class}"` : ""}>`;

/** Avvisi delle parti di una tavola, o di una sola. */
export function partWarnings(html: string, only?: string): string[] {
	const known = new Set(listParts(html).map((part) => part.id));
	if (!known.size) return [];
	const parts: PartNodes[] = [];
	const ids = new Map<string, number>();
	const walk = (parent: ParentNode, inside: PartNodes | null) => {
		let open = inside;
		for (const node of parent.children as ChildNode[]) {
			if (node instanceof Comment) {
				const id = MARKER.exec(node.data)?.[1];
				if (id && known.has(id)) parts.push((open = { id, container: parent instanceof Element ? parent : null, elements: [] }));
				else if (CLOSE.test(node.data)) open = inside;
				continue;
			}
			if (!(node instanceof Element)) continue;
			if (node.attribs.id) ids.set(node.attribs.id, (ids.get(node.attribs.id) ?? 0) + 1);
			open?.elements.push(node);
			// Il contenuto di un <template> non e' nel documento.
			if (node.name !== "template") walk(node, open);
		}
	};
	walk(parseDocument(html), null);

	const warnings = new Set<string>();
	for (const part of parts) {
		if (only !== undefined && part.id !== only) continue;
		for (const element of part.elements) {
			const id = element.attribs.id;
			if (id && ids.get(id)! > 1) {
				warnings.add(`Part "${part.id}": id="${id}" already exists elsewhere in the board${part.container?.attribs.id === id ? " (on the element that holds the part)" : ""}. Rename yours, or drop the wrapper.`);
			}
			if (element.name !== "style") continue;
			const css = element.children.map((child) => ("data" in child ? String(child.data) : "")).join("");
			for (const [text, selector] of selectors(css)) {
				const target = hits(selector, part.container);
				if (!target) continue;
				const what = target === "page" ? "the whole page" : `the element that holds the part (${describe(part.container!)})`;
				warnings.add(`Part "${part.id}": the rule "${text}" styles ${what}, which belongs to the skeleton. Style only what is inside the part; if it needs its own layout, wrap it in an element of yours.`);
			}
		}
	}
	const list = [...warnings];
	return list.length > MAX_WARNINGS ? [...list.slice(0, MAX_WARNINGS), `…and ${list.length - MAX_WARNINGS} more part warnings.`] : list;
}
