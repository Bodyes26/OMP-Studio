/**
 * Legame fra i dialoghi distruttivi o di creazione della barra dei rami e il
 * progetto per cui sono stati aperti (RAM-015, RAM-017, RAM-020).
 *
 * Se il progetto attivo cambia mentre un dialogo e' aperto, il dialogo non
 * deve agire sul nuovo progetto: la regola vive in funzioni pure cosi' gli
 * smoke test la fissano senza montare la UI.
 */
export interface DialogOwner {
	projectId: string;
	machineId: string | null;
}

export function dialogOwnerFor(project: { id: string; machineId?: string | null }): DialogOwner {
	return { projectId: project.id, machineId: project.machineId ?? null };
}

export function dialogOwnedBy(
	owner: DialogOwner | null | undefined,
	project: { id: string; machineId?: string | null }
): boolean {
	return (
		Boolean(owner) &&
		owner!.projectId === project.id &&
		owner!.machineId === (project.machineId ?? null)
	);
}

/**
 * Il contenuto del dialogo si usa solo se appartiene ancora al progetto
 * attivo: altrimenti vale `null` e il chiamante chiude senza agire.
 */
export function dialogForProject<T extends { owner: DialogOwner }>(
	dialog: T | null | undefined,
	project: { id: string; machineId?: string | null }
): T | null {
	return dialog && dialogOwnedBy(dialog.owner, project) ? dialog : null;
}
