// Sorgente Mermaid -> SVG sanificato, condiviso dalla whiteboard dei diagrammi
// e dalle anteprime dei file scritti dall'agente.

import { sanitizeSvg } from '#lib/editor/svgSandbox.ts';
import { flowGraph, type DiagramGraph, type FlowDb } from '#lib/diagramPath.ts';

// Mermaid crea un elemento temporaneo con questo id: due render concorrenti
// (piu' anteprime montate insieme) non devono condividerlo.
let renderSeq = 0;

export interface MermaidRender {
	svg: string;
	/** Nodi e frecce dei soli diagrammi di flusso; `null` per gli altri tipi. */
	graph: DiagramGraph | null;
}

/**
 * SVG sanificato del diagramma, con i colori del tema attivo al momento della
 * chiamata: al cambio tema va richiamata. Lancia se la sorgente non e' valida.
 */
export async function renderMermaidSvg(source: string): Promise<string> {
	return (await renderMermaid(source, false)).svg;
}

/** Come `renderMermaidSvg`, con il grafo da percorrere un passo alla volta. */
export async function renderMermaid(source: string, withGraph = true): Promise<MermaidRender> {
	// Import dinamico voluto: Mermaid pesa megabyte e questo modulo sta nel
	// percorso della chat; statico finirebbe nel bundle iniziale.
	const [{ default: mermaidApi }, { tokenHex }] = await Promise.all([
		import('mermaid'),
		import('#lib/theme.ts')
	]);
	mermaidApi.initialize({
		startOnLoad: false,
		securityLevel: 'strict',
		theme: 'base',
		// L'errore lo mostra chi chiama: senza, Mermaid disegna anche il proprio
		// diagramma d'errore prima di lanciare.
		suppressErrorRendering: true,
		// La sanificazione elimina <foreignObject>: le etichette HTML di
		// Mermaid sparirebbero. Con htmlLabels false sono <text> SVG.
		htmlLabels: false,
		flowchart: { htmlLabels: false },
		// I colori seguono i token del tema attivo. Mermaid li passa a
		// khroma, che non legge oklch() ne' color-mix(): servono gli
		// esadecimali risolti dal tema, non le espressioni dei token.
		themeVariables: {
			background: 'transparent',
			fontFamily: '"Inter Variable", "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
			fontSize: '13px',
			primaryColor: tokenHex('--bg-overlay'),
			primaryTextColor: tokenHex('--ink'),
			primaryBorderColor: tokenHex('--brand'),
			lineColor: tokenHex('--ink-muted'),
			secondaryColor: tokenHex('--bg-raised'),
			tertiaryColor: tokenHex('--bg-base'),
			mainBkg: tokenHex('--bg-overlay'),
			nodeBorder: tokenHex('--brand'),
			clusterBkg: tokenHex('--bg-raised'),
			clusterBorder: tokenHex('--line'),
			defaultLinkColor: tokenHex('--ink-muted'),
			titleColor: tokenHex('--ink'),
			edgeLabelBackground: tokenHex('--bg-raised'),
			actorBkg: tokenHex('--bg-overlay'),
			actorBorder: tokenHex('--brand'),
			actorTextColor: tokenHex('--ink'),
			actorLineColor: tokenHex('--line'),
			signalColor: tokenHex('--ink'),
			signalTextColor: tokenHex('--ink'),
			labelBoxBkgColor: tokenHex('--bg-overlay'),
			labelBoxBorderColor: tokenHex('--brand'),
			labelTextColor: tokenHex('--ink'),
			loopTextColor: tokenHex('--ink'),
			noteBorderColor: tokenHex('--line'),
			noteBkgColor: tokenHex('--bg-base'),
			noteTextColor: tokenHex('--ink')
		}
	});
	const renderId = `studio-mermaid-${++renderSeq}`;
	const { svg, diagramType } = await mermaidApi.render(renderId, source);
	let graph: DiagramGraph | null = null;
	if (withGraph && diagramType.startsWith('flowchart')) {
		const parsed = await mermaidApi.mermaidAPI.getDiagramFromText(source);
		graph = flowGraph(parsed.db as unknown as FlowDb, renderId);
	}
	return { svg: sanitizeSvg(svg), graph };
}

/** Estensioni dei file Mermaid che omp mostra come diagramma. */
export function isMermaidFileName(path: string | null | undefined): boolean {
	if (!path) return false;
	const ext = path.split(/[\\/]/).pop()?.split('.').pop()?.toLowerCase();
	return ext === 'mmd' || ext === 'mermaid';
}

export interface MermaidPreviewState {
	svg: string;
	error: string | null;
}

/**
 * Calcola lo stato dell'anteprima Mermaid: in caso di successo ritorna l'SVG
 * sanificato; in caso di errore di sintassi preserva il messaggio d'errore
 * per l'utente anziche' lasciare l'anteprima vuota.
 */
export async function computeMermaidPreviewState(
	text: string,
	renderer: (src: string) => Promise<string> = renderMermaidSvg
): Promise<MermaidPreviewState> {
	if (!text.trim()) {
		return { svg: '', error: null };
	}
	try {
		const svg = await renderer(text);
		return { svg, error: null };
	} catch (err) {
		return {
			svg: '',
			error: err instanceof Error ? err.message : String(err)
		};
	}
}
