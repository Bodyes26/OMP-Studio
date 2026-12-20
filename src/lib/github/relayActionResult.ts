import { SvelteMap } from 'svelte/reactivity';
import { emit } from '#lib/backend/ipc.ts';
import type { GithubActionProjectPrefs } from '#lib/stores/githubActions.ts';
import type { RemoteProject } from '$remote-protocol';

type ActionNotice = NonNullable<RemoteProject['actionNotices']>[number];
export const phoneActionNotices = new SvelteMap<string, ActionNotice[]>();

/** Snapshot ravvicinati vengono accorpati: conservare tutti gli esiti del giro,
 * non solo l'ultimo. Non e' uno storico da inoltrare dopo una riconnessione. */
export function relayActionResult(projectId: string, title: string, body: string, prefs: GithubActionProjectPrefs) {
	if (prefs.companion) {
		void emit('studio-action-result', { title, body }).catch(error => console.warn('Companion: GitHub Actions', error));
	}
	if (!prefs.remote) return;
	const id = crypto.randomUUID();
	phoneActionNotices.set(projectId, [...(phoneActionNotices.get(projectId) ?? []), { id, title, body }]);
	setTimeout(() => {
		const remaining = phoneActionNotices.get(projectId)?.filter(item => item.id !== id);
		if (remaining?.length) phoneActionNotices.set(projectId, remaining);
		else phoneActionNotices.delete(projectId);
	}, 60_000);
}
