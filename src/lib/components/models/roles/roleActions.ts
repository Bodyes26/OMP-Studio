/** Scelte della pagina Ruoli: ognuna salva subito, con «Annulla». */
import { m } from '#lib/paraglide/messages.js';
import {
	modelSettingsStore as store,
	resolveCatalogModel,
	splitModelSelector
} from '#lib/stores/modelSettings.svelte.ts';
import type { CustomRoleMeta } from './roleCatalog.ts';

export function modelName(selector: string): string {
	const model = resolveCatalogModel(store.completeCatalog, selector);
	if (model) return model.name || model.id;
	const { base } = splitModelSelector(selector, store.knownSelectors);
	return base.slice(base.indexOf('/') + 1);
}

/** Valore mostrato nell'ambito di scrittura: il progetto eredita dal globale. */
export function shownValue(role: string): string {
	return store.activeRoleScope === 'session'
		? store.configuredRole(role).selector
		: store.roleValueInScope(role) || (store.activeRoleScope === 'project' ? store.configuredRole(role).selector : '');
}

export function chainOf(role: string): string[] {
	return store.draftConfig?.fallbackChains[role] ?? [];
}

export function setModel(role: string, selector: string) {
	const label = store.roleInfo(role).label;
	return store.applyNow(m.stg_roles_now_uses({ role: label, model: modelName(selector) }), () => {
		// Il livello di ragionamento scelto resta, anche quando il ruolo era ereditato.
		const current = shownValue(role);
		const level = current ? splitModelSelector(current, store.knownSelectors).thinking : null;
		store.setRoleModel(role, selector, level ?? 'auto');
	});
}

export function setThinking(role: string, level: string) {
	const label = store.roleInfo(role).label;
	return store.applyNow(m.stg_roles_thinking_set({ role: label, level }), () => {
		const current = shownValue(role);
		if (!current) return;
		store.setRoleModel(role, splitModelSelector(current, store.knownSelectors).base, level);
	});
}

/** Il ruolo torna a non avere un modello suo (nel progetto: eredita dal globale). */
export function clearRole(role: string, message: string) {
	return store.applyNow(message, () => store.removeRole(role));
}

export function addFallback(role: string, selector: string) {
	const label = store.roleInfo(role).label;
	return store.applyNow(m.stg_roles_fallback_added({ model: modelName(selector), role: label }), () =>
		store.addFallback(role, selector));
}

function writeChain(role: string, message: string, change: (list: string[]) => string[]) {
	return store.applyNow(message, () => {
		const config = store.draftConfig;
		if (!config || !store.canEditRoles || store.isRoleLocked(role)) return;
		config.fallbackChains = { ...config.fallbackChains, [role]: change([...chainOf(role)]) };
	});
}

export function replaceFallback(role: string, index: number, selector: string) {
	return writeChain(role, m.stg_roles_fallback_added({ model: modelName(selector), role: store.roleInfo(role).label }), (list) => {
		const level = splitModelSelector(list[index] ?? '', store.knownSelectors).thinking;
		list[index] = level ? `${selector}:${level}` : selector;
		return list;
	});
}

export function setFallbackThinking(role: string, index: number, level: string) {
	return writeChain(role, m.stg_roles_thinking_set({ role: store.roleInfo(role).label, level }), (list) => {
		const { base } = splitModelSelector(list[index], store.knownSelectors);
		list[index] = level === 'auto' ? base : `${base}:${level}`;
		return list;
	});
}

export function moveFallback(role: string, from: number, to: number) {
	return store.applyNow(m.stg_roles_order_updated(), () => store.moveFallback(role, from, to));
}

export function removeFallback(role: string, index: number) {
	return store.applyNow(m.stg_roles_fallback_removed(), () => store.removeFallback(role, index));
}

export function createRole(id: string, meta: CustomRoleMeta, selector: string) {
	return store.applyNow(m.stg_roles_created({ role: meta.label }), () => {
		store.setCustomRole(id, meta);
		const { base, thinking } = splitModelSelector(selector, store.knownSelectors);
		store.setRoleModel(id, base, thinking ?? 'auto');
	});
}

export function renameRole(id: string, patch: Partial<CustomRoleMeta>) {
	const info = store.roleInfo(id);
	const previous = store.customRoles[id] ?? { label: info.label, desc: info.desc, icon: 'pen-line' as const };
	return store.applyNow(m.stg_roles_renamed(), () => store.setCustomRole(id, { ...previous, ...patch }));
}

export function deleteRole(id: string) {
	const label = store.roleInfo(id).label;
	return store.applyNow(m.stg_roles_deleted({ role: label }), () => store.deleteRole(id));
}

export function setCycle(order: string[]) {
	return store.applyNow(m.stg_roles_rotation_updated(), () => store.setCycleOrder(order));
}
