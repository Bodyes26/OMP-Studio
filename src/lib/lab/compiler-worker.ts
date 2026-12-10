// Web Worker persistente del Laboratorio (PF-P5).
//
// Vive quanto la finestra: dentro tiene un solo `LabIncrementalCompiler`, con
// il contesto esbuild gia' inizializzato. Riceve `{ id, files }` e risponde con
// `{ id, result }`; non lancia errori, cosi' un sorgente rotto non spegne il
// worker (che altrimenti andrebbe ricreato, pagando di nuovo esbuild-wasm).

import {
	LabIncrementalCompiler,
	ensureEsbuildInitialized,
	type LabCompileResult
} from './compiler.ts';
import { LOCAL_VENDOR_SPECIFIERS } from './catalog.ts';
import type { LabFile } from './types.ts';

interface CompileRequest {
	id: number;
	files: LabFile[];
}

interface WorkerScope {
	onmessage: ((event: MessageEvent<CompileRequest>) => void) | null;
	postMessage(message: { id: number; result: LabCompileResult }): void;
}

const workerScope = globalThis as unknown as WorkerScope;
const compiler = new LabIncrementalCompiler();

workerScope.onmessage = async (event: MessageEvent<CompileRequest>) => {
	const request = event.data;
	if (!request || typeof request.id !== 'number') return;
	let result: LabCompileResult;
	try {
		await ensureEsbuildInitialized();
		result = await compiler.compile(request.files);
	} catch (error) {
		result = {
			ok: false,
			errors: [
				{
					kind: 'compile',
					message: error instanceof Error ? error.message : String(error)
				}
			],
			compiledJs: '',
			compiledCss: '',
			importMap: { ...LOCAL_VENDOR_SPECIFIERS }
		};
	}
	workerScope.postMessage({ id: request.id, result });
};
