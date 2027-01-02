/** Etichette condivise fra anteprima, elenco e dettaglio dei comandi. */
import { m } from '#lib/paraglide/messages.js';
import type { CommandCategory, CommandManifestEntry, ComposerZone } from '#lib/agent/commandCatalog/types.ts';

export const CATEGORY_LABELS: Record<CommandCategory, () => string> = {
	modes: m.settings_commands_cat_modes,
	models: m.settings_commands_cat_models,
	context: m.settings_commands_cat_context,
	session: m.settings_commands_cat_session,
	workspace: m.settings_commands_cat_workspace,
	tools: m.settings_commands_cat_tools,
	extensions: m.settings_commands_cat_extensions,
	info: m.settings_commands_cat_info,
	security: m.settings_commands_cat_security,
	app: m.settings_commands_cat_app
};

export const ZONE_LABELS: Record<ComposerZone, () => string> = {
	toolbar: m.stg_cmd_zone_left,
	right: m.stg_cmd_zone_right,
	machine: m.stg_cmd_zone_machine,
	statusLine: m.stg_cmd_zone_status
};

/** I controlli di Studio non sono comandi slash. */
export function slashName(entry: CommandManifestEntry): string | null {
	return entry.origin === 'control' ? null : `/${entry.id}`;
}
