import { getLocale } from '#lib/paraglide/runtime.js';
import { projectStore, normalizeProjectPath, type Project } from './projects.svelte';
import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { settingsStore } from './settings.svelte';
import { taskStore } from './tasks.svelte';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { githubStore } from './github.svelte';
import type { RepositoryIdentity } from './projectIdentity.ts';
import { groupByRepositoryPerMachine, repositoryIdentityOf, resolveGitIdentity } from './projectCopyIdentity.ts';
import { copyKeyOf, projectLinks } from './projectLinks.svelte.ts';
import { tileCopy } from './projectCopies.ts';
import { copyNeedsAttention } from './projectActivity.ts';
import { countQueuedAcrossCopies } from './remoteQueue.ts';

/**
 * Identità di una copia per la barra (R-MI-45). Prima lo stato git fresco di
 * *quella* macchina, che conferma o corregge; se non c'è ancora, l'ultima
 * identità nota (snapshot dell'host o record salvato), così la tessera è unita
 * dal primo disegno senza aspettare git e senza un clic.
 */
function identityOfCopy(project: Project, multiMachine: boolean): RepositoryIdentity {
	const path = project.canonicalProjectPath;
	if (!path) return {};
	void projectLinks.init();
	// `upstreamFor` distingue la macchina: due copie con lo stesso percorso su
	// macchine diverse non devono leggere la stessa riga di `upstreamByPath`.
	// La corsia può essere un worktree: la lettura git usa quella cartella,
	// l'identità resta del progetto, quindi si guardano entrambe le chiavi.
	const lanePath: string | null = project.lane.workspacePath ?? null;
	const status = githubStore.upstreamFor(project.machineId, path)
		?? (lanePath && lanePath !== (path as string)
			? githubStore.upstreamFor(project.machineId, lanePath)
			: null);
	const upstream = resolveGitIdentity(status, projectStore.knownIdentityOf(project));
	const { repoSlug } = upstream;
	// La regola vive in `projectCopyIdentity.ts`: la usa anche la proiezione
	// verso il relay, e barra e telefono devono fondere le stesse copie.
	return repositoryIdentityOf({
		canonicalProjectPath: path,
		upstream,
		// Nome attuale su GitHub: unisce la copia rimasta col nome di prima
		// di una rinomina (R-MI-32). Solo con progetti di altre macchine in
		// barra: su una macchina sola non c'è nulla da unire.
		canonicalSlug: repoSlug && multiMachine ? projectLinks.canonicalSlug(repoSlug) : null,
		multiMachine
	});
}

interface ListMemo {
	source: readonly Project[];
	key: string;
	value: Project[];
}

interface GroupsMemo {
	list: Project[];
	signature: string;
	decisions: unknown;
	canonical: unknown;
	/** Le decisioni salvate valgono dal punto di vista di questa macchina. */
	machineId: string | null | undefined;
	value: Project[][];
	byProject: Map<string, Project[]>;
}

interface UnifiedMemo {
	groups: Project[][];
	activeId: string | null;
	waiting: string;
	value: Project[];
}

function sameProjectRefs(a: readonly Project[], b: readonly Project[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function listKey(
	projects: readonly Project[],
	order: string,
	closing: readonly string[],
	locale: string,
	queued: Record<string, number> | null
): string {
	let key = `${order}\u0000${locale}\u0000${closing.join(',')}\u0000`;
	for (const p of projects) {
		const path = p.canonicalProjectPath;
		const count = queued && path ? queued[normalizeProjectPath(path).toLowerCase()] ?? 0 : 0;
		key += `${p.id}\u0001${p.external ? 1 : 0}\u0001${p.labDraft ? 1 : 0}\u0001${path ?? ''}\u0001${p.name}\u0001${p.machineId ?? ''}\u0001${p.lane.laneId}\u0001${p.lane.workspacePath ?? ''}\u0001${p.lane.agentState ?? ''}\u0001${p.lastOpened ?? 0}\u0001${p.identity?.repoSlug ?? ''}\u0001${p.identity?.rootCommit ?? ''}\u0001${count}\u0002`;
	}
	return key;
}

/**
 * Firme delle identità: legge gli stessi campi di `identityOfCopy` senza
 * rifare la risoluzione dei gruppi (PERF-020). Le decisioni e i nomi canonici
 * sono confrontati per riferimento nel chiamante.
 */
function identitySignature(projects: readonly Project[]): string {
	let signature = '';
	for (const p of projects) {
		const path = p.canonicalProjectPath;
		if (!path) {
			signature += `${p.id}\u0001\u0002`;
			continue;
		}
		const lanePath = p.lane.workspacePath ?? null;
		const status = githubStore.upstreamFor(p.machineId, path)
			?? (lanePath && lanePath !== (path as string) ? githubStore.upstreamFor(p.machineId, lanePath) : null);
		const known = projectStore.knownIdentityOf(p);
		signature += `${p.id}\u0001${path}\u0001${p.machineId ?? ''}\u0001${lanePath ?? ''}\u0001${status?.repoSlug ?? ''}\u0001${status?.rootCommit ?? ''}\u0001${known?.repoSlug ?? ''}\u0001${known?.rootCommit ?? ''}\u0002`;
	}
	return signature;
}

function copiesByProject(groups: Project[][]): Map<string, Project[]> {
	const byProject = new Map<string, Project[]>();
	for (const group of groups) {
		for (const project of group) {
			byProject.set(project.id, group.filter((other) => other.id !== project.id));
		}
	}
	return byProject;
}

/**
 * Vista ordinata dei progetti secondo `settingsStore.projectBar.order`.
 *
 * Il modulo esiste per rompere un ciclo di import: `tasks.svelte.ts` importa
 * `projects.svelte.ts` per seminare i default dei task, quindi
 * `projects.svelte.ts` non puo' importare `tasks.svelte.ts` per leggere la
 * coda (serve all'ordinamento `priority`). Questo file sta sopra entrambi e
 * li combina solo per la vista: `fixed`/`mru` restano l'array cosi' com'e',
 * `priority`/`alpha` sono proiezioni che non toccano mai `projectStore.projects`,
 * cosi' tornando a `fixed` l'ordine manuale e' intatto.
 */
class ProjectOrder {
	private listMemo: ListMemo | null = null;
	private groupsMemo: GroupsMemo | null = null;
	private unifiedMemo: UnifiedMemo | null = null;

	/**
	 * Le copie dello stesso repository raggruppate per identità (R-MI-12).
	 * La barra mostra una tessera per gruppo tramite `unified`; `list` resta
	 * l'elenco piatto perché molti chiamanti conoscono una sola copia e non
	 * devono cambiare.
	 */
	get groups(): Project[][] {
		// Si parte da `list`, non dall'array grezzo: la barra itera `unified` e
		// l'ordinamento scelto (alfabetico, priorità, recenti) deve valere anche lì.
		const list = this.list;
		const signature = identitySignature(list);
		const decisions = projectLinks.decisions;
		const canonical = projectLinks.canonical;
		const machineId = linkStore.status.machineId;
		const memo = this.groupsMemo;
		if (
			memo &&
			memo.list === list &&
			memo.signature === signature &&
			memo.decisions === decisions &&
			memo.canonical === canonical &&
			memo.machineId === machineId
		) {
			return memo.value;
		}
		const value = this.buildGroups(list);
		this.groupsMemo = {
			list,
			signature,
			decisions,
			canonical,
			machineId,
			value,
			byProject: copiesByProject(value)
		};
		return value;
	}

	private buildGroups(projects: Project[]): Project[][] {
		const multiMachine = projects.some((p) => Boolean(p.machineId && p.machineId !== LOCAL_MACHINE));
		const identities = projects.map((p) => identityOfCopy(p, multiMachine));
		// Un gruppo accoglie solo copie di macchine diverse (RV-F2): due cloni
		// locali dello stesso `origin`, o un worktree aperto come progetto,
		// restano due tessere come in 1.10.0.
		const machines = projects.map((p) => (p.machineId && p.machineId !== LOCAL_MACHINE ? p.machineId : null));
		const groups = groupByRepositoryPerMachine(identities.map((identity, index) => ({
			identity,
			machineId: machines[index]
		})));
		const edges: Array<{ a: number; b: number; at: number }> = [];
		const keys = projects.map(copyKeyOf);
		for (let a = 0; a < projects.length; a++) {
			const root = identities[a].rootCommit;
			if (!root || identities[a].repoSlug) continue;
			for (let b = a + 1; b < projects.length; b++) {
				if (identities[b].repoSlug || identities[b].rootCommit !== root) continue;
				// Lo stesso vincolo vale per l'arco del primo commit: due copie
				// della stessa macchina non si uniscono nemmeno dopo la conferma.
				if (machines[a] === machines[b]) continue;
				const decision = projectLinks.decisionFor(keys[a], keys[b]);
				if (decision?.same && decision.root === root.toLowerCase()) edges.push({ a, b, at: decision.at });
			}
		}
		// Il primo commit da solo non collega due coppie di fork.
		edges.sort((a, b) => b.at - a.at || keys[a.a].localeCompare(keys[b.a]) || keys[a.b].localeCompare(keys[b.b]));
		for (const { a, b } of edges) {
			const left = groups.find((group) => group.includes(a))!;
			const right = groups.find((group) => group.includes(b))!;
			if (left === right) continue;
			// La fusione non deve ricreare il gruppo che la regola per macchina ha
			// appena diviso: due copie della stessa macchina restano separate.
			if (left.some((i) => right.some((j) => machines[i] === machines[j]))) continue;
			if (left.some((i) => right.some((j) => projectLinks.isRefused(keys[i], keys[j])))) continue;
			left.push(...right);
			left.sort((i, j) => i - j);
			groups.splice(groups.indexOf(right), 1);
		}
		return groups.sort((a, b) => a[0] - b[0]).map((indices) => indices.map((index) => projects[index]));
	}

	/**
	 * Un progetto per repository. Se una copia del gruppo è quella mostrata,
	 * è lei; altrimenti quella che aspetta una risposta, poi l'ultima usata
	 * (R-MI-24, F18). Clic, Ctrl+Tab e Ctrl+N aprono quindi il lavoro da
	 * riprendere invece di una sessione vuota su un'altra macchina.
	 */
	get unified(): Project[] {
		const groups = this.groups;
		const activeId = projectStore.activeId;
		// Solo i gruppi con più copie consultano lo stato di attenzione: la
		// chiave lo legge una volta per tessera e riusa il risultato invariato.
		const waiting = groups
			.map((group) => group.length === 1 ? '' : group.map((p) => (copyNeedsAttention(p) ? '1' : '0')).join(''))
			.join('\u0002');
		const memo = this.unifiedMemo;
		if (memo && memo.groups === groups && memo.activeId === activeId && memo.waiting === waiting) {
			return memo.value;
		}
		const value = groups.map((group) => group.length === 1
			? group[0]
			: group.find((p) => p.id === activeId) ?? tileCopy(group, copyNeedsAttention) ?? group[0]
		);
		this.unifiedMemo = { groups, activeId, waiting, value };
		return value;
	}

	/**
	 * Totale del chip in barra: gli stessi gruppi del cassetto della coda, con il
	 * lavoro replicato fra le copie contato una volta (R-MI-13, F7). La coda di un
	 * progetto chiuso resta su disco e torna visibile riaprendolo.
	 */
	get totalQueued(): number {
		const queued = taskStore.queuedTasksByProject;
		let total = 0;
		for (const group of this.groups) {
			total += countQueuedAcrossCopies(group.map((p) =>
				p.canonicalProjectPath ? queued[normalizeProjectPath(p.canonicalProjectPath).toLowerCase()] ?? [] : []
			));
		}
		return total;
	}

	/** Le altre copie dello stesso progetto, per il segno nella tessera. */
	copiesOf(project: Project): Project[] {
		const groups = this.groups;
		const memo = this.groupsMemo;
		if (memo && memo.value === groups) {
			return memo.byProject.get(project.id) ?? [];
		}
		const group = groups.find((members) => members.some((p) => p.id === project.id));
		return group ? group.filter((p) => p.id !== project.id) : [];
	}

	/** Sposta una tessera, con tutte le sue copie, prima o dopo un'altra. */
	move(id: string, targetId: string, position: 'before' | 'after'): void {
		const groups = this.groups;
		const moved = groups.find((group) => group.some((p) => p.id === id));
		const target = groups.find((group) => group.some((p) => p.id === targetId));
		if (!moved || !target || moved === target) return;
		projectStore.moveProjects(moved.map((p) => p.id), target.map((p) => p.id), position);
	}

	/** Sposta una tessera di un posto a sinistra (-1) o a destra (+1). */
	shift(id: string, delta: -1 | 1): void {
		const groups = this.groups;
		const index = groups.findIndex((group) => group.some((p) => p.id === id));
		const target = index === -1 ? undefined : groups[index + delta];
		if (target) this.move(id, target[0].id, delta < 0 ? 'before' : 'after');
	}

	get list(): Project[] {
		// Le tessere in chiusura remota restano fuori finche' l'host conferma
		// (R-MI-88): spariscono al clic e tornano sole se la chiusura fallisce.
		// Prima del disco la barra disegna l'istantanea delle schede (PF-A1);
		// tutto il resto di Studio legge `projectStore.projects`.
		const source = projectStore.tabsProjects;
		const order = settingsStore.projectBar.order;
		const closing = projectStore.closingRemote;
		const queued = order === 'priority' ? taskStore.queuedCountByProject : null;
		const key = listKey(source, order, closing, getLocale(), queued);
		const memo = this.listMemo;
		if (memo && memo.key === key && sameProjectRefs(memo.source, source)) return memo.value;

		const projects = source.filter((p) => !p.external && !closing.includes(p.id));
		let value: Project[];

		if (order === 'alpha') {
			value = [...projects].sort((a, b) => a.name.localeCompare(b.name, getLocale()));
		} else if (order === 'priority') {
			const entries = projects.map((p, index) => {
				const count = p.canonicalProjectPath
					? queued?.[normalizeProjectPath(p.canonicalProjectPath).toLowerCase()] ?? 0
					: 0;
				let rank: number;
				if (p.lane.agentState === 'attention') rank = 0;
				else if (count > 0) rank = 1;
				else if (p.lane.agentState === 'working') rank = 2;
				else rank = 3;
				return { p, index, rank, queued: count };
			});
			entries.sort((a, b) => {
				if (a.rank !== b.rank) return a.rank - b.rank;
				// A parita' di fascia, la coda piu' numerosa viene prima.
				if (a.rank === 1 && a.queued !== b.queued) return b.queued - a.queued;
				// A pari merito l'ordine manuale (indice originale) resta stabile.
				return a.index - b.index;
			});
			value = entries.map((entry) => entry.p);
		} else {
			// 'fixed': l'ordine manuale e' l'unica verita'. 'mru': l'array e' gia'
			// mantenuto in ordine da `projectStore.setActive`.
			value = projects;
		}

		this.listMemo = { source, key, value };
		return value;
	}
}

export const projectOrder = new ProjectOrder();
