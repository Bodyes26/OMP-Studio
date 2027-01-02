/** Nomi, descrizioni e icone dei ruoli: unica fonte per Ruoli, Task e selettori. */
import type { Component } from 'svelte';
import { m } from '#lib/paraglide/messages.js';
import {
	IconComment, IconRoleMap, IconBrain, IconAuto, IconRoleNetwork, IconViewPreview, IconCommit,
	IconRoleImage, IconFeather, IconRoleScale, IconRoleImagePlus, IconGlobe, IconPenLine,
	IconSparkles, IconBug, IconLab, IconPalette, IconBook, IconRoleAdvisor, IconLanguages
} from '#lib/icons.ts';

/** `you`: li scegli tu; `auto`: lavorano da soli. I ruoli non elencati sono dell'utente. */
export type RoleGroup = 'you' | 'auto' | 'own';

interface RoleCatalogEntry {
	id: string;
	group: RoleGroup;
	icon: Component;
	label: () => string;
	desc: () => string;
}

export const ROLE_CATALOG: readonly RoleCatalogEntry[] = [
	{ id: 'default', group: 'you', icon: IconComment, label: () => m.stg_roles_n_default(), desc: () => m.stg_roles_d_default() },
	{ id: 'plan', group: 'you', icon: IconRoleMap, label: () => m.stg_roles_n_plan(), desc: () => m.stg_roles_d_plan() },
	{ id: 'slow', group: 'you', icon: IconBrain, label: () => m.stg_roles_n_slow(), desc: () => m.stg_roles_d_slow() },
	{ id: 'smol', group: 'you', icon: IconAuto, label: () => m.stg_roles_n_smol(), desc: () => m.stg_roles_d_smol() },
	{ id: 'task', group: 'auto', icon: IconRoleNetwork, label: () => m.stg_roles_n_task(), desc: () => m.stg_roles_d_task() },
	{ id: 'advisor', group: 'auto', icon: IconViewPreview, label: () => m.stg_roles_n_advisor(), desc: () => m.stg_roles_d_advisor() },
	{ id: 'commit', group: 'auto', icon: IconCommit, label: () => m.stg_roles_n_commit(), desc: () => m.stg_roles_d_commit() },
	{ id: 'vision', group: 'auto', icon: IconRoleImage, label: () => m.stg_roles_n_vision(), desc: () => m.stg_roles_d_vision() },
	{ id: 'tiny', group: 'auto', icon: IconFeather, label: () => m.stg_roles_n_tiny(), desc: () => m.stg_roles_d_tiny() },
	{ id: 'judge', group: 'auto', icon: IconRoleScale, label: () => m.stg_roles_n_judge(), desc: () => m.stg_roles_d_judge() },
	{ id: 'image', group: 'auto', icon: IconRoleImagePlus, label: () => m.stg_roles_n_image(), desc: () => m.stg_roles_d_image() },
	{ id: 'web', group: 'auto', icon: IconGlobe, label: () => m.stg_roles_n_web(), desc: () => m.stg_roles_d_web() }
];

/** Icone fra cui scegliere per un ruolo dell'utente. */
export const CUSTOM_ROLE_ICONS = {
	'pen-line': IconPenLine,
	sparkles: IconSparkles,
	bug: IconBug,
	flask: IconLab,
	palette: IconPalette,
	book: IconBook,
	shield: IconRoleAdvisor,
	languages: IconLanguages
} as const satisfies Record<string, Component>;

export type CustomRoleIcon = keyof typeof CUSTOM_ROLE_ICONS;

/** Aspetto scelto dall'utente per un ruolo suo; vive solo in Studio, omp conosce l'id. */
export interface CustomRoleMeta {
	label: string;
	desc: string;
	icon: CustomRoleIcon;
}

export interface RoleInfo {
	id: string;
	label: string;
	desc: string;
	icon: Component;
	group: RoleGroup;
}

export function roleInfoFrom(id: string, custom?: CustomRoleMeta): RoleInfo {
	const known = ROLE_CATALOG.find((role) => role.id === id);
	if (known) return { id, label: known.label(), desc: known.desc(), icon: known.icon, group: known.group };
	return {
		id,
		label: custom?.label || id,
		desc: custom?.desc ?? '',
		icon: CUSTOM_ROLE_ICONS[custom?.icon ?? 'pen-line'],
		group: 'own'
	};
}

/** Identificatore per `@nome` ricavato dal nome scritto dall'utente. */
export function roleSlug(name: string): string {
	return name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
