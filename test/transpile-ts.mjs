// Toglie i tipi con Oxc, lo stesso traduttore che Vite usa per l'app: regge la
// sintassi che lo strip nativo di Node rifiuta (parameter properties) e costa
// pochi millisecondi, contro il mezzo secondo del compilatore TypeScript.
import { transformSync } from 'rolldown/utils';

export function transpileTs(filename, source) {
	const { code, errors } = transformSync(filename, source, {
		lang: 'ts',
		typescript: { onlyRemoveTypeImports: true }
	});
	if (errors.length > 0) throw errors[0];
	return code;
}
