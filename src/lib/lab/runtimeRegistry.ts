/**
 * Quando un runtime del Laboratorio resta valido (PF-Q4).
 *
 * Il runtime vive con la corsia: montare di nuovo l'anteprima riusa quello
 * gia' avviato. Resta valido solo per lo stesso prototipo e lo stesso
 * workspace; se la corsia ne mostra un altro, va chiuso e ricreato.
 */

export interface LabRuntimeIdentity {
	prototypeId: string;
	workspacePath: string;
	/** Macchina del Laboratorio: watcher e comandi vivono li'. */
	machine: string;
}

export function shouldReuseLabRuntime(
	existing: LabRuntimeIdentity | undefined,
	next: LabRuntimeIdentity
): boolean {
	if (!existing) return false;
	return (
		existing.prototypeId === next.prototypeId &&
		existing.workspacePath === next.workspacePath &&
		existing.machine === next.machine
	);
}
