// Worker persistente della precompilazione delle anteprime (PF-P3).
//
// Vive quanto la finestra: la prima compilazione paga l'avvio di esbuild-wasm,
// le successive solo la trasformazione del codice. Riceve `{ id, code }` e
// risponde con lo stesso `id` e l'esito (nessun errore lanciato: il fallimento
// significa «usa Babel nell'iframe»).

import { transformPrototypeDirect, type PrecompileOutcome } from './precompile.ts';

interface PrecompileRequest {
	id: number;
	code: string;
}

interface WorkerScope {
	onmessage: ((event: MessageEvent<PrecompileRequest>) => void) | null;
	postMessage(message: { id: number; outcome: PrecompileOutcome }): void;
}

const workerScope = globalThis as unknown as WorkerScope;

workerScope.onmessage = async (event: MessageEvent<PrecompileRequest>) => {
	const request = event.data;
	if (!request || typeof request.id !== 'number') return;
	const outcome = await transformPrototypeDirect(request.code);
	workerScope.postMessage({ id: request.id, outcome });
};
