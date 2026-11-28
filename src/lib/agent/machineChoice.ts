/**
 * Su quale macchina girano chat e task di un progetto (R-MI-13, F19).
 *
 * F18 (l'ultima copia usata, non quella locale) la applica `projectCopies.ts`
 * con `inUseCopy`/`tileCopy`: è da li' che tessera, ordine della barra e
 * provenienza prendono la copia su cui nascono chat e task. Qui resta l'elenco
 * che l'indicatore sotto il composer mostra, con la stessa regola d'ordine.
 */

/** Una copia del progetto su una macchina. */
export interface MachineCopy {
	/** Identificativo della macchina (`local` per quella che si guarda). */
	machineId: string;
	/** Nome mostrato all'utente. */
	name: string;
	/** Il collegamento la raggiunge adesso. */
	online: boolean;
	/** Ultima volta che è stata usata, epoch ms; `null` se mai. */
	lastUsed: number | null;
}

/** Una voce dell'elenco che l'indicatore mostra. */
export interface MachineChoice {
	id: string;
	name: string;
	online: boolean;
	/**
	 * Id con cui le altre macchine conoscono questa (RV-F3, F17). Per la
	 * macchina corrente `id` resta `local` — la forma di sempre — ma un task
	 * salvato con `local` altrove indicherebbe la macchina sbagliata: si salva
	 * questo. Assente per i peer, il cui `id` e' gia' assoluto.
	 */
	absoluteId?: string;
}

/**
 * Elenco delle macchine su cui il progetto esiste, in ordine stabile: prima
 * quella corrente, poi le altre per ultimo uso decrescente e nome. La
 * deduplicazione serve perché una macchina può comparire con più copie della
 * stessa cartella (worktree) ma resta una sola scelta.
 *
 * `selfId` e' l'id assoluto di questa macchina nel collegamento: senza, il
 * task salvato da qui userebbe `local`, che sull'altra macchina vale «io».
 */
export function machineChoices(copies: readonly MachineCopy[], current: string, selfId?: string | null): MachineChoice[] {
	const seen = new Map<string, MachineCopy>();
	for (const copy of copies) {
		const existing = seen.get(copy.machineId);
		if (!existing || (copy.lastUsed ?? 0) > (existing.lastUsed ?? 0)) seen.set(copy.machineId, copy);
	}
	const all = [...seen.values()];
	const others = all
		.filter((copy) => copy.machineId !== current)
		.sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0) || a.name.localeCompare(b.name));
	const currentCopy = all.find((copy) => copy.machineId === current);
	const ordered = [...(currentCopy ? [currentCopy] : []), ...others];
	const own = (selfId ?? '').trim();
	return ordered.map((copy) => ({
		id: copy.machineId,
		name: copy.name,
		online: copy.online,
		// Solo la copia di questa macchina ha un id relativo (`local`, la stessa
		// costante di `ipc.ts`): le altre portano gia' l'id del collegamento,
		// che non va riscritto. Il letterale evita Tauri in un modulo puro.
		...(copy.machineId === 'local' && own ? { absoluteId: own } : {})
	}));
}

/** L'id da salvare nel task quando si sceglie questa voce (RV-F3). */
export function choiceMachineId(choice: MachineChoice): string {
	return choice.absoluteId ?? choice.id;
}

/**
 * Il task e' assegnato a questa voce? Un task scritto prima di RV-F3 porta
 * `local`, che vale per la voce della macchina corrente (`absoluteId`
 * presente); da RV-F3 in poi porta l'id assoluto.
 */
export function taskPinnedTo(taskMachineId: string | undefined, choice: MachineChoice): boolean {
	const pinned = taskMachineId?.trim();
	if (!pinned) return false;
	if (pinned === choice.id) return true;
	if (choice.absoluteId && pinned === choice.absoluteId) return true;
	// «local» sul task = questa macchina, comunque si chiami.
	return Boolean(choice.absoluteId) && pinned === 'local';
}
