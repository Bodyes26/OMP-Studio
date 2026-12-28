/**
 * Dichiarazioni TypeScript dei messaggi Paraglide, ricavate dal testo generato.
 *
 * `--emit-ts-declarations` passa i file dei messaggi all'emettitore di TypeScript,
 * che su un modulo unico con migliaia di esportazioni ha un costo quadratico: 74 s di
 * CPU su 77 per 6.800 messaggi. Paraglide scrive pero' gia' il tipo di ogni messaggio
 * accanto alla sua esportazione (`/** @type {...} *\/`): qui basta copiarlo.
 * I moduli piccoli (runtime, server, registry) restano all'emettitore ufficiale.
 *
 * Una riga fuori dallo schema atteso annulla tutto (`false`): il chiamante ripete
 * la compilazione con `--emit-ts-declarations`.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPEDEF = /^\/\*\* @typedef \{(.*)\} ([\w$]+) \*\/$/;
const EXPORT = /^export const ([\w$]+) = \/\*\* @type \{(.*?)\} \*\/ \(/;

/**
 * @param {string} source Modulo di messaggi generato da Paraglide (`locale-modules`).
 * @returns {string | null} Il contenuto del `.d.ts`, oppure null se lo schema non e' riconosciuto.
 */
export function declareMessageModule(source) {
	const out = [];
	/** @type {string[] | null} */
	let doc = null;
	let insideDoc = false;
	for (const line of source.split('\n')) {
		if (insideDoc) {
			doc?.push(line);
			if (line.endsWith('*/')) insideDoc = false;
		} else if (line === '/**') {
			doc = [line];
			insideDoc = true;
		} else if (line.startsWith('/** @typedef')) {
			const match = TYPEDEF.exec(line);
			if (!match) return null;
			out.push(`export type ${match[2]} = ${match[1]};`);
		} else if (line.startsWith('export')) {
			const match = EXPORT.exec(line);
			if (!match) return null;
			if (doc) out.push(...doc);
			out.push(`export const ${match[1]}: ${match[2]};`);
			doc = null;
		} else {
			doc = null;
		}
	}
	return insideDoc || out.length === 0 ? null : `${out.join('\n')}\n`;
}

/**
 * Scrive i `.d.ts` accanto ai moduli compilati senza dichiarazioni.
 *
 * @param {string} root Radice del progetto, da cui si risolve Paraglide.
 * @param {string} outdir Cartella generata da Paraglide.
 * @returns {Promise<boolean>} false se serve l'emettitore ufficiale.
 */
export async function writeParaglideDeclarations(root, outdir) {
	const read = (rel) => readFileSync(join(outdir, rel), 'utf8');
	/** @type {Record<string, string>} */
	let declarations;
	try {
		const small = Object.fromEntries(
			readdirSync(outdir)
				.filter((name) => name.endsWith('.js') && name !== 'messages.js')
				.map((name) => [name, read(name)])
		);
		// Modulo interno di Paraglide: se un aggiornamento lo sposta si torna al percorso ufficiale.
		const emitter = join(root, 'node_modules', '@inlang', 'paraglide-js', 'dist', 'compiler', 'emit-ts-declarations.js');
		const { emitTsDeclarations } = await import(pathToFileURL(emitter).href);
		declarations = await emitTsDeclarations(small);
		if (Object.keys(small).some((name) => !declarations[name.replace(/\.js$/, '.d.ts')])) return false;

		// Solo riesportazioni: valgono cosi' come sono anche in un `.d.ts`.
		const entry = read('messages.js').split('\n').filter((line) => line && !/^\/[/*]/.test(line));
		if (entry.length === 0 || entry.some((line) => !line.startsWith('export * '))) return false;
		declarations['messages.d.ts'] = `${entry.join('\n')}\n`;

		for (const name of readdirSync(join(outdir, 'messages'))) {
			if (!name.endsWith('.js')) continue;
			const text = declareMessageModule(read(join('messages', name)));
			if (text === null) return false;
			declarations[join('messages', name.replace(/\.js$/, '.d.ts'))] = text;
		}
	} catch {
		return false;
	}
	for (const [rel, text] of Object.entries(declarations)) writeFileSync(join(outdir, rel), text);
	return true;
}
