// Catalogo dei comandi slash gestiti nativamente da OMP Studio (guscio GUI).
// Questi comandi vengono intercettati localmente da `handleGuiSlashCommand`
// in routes/+page.svelte e non vengono inoltrati a omp come prompt.

import type { AvailableCommand } from './wire';
import { m as msg } from '#lib/paraglide/messages.js';

export const STUDIO_SLASH_COMMANDS: AvailableCommand[] = [
	{
		name: 'new',
		get description() { return msg.ui_ts_commands_avvia_una_nuova_sessione_pulita_fa61(); },
		aliases: ['clear'],
		source: 'studio'
	},
	{
		name: 'resume',
		get description() { return msg.ui_ts_commands_riprende_una_sessione_precedente_o_apre_lo_d684(); },
		aliases: ['sessions'],
		source: 'studio',
		input: { hint: '[id]' }
	},
	{
		name: 'compact',
		get description() { return msg.ui_ts_commands_compatta_la_cronologia_e_il_contesto_della_2157(); },
		source: 'studio',
		input: {
			get hint() { return msg.l10n_agent_cmd_compact_hint(); }
		}
	},
	{
		name: 'handoff',
		get description() { return msg.ui_ts_commands_passa_il_riassunto_a_una_nuova_sessione_8ecf(); },
		source: 'studio',
		input: {
			get hint() { return msg.l10n_agent_cmd_handoff_hint(); }
		}
	},
	{
		name: 'handoff-local',
		get description() { return msg.l10n_agent_cmd_handoff_local_desc(); },
		source: 'studio'
	},
	{
		name: 'thinking',
		get description() { return msg.ui_ts_commands_imposta_il_livello_di_ragionamento_del_modello_7da6(); },
		aliases: ['reasoning'],
		source: 'studio',
		input: {
			get hint() { return msg.l10n_agent_cmd_thinking_hint(); }
		},
		subcommands: [
			{ name: 'off', get description() { return msg.l10n_agent_cmd_thinking_off(); } },
			{ name: 'minimal', get description() { return msg.l10n_agent_cmd_thinking_minimal(); } },
			{ name: 'low', get description() { return msg.l10n_agent_cmd_thinking_low(); } },
			{ name: 'medium', get description() { return msg.l10n_agent_cmd_thinking_medium(); } },
			{ name: 'high', get description() { return msg.l10n_agent_cmd_thinking_high(); } },
			{ name: 'xhigh', get description() { return msg.l10n_agent_cmd_thinking_xhigh(); } },
			{ name: 'max', get description() { return msg.l10n_agent_cmd_thinking_max(); } }
		]
	},
	{
		name: 'model',
		get description() { return msg.l10n_agent_cmd_model_desc(); },
		source: 'studio',
		input: { hint: '[next]' },
		subcommands: [
			{ name: 'next', get description() { return msg.ui_ts_commands_passa_al_modello_successivo_configurato_1c74(); } }
		]
	},
	{
		name: 'role',
		get description() { return msg.ui_ts_commands_apre_la_configurazione_ruoli_o_imposta_un_9162(); },
		aliases: ['roles'],
		source: 'studio',
		input: { hint: '[default|plan|smol|slow|vision|task|commit|advisor]' },
		subcommands: [
			{ name: 'default', get description() { return msg.ui_ts_commands_imposta_il_ruolo_default_chat_3385(); } },
			{ name: 'plan', get description() { return msg.ui_ts_commands_imposta_il_ruolo_architectural_plan_01f7(); } },
			{ name: 'smol', get description() { return msg.ui_ts_commands_imposta_il_ruolo_smol_fast_e7b1(); } },
			{ name: 'slow', get description() { return msg.ui_ts_commands_imposta_il_ruolo_slow_reasoning_a02e(); } },
			{ name: 'vision', get description() { return msg.ui_ts_commands_imposta_il_ruolo_vision_images_9f21(); } },
			{ name: 'task', get description() { return msg.ui_ts_commands_imposta_il_ruolo_task_subagents_20af(); } },
			{ name: 'commit', get description() { return msg.ui_ts_commands_imposta_il_ruolo_git_commit_2b53(); } },
			{ name: 'advisor', get description() { return msg.ui_ts_commands_imposta_il_ruolo_advisor_reviewer_d3fc(); } },
			{ name: 'next', get description() { return msg.l10n_agent_cmd_role_next_desc(); } }
		]
	},
	{
		name: 'name',
		get description() { return msg.ui_ts_commands_rinomina_la_sessione_corrente_9566(); },
		aliases: ['rename'],
		source: 'studio',
		input: {
			get hint() { return msg.l10n_agent_cmd_name_hint(); }
		}
	},
	{
		name: 'cost',
		get description() { return msg.ui_ts_commands_mostra_token_chiamate_a_strumenti_e_costi_0ebf(); },
		aliases: ['stats', 'status'],
		source: 'studio'
	},
	{
		name: 'git',
		get description() { return msg.l10n_agent_cmd_git_desc(); },
		aliases: ['branch'],
		source: 'studio'
	},
	{
		name: 'design',
		get description() { return msg.l10n_agent_cmd_design_desc(); },
		source: 'studio',
		input: { hint: '[design]' }
	},
	{
		name: 'settings',
		get description() { return msg.l10n_agent_cmd_settings_desc(); },
		aliases: ['setup', 'models'],
		source: 'studio'
	},
	{
		name: 'usage',
		get description() { return msg.l10n_agent_cmd_usage_desc(); },
		aliases: ['quota'],
		source: 'studio'
	},
	{
		name: 'switch',
		get description() { return msg.l10n_agent_cmd_switch_desc(); },
		source: 'studio'
	},
	{
		name: 'terminal',
		get description() { return msg.ui_ts_commands_passa_alla_visualizzazione_terminale_tui_d812(); },
		source: 'studio'
	},
	{
		name: 'changelog',
		get description() { return msg.ui_ts_commands_mostra_il_riepilogo_delle_novita_di_omp(); },
		aliases: ['whatsnew'],
		input: { hint: '[full]' },
		subcommands: [
			{ name: 'full', get description() { return msg.l10n_agent_cmd_changelog_full_desc(); } }
		],
		source: 'studio'
	},
	{
		name: 'help',
		get description() { return msg.ui_ts_commands_mostra_i_comandi_disponibili_nella_superficie_gui_88cd(); },
		source: 'studio'
	},
	{
		name: 'login',
		get description() { return msg.l10n_agent_cmd_login_desc(); },
		aliases: ['logout'],
		input: { hint: '[provider]' },
		source: 'studio'
	},
	{
		name: 'copy',
		get description() { return msg.ui_ts_commands_copia_l_intera_trascrizione_della_sessione_corrente_e2a0(); },
		source: 'studio'
	},
	{
		name: 'btw',
		get description() { return msg.ui_ts_commands_btw_description(); },
		source: 'studio',
		input: {
			get hint() { return msg.l10n_agent_cmd_btw_hint(); }
		}
	},
	{
		name: 'tree',
		get description() { return msg.ui_ts_commands_mostra_l_albero_e_lo_storico_delle_0376(); },
		source: 'studio'
	},
	{
		name: 'fork',
		get description() { return msg.ui_ts_commands_crea_una_nuova_diramazione_fork_della_sessione_8343(); },
		source: 'studio'
	},
	{
		name: 'plan',
		get description() { return msg.plan_command_description(); },
		source: 'studio',
		input: {
			get hint() { return msg.l10n_agent_cmd_plan_hint(); }
		}
	},
	{
		name: 'plan-review',
		get description() { return msg.plan_review_command_description(); },
		source: 'studio'
	},
	{
		// Ripetizione (variante B): il motore e' l'estensione studio-loop; la
		// GUI apre il composer in modalita' ripetizione o avvia `/loop …`.
		name: 'loop',
		get description() { return msg.loop_cmd_description(); },
		source: 'studio',
		input: { hint: "[N|10m|off] [--until|--while 'cmd'] [prompt]" }
	},
	{
		name: 'schedule',
		get description() { return msg.schedmsg_cmd_description(); },
		source: 'studio',
		input: { hint: '[2h30m|14:05|reset] [messaggio]' },
		subcommands: [
			{ name: 'list', get description() { return msg.schedmsg_cmd_list(); } },
			{ name: 'cancel', get description() { return msg.schedmsg_cmd_cancel(); } }
		]
	},
	{
		name: 'guided-goal',
		get description() { return msg.commands_guided_goal_desc(); },
		source: 'studio',
		input: { hint: '[idea]' }
	},
	{
		name: 'goal',
		get description() { return msg.commands_goal_desc(); },
		source: 'studio',
		input: {
			get hint() { return msg.l10n_agent_cmd_goal_hint(); }
		},
		subcommands: [
			{ name: 'set', get description() { return msg.commands_goal_desc(); } },
			{ name: 'show', get description() { return msg.commands_goal_show(); } },
			{ name: 'status', get description() { return msg.commands_goal_show(); } },
			{ name: 'pause', get description() { return msg.commands_goal_pause(); } },
			{ name: 'resume', get description() { return msg.commands_goal_resume(); } },
			{ name: 'drop', get description() { return msg.commands_goal_drop(); } },
			{ name: 'stop', get description() { return msg.commands_goal_drop(); } },
			{ name: 'budget', get description() { return msg.goal_slash_budget(); } }
		]
	},
	{
		name: 'drop',
		get description() { return msg.ui_ts_commands_apre_lo_storico_per_gestire_ed_eliminare_f7c8(); },
		source: 'studio'
	},
	{
		name: 'quit',
		get description() { return msg.ui_ts_commands_azzera_la_vista_attiva_e_avvia_una_1f33(); },
		aliases: ['exit'],
		source: 'studio'
	}
];

/** Trasporti interni delle estensioni di Studio: `/studio-plan` per `/plan` (Gate R36), `/studio-loop` per `/loop` (Gate R38), `/studio-goal` per le proposte dell'obiettivo guidato (Gate R39), `/studio-ask` per le domande riprese (ASK-033). */
const HIDDEN_EXTENSION_COMMANDS = new Set(['studio-plan', 'studio-loop', 'studio-goal', 'studio-ask']);

/**
 * Unisce i comandi nativi del guscio con quelli dinamici ricevuti da omp.
 * I comandi locali di Studio hanno precedenza in caso di collisione di nome.
 */
export function mergeCommands(
	studioCommands: AvailableCommand[],
	ompCommands: AvailableCommand[]
): AvailableCommand[] {
	const result: AvailableCommand[] = [...studioCommands];
	const seen = new Set<string>();

	for (const cmd of studioCommands) {
		seen.add(cmd.name.toLowerCase());
		if (cmd.aliases) {
			for (const alias of cmd.aliases) {
				seen.add(alias.toLowerCase());
			}
		}
	}

	for (const cmd of ompCommands) {
		// Comandi interni delle estensioni di Studio: li manda il guscio, non l'utente.
		if (HIDDEN_EXTENSION_COMMANDS.has(cmd.name.toLowerCase())) continue;
		const isSkill = cmd.source === 'skill' || cmd.name.startsWith('skill:');
		const cleanName = isSkill ? cmd.name.replace(/^skill:/, '') : cmd.name;
		const lowerClean = cleanName.toLowerCase();
		const lowerRaw = cmd.name.toLowerCase();

		if (!seen.has(lowerClean)) {
			seen.add(lowerClean);
			if (isSkill) {
				seen.add(lowerRaw);
				const aliases = [...(cmd.aliases || [])];
				if (!aliases.includes(cmd.name) && cmd.name !== cleanName) {
					aliases.push(cmd.name);
				}
				result.push({
					...cmd,
					name: cleanName,
					aliases,
					source: 'skill',
					input: cmd.input || { hint: 'arguments' }
				});
			} else {
				result.push({
					...cmd,
					source: cmd.source || 'omp'
				});
			}
		}
	}

	return result;
}
