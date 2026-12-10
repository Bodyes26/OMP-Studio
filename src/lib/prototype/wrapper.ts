// Harness per la compilazione e rendering dei prototipi UI in sandbox isolata.
//
// Accetta codice HTML completo o snippet TSX/JSX (React 18 + Tailwind + Lucide)
// e restituisce un documento HTML completo, servito all'iframe dal server di
// anteprima loopback (un `srcdoc` erediterebbe la CSP dell'app).
//
// Le librerie sono servite da `/_vendor/` (D-P2, PF-P1): React, ReactDOM,
// Babel, Tailwind Play, lucide e html-to-image viaggiano dentro Studio e
// l'anteprima si disegna anche a rete spenta. `cdn.tailwindcss.com` e
// `unpkg.com` restano solo con l'interruttore `previewPrecompile`, che riporta
// al percorso precedente.
//
// Il codice TSX arriva qui gia' compilato dal worker esbuild (`precompile.ts`,
// PF-P3): in quel caso nel documento non entra Babel. Se la precompilazione non
// riesce il chiamante passa `compiledJs: null` e il documento torna quello di
// prima, con Babel: l'errore di sintassi riporta cosi' riga e colonna esatte
// del file, senza una seconda mappatura da mantenere allineata.
//
// `extensions/studio-diagram.ts` contiene la stessa funzione: l'estensione e'
// un file unico incorporato nel binario e non puo' importarla.

import { PREVIEW_SHORTCUT_SCRIPT } from '../shortcuts/previewShortcuts.ts';
import { perfLegacy } from '#lib/perfLegacy.ts';
import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';

/** Percorso delle librerie servite dal server di anteprima (PF-P1). */
export const PREVIEW_VENDOR_BASE = '/_vendor';

const VENDOR = {
	react: `${PREVIEW_VENDOR_BASE}/react-18.3.1.production.min.js`,
	reactDom: `${PREVIEW_VENDOR_BASE}/react-dom-18.3.1.production.min.js`,
	babel: `${PREVIEW_VENDOR_BASE}/babel-standalone-7.29.9.min.js`,
	tailwind: `${PREVIEW_VENDOR_BASE}/tailwind-3.4.17.js`,
	lucide: `${PREVIEW_VENDOR_BASE}/lucide-1.52.0.js`,
	htmlToImage: `${PREVIEW_VENDOR_BASE}/html-to-image-1.11.13.js`
} as const;

/** URL della libreria: locale (PF-P1) o CDN nel percorso precedente. */
export function previewVendorScript(name: keyof typeof VENDOR, legacy = perfLegacy('previewPrecompile')): string {
	if (legacy) {
		return {
			react: 'https://unpkg.com/react@18.3.1/umd/react.production.min.js',
			reactDom: 'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js',
			babel: 'https://unpkg.com/@babel/standalone@7.29.9/babel.min.js',
			tailwind: 'https://cdn.tailwindcss.com/3.4.17',
			lucide: 'https://unpkg.com/lucide@1.52.0/dist/umd/lucide.js',
			htmlToImage: 'https://unpkg.com/html-to-image@1.11.13/dist/html-to-image.js'
		}[name];
	}
	return VENDOR[name];
}

/**
 * Coppie CDN <-> locale. L'estensione scrive il prototipo salvato con i CDN
 * (cosi' il file resta apribile anche fuori da Studio), Studio riscrive quei
 * riferimenti su `/_vendor/` quando serve l'anteprima offline (PF-P1) e
 * all'indietro con l'interruttore `previewPrecompile`.
 */
const VENDOR_SWAPS: ReadonlyArray<readonly [string, string]> = [
	['https://unpkg.com/react@18.3.1/umd/react.production.min.js', VENDOR.react],
	['https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js', VENDOR.reactDom],
	['https://unpkg.com/@babel/standalone@7.29.9/babel.min.js', VENDOR.babel],
	['https://cdn.tailwindcss.com/3.4.17', VENDOR.tailwind],
	['https://unpkg.com/lucide@1.52.0/dist/umd/lucide.js', VENDOR.lucide],
	['https://unpkg.com/html-to-image@1.11.13/dist/html-to-image.js', VENDOR.htmlToImage]
];

/** Riscrive le librerie note sul percorso scelto (locale o CDN). */
export function adaptPreviewDocument(html: string, legacy: boolean): string {
	let out = html;
	for (const [remote, local] of VENDOR_SWAPS) {
		out = legacy ? out.split(local).join(remote) : out.split(remote).join(local);
	}
	return out;
}

/** Tag `<script>` della libreria, con `crossorigin` solo per i CDN. */
function vendorTag(name: keyof typeof VENDOR, legacy: boolean, defer = false): string {
	const src = previewVendorScript(name, legacy);
	const cross = legacy ? ' crossorigin="anonymous"' : '';
	return `<script${cross} src="${src}"${defer ? ' defer' : ''}></script>`;
}

/**
 * Frammento di solo markup (HTML/CSS, come chiedono le regole con i token):
 * resta statico, senza React e Babel. Dentro JSX le graffe del CSS diventano
 * espressioni e il render fallisce con un «Script error.» opaco. JSX si
 * riconosce da `className`, attributi `={...}` e frammenti `<>`.
 */
function isMarkupFragment(raw: string): boolean {
	return raw.startsWith('<') && !/\bclassName=|=\s*\{|<>|<\/>/.test(raw);
}

/** Codice sorgente del componente, gia' ripulito dagli import. */
export interface PreparedComponent {
	kind: 'component';
	/** Codice senza `import`: le librerie sono le globali del documento. */
	cleanedCode: string;
	/** Nome del componente da montare (fallback della ricerca). */
	compName: string;
}

export type PreparedPrototype =
	| { kind: 'document'; html: string }
	| { kind: 'markup'; html: string }
	| PreparedComponent;

export interface WrapOptions {
	/** Percorso precedente (CDN + Babel nell'iframe). */
	legacy?: boolean;
	/** JS gia' compilato dal worker esbuild; `null`/assente = Babel nell'iframe. */
	compiledJs?: string | null;
}

/** Riduce il sorgente dell'agente a cio' che il documento deve eseguire. */
export function preparePrototype(title: string, code: string): PreparedPrototype {
	const legacy = perfLegacy('previewPrecompile');
	const raw = code.trim();
	const lower = raw.toLowerCase();
	if (lower.startsWith('<!doctype') || lower.startsWith('<html') || (lower.includes('<head') && lower.includes('<body'))) {
		return { kind: 'document', html: code };
	}
	if (isMarkupFragment(raw)) {
		return { kind: 'markup', html: renderMarkupDocument(title, raw, legacy) };
	}

	// Gli import da `react` e `lucide-react` diventano le globali del documento;
	// gli altri non hanno un modulo da cui leggere e vengono tolti. Il codice
	// gira dentro un blocco: ridichiarare `useState` oscura quello del wrapper.
	let cleanedCode = code
		.replace(/^[ \t]*import\s+([^'";]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm, (_match, clause: string, source: string) => {
			const globalName = source === 'react' ? 'React' : source === 'lucide-react' ? 'LucideReact' : null;
			if (!globalName || clause.startsWith('type ')) return '';
			const declarations: string[] = [];
			const namespace = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
			if (namespace) declarations.push(`const ${namespace[1]} = ${globalName};`);
			const named = clause.match(/\{([\s\S]*?)\}/);
			if (named) {
				const specifiers = named[1]
					.split(',')
					.map((specifier) => specifier.trim())
					.filter((specifier) => specifier && !specifier.startsWith('type '))
					.map((specifier) => specifier.replace(/\s+as\s+/, ': '));
				if (specifiers.length) declarations.push(`const { ${specifiers.join(', ')} } = ${globalName};`);
			}
			return declarations.join(' ');
		})
		.replace(/^[ \t]*import\s+['"][^'"]+['"];?[ \t]*$/gm, '')
		.replace(/export\s+default\s+function\s+([A-Za-z0-9_]+)/g, 'function $1')
		.replace(/export\s+default\s+/g, 'const App = ')
		.replace(/export\s+(const|let|var|function|class)\s+/g, '$1 ');

	let compName = 'App';
	const funcMatch = cleanedCode.match(/function\s+([A-Z][A-Za-z0-9_]*)/);
	const constMatch = cleanedCode.match(/(?:const|let|var)\s+([A-Z][A-Za-z0-9_]*)\s*=/);
	if (funcMatch && funcMatch[1]) {
		compName = funcMatch[1];
	} else if (constMatch && constMatch[1]) {
		compName = constMatch[1];
	} else if (!cleanedCode.includes('function ') && !cleanedCode.includes('class ') && !cleanedCode.includes('=>')) {
		cleanedCode = `function App() {\n  return (\n    <>\n${cleanedCode}\n    </>\n  );\n}`;
		compName = 'App';
	}

	return { kind: 'component', cleanedCode, compName };
}

const TAILWIND_CONFIG = `<script>
    tailwind.config = {
      darkMode: 'class',
      theme: {
        extend: {
          colors: {
            border: "hsl(240 3.7% 15.9%)",
            background: "hsl(240 10% 3.9%)",
            foreground: "hsl(0 0% 98%)",
            muted: "hsl(240 3.7% 15.9%)",
            "muted-foreground": "hsl(240 5% 64.9%)",
            card: "hsl(240 10% 3.9%)",
            "card-foreground": "hsl(0 0% 98%)",
            primary: "hsl(0 0% 98%)",
            "primary-foreground": "hsl(240 5.9% 10%)",
            secondary: "hsl(240 3.7% 15.9%)",
            "secondary-foreground": "hsl(0 0% 98%)",
            accent: "hsl(240 3.7% 15.9%)",
            "accent-foreground": "hsl(0 0% 98%)",
            destructive: "hsl(0 62.8% 30.6%)",
            "destructive-foreground": "hsl(0 0% 98%)"
          }
        }
      }
    }
  </script>`;

const SHARED_STYLE = `  <style>
    body {
      font-family: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background-color: #09090b;
      color: #f4f4f5;
    }
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.15); border-radius: 9999px; }
    ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.25); }
  </style>`;

function renderMarkupDocument(title: string, raw: string, legacy: boolean): string {
	const tailwind = /<style[\s>]/i.test(raw) ? '' : `  ${vendorTag('tailwind', legacy)}\n`;
	return `<!DOCTYPE html>
<html lang="${getLocale()}" class="dark">
<head>
  ${PREVIEW_SHORTCUT_SCRIPT}
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
${tailwind}  <style>body { margin: 0; font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif; background-color: #09090b; color: #f4f4f5; }</style>
</head>
<body>
${raw}
</body>
</html>`;
}

/**
 * Documento completo per un componente React. `compiledJs` non nullo evita
 * Babel; `null` tiene il percorso precedente (dove nascono gli errori di
 * sintassi con riga e colonna del file).
 */
function renderComponentDocument(
	prepared: PreparedComponent,
	title: string,
	options: WrapOptions
): string {
	const legacy = options.legacy ?? perfLegacy('previewPrecompile');
	const compiledJs = options.compiledJs ?? null;

	// Testi dell'error boundary: il documento dell'anteprima e' un'altra origine,
	// quindi la lingua attiva viene risolta qui e inserita come letterale.
	const runtimeErrorPrefix = JSON.stringify(m.l10n_lab_remote_preview_runtime_error_prefix() + ': ');
	const unknownErrorText = JSON.stringify(m.l10n_lab_remote_preview_error_unknown());
	const initErrorPrefix = JSON.stringify(m.l10n_lab_remote_preview_init_error_prefix() + ': ');

	const lucideRuntime = `
    const LucideReact = new Proxy({}, {
      get: (_, iconName) => {
        return (props) => {
          const { size = 18, className = '', ...rest } = props || {};
          const kebab = iconName.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
          const iconDef = window.lucide?.icons?.[iconName] || window.lucide?.icons?.[kebab];
          if (!iconDef) {
            // createElement e non JSX: il blocco gira anche senza Babel (PF-P3).
            return React.createElement('span', { className: "inline-block text-xs " + className, ...rest }, '[' + iconName + ']');
          }
          // lucide 1.x espone solo i figli dell'svg: [[tag, attrs], ...].
          const svgAttrs = {
            xmlns: "http://www.w3.org/2000/svg",
            viewBox: "0 0 24 24",
            fill: "none",
            stroke: "currentColor",
            strokeWidth: 2,
            strokeLinecap: "round",
            strokeLinejoin: "round",
            width: size,
            height: size,
            className: "inline-block align-middle " + className,
            ...rest
          };
          return React.createElement(
            'svg',
            svgAttrs,
            iconDef.map(([cTag, cAttrs], i) => React.createElement(cTag, { ...cAttrs, key: i }))
          );
        };
      }
    });
    window.LucideReact = LucideReact;

    window.addEventListener('error', (e) => {
      const eb = document.getElementById('error-boundary');
      if (eb) {
        eb.classList.remove('hidden');
        eb.textContent = ${runtimeErrorPrefix} + (e.message || e.error || ${unknownErrorText});
      }
    });

    setTimeout(() => { if (window.lucide?.createIcons) window.lucide.createIcons(); }, 100);
`;

	// Babel serve solo al percorso precedente e al ripiego: quando il codice e'
	// gia' compilato il documento non lo carica (3 MB e una compilazione in meno).
	const needsBabel = compiledJs === null;
	const babelBlock = needsBabel
		? `  ${vendorTag('babel', legacy)}
  <script>
    // Lo script inline non ha estensione .tsx: senza allExtensions/isTSX il preset
    // typescript lascia passare i generici (useState<string>) come confronti.
    Babel.registerPreset('tsx', { presets: [[Babel.availablePresets['typescript'], { allExtensions: true, isTSX: true }]] });
  </script>
`
		: '';

	const scriptOpen = needsBabel ? '<script type="text/babel" data-presets="react,tsx">' : '<script>';
	const executable = compiledJs === null ? prepared.cleanedCode : compiledJs;

	return `<!DOCTYPE html>
<html lang="${getLocale()}" class="dark">
<head>
  ${PREVIEW_SHORTCUT_SCRIPT}
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  ${vendorTag('tailwind', legacy)}
${TAILWIND_CONFIG}
  ${vendorTag('react', legacy)}
  ${vendorTag('reactDom', legacy)}
${babelBlock}  ${vendorTag('lucide', legacy)}
${SHARED_STYLE}
</head>
<body class="min-h-screen p-4 sm:p-6 md:p-8 flex flex-col items-center justify-start antialiased selection:bg-neutral-800">
  <div id="root" class="w-full max-w-5xl flex flex-col items-center"></div>
  <div id="error-boundary" class="hidden w-full max-w-2xl mt-4 p-4 rounded-xl border border-red-500/30 bg-red-950/40 text-red-200 text-sm"></div>

  ${scriptOpen}
    const { useState, useEffect, useMemo, useRef, useCallback } = React;
${lucideRuntime}
    try {
      ${executable}

      const rootEl = document.getElementById('root');
      const Comp = typeof App !== 'undefined' ? App : (
        typeof ${prepared.compName} !== 'undefined' ? ${prepared.compName} : (
          typeof Prototype !== 'undefined' ? Prototype : null
        )
      );
      if (Comp) {
        ${needsBabel ? 'ReactDOM.createRoot(rootEl).render(<Comp />);' : 'ReactDOM.createRoot(rootEl).render(React.createElement(Comp));'}
      }
    } catch (err) {
      const eb = document.getElementById('error-boundary');
      if (eb) {
        eb.classList.remove('hidden');
        eb.textContent = ${initErrorPrefix} + (err.message || String(err));
      }
    }
  </script>
</body>
</html>`;
}

/** Documento HTML completo del documento preparato (harness escluso). */
export function renderPreparedPrototype(
	prepared: PreparedPrototype,
	title: string,
	options: WrapOptions = {}
): string {
	const legacy = options.legacy ?? perfLegacy('previewPrecompile');
	switch (prepared.kind) {
		case 'document':
		case 'markup':
			// Documento gia' completo (anche quello salvato dall'estensione, che
			// nomina i CDN): qui si sceglie la libreria locale o remota.
			return adaptPreviewDocument(prepared.html, legacy);
		default:
			return renderComponentDocument(prepared, title, { ...options, legacy });
	}
}

/** Percorso sincrono del documento: HTML e markup identici, React con Babel. */
export function wrapPrototypeCode(title: string, code: string, options: WrapOptions = {}): string {
	return renderPreparedPrototype(preparePrototype(title, code), title, options);
}
