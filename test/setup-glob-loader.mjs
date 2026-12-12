// `import.meta.glob` e' di Vite: il runner degli smoke test esegue i moduli con
// Node, dove la funzione non esiste. Solo per i test che devono importare gli
// store veri (e quindi `src/lib/theme.ts`) la si sostituisce con un catalogo
// vuoto: quei test non guardano i temi.
export async function load(url, context, nextLoad) {
	const result = await nextLoad(url, context);
	if (!url.startsWith('file:') || !url.endsWith('.ts') || typeof result.source === 'undefined') {
		return result;
	}
	const source = String(result.source);
	if (!source.includes('import.meta.glob')) return result;
	return { ...result, source: source.replace(/\bimport\.meta\.glob\b/g, '(() => ({}))') };
}
