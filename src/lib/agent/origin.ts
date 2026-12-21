/**
 * Origine nota di un contenuto prodotto su una macchina abbinata (R-MI-96,
 * M360). Un dato storico o un evento legacy senza macchina non ha origine:
 * resta senza sigillo invece di indovinare questa macchina.
 */

export function isRemoteOrigin(
	origin: string | null | undefined,
	localMachine: string
): origin is string {
	return typeof origin === 'string' && origin.trim().length > 0 && origin !== localMachine;
}
