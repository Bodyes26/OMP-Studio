/**
 * Catalogo delle funzioni di Studio di cui si conta l'uso (USO-001).
 *
 * L'elenco e' esplicito perche' la domanda a cui risponde e' anche «cosa non
 * uso mai»: una funzione assente da qui non puo' comparire tra le mai usate.
 * Nessun import: `ipc.ts` e `client.ts` lo caricano all'avvio.
 */
import type { BackendCommand } from '#lib/backend/commands.ts';

export const USAGE_AREAS = [
	'projects', 'branches', 'git', 'chat', 'files', 'previews', 'queue', 'companion', 'remote', 'app'
] as const;
export type UsageArea = (typeof USAGE_AREAS)[number];

/** Da dove arriva il gesto (USO-003). */
export const USAGE_SOURCES = ['main', 'companion', 'phone', 'computer', 'agent', 'auto'] as const;
export type UsageSource = (typeof USAGE_SOURCES)[number];

export const USAGE_FEATURES = {
	project_switch: 'projects',
	project_picker: 'projects',
	project_open: 'projects',
	project_create: 'projects',
	project_clone: 'projects',

	branch_parallel: 'branches',
	branch_switch: 'branches',
	branch_create: 'branches',
	branch_merge: 'branches',
	lane_create: 'branches',
	lane_switch: 'branches',
	lane_review: 'branches',
	lane_land: 'branches',
	lane_undo: 'branches',
	lane_agent: 'branches',

	git_diff: 'git',
	git_commit: 'git',
	git_push: 'git',
	git_pull: 'git',
	git_pr_create: 'git',
	git_pr_merge: 'git',
	git_ai_text: 'git',

	chat_message: 'chat',
	chat_attachment: 'chat',
	ask_answered: 'chat',
	ask_dismissed: 'chat',
	chat_slash: 'chat',
	chat_model: 'chat',
	chat_resume: 'chat',
	chat_new: 'chat',
	chat_plan: 'chat',
	chat_goal: 'chat',
	chat_loop: 'chat',
	chat_schedule: 'chat',
	chat_btw: 'chat',
	chat_fork: 'chat',
	chat_compact: 'chat',
	chat_handoff: 'chat',
	chat_dictation: 'chat',
	chat_capture: 'chat',
	chat_review: 'chat',

	file_open: 'files',
	file_quick_open: 'files',
	file_save: 'files',
	file_create: 'files',
	file_rename: 'files',
	file_trash: 'files',
	file_usages: 'files',
	file_compare: 'files',
	file_external: 'files',

	preview_create: 'previews',
	preview_open: 'previews',
	diagram_create: 'previews',
	diagram_open: 'previews',
	diagram_save: 'previews',
	design_create: 'previews',
	design_open: 'previews',
	design_window: 'previews',
	lab_create: 'previews',
	lab_open: 'previews',
	lab_restore: 'previews',
	lab_duplicate: 'previews',
	lab_export: 'previews',

	task_create: 'queue',
	task_run: 'queue',
	queue_open: 'queue',
	automation_open: 'queue',
	automation_activate: 'queue',
	automation_run_now: 'queue',
	automation_run: 'queue',

	companion_open: 'companion',
	companion_focus: 'companion',

	remote_command: 'remote',
	remote_handoff: 'remote',
	remote_capture: 'remote',
	machine_switch: 'remote',
	machine_pair: 'remote',
	tray_send: 'remote',
	tray_save: 'remote',
	agent_request: 'remote',

	panel_sidebar: 'app',
	surface_switch: 'app',
	settings_open: 'app',
	shortcut: 'app',
	shortcuts_help: 'app',
	quota_open: 'app',
	quota_reset: 'app',
	models_save: 'app',
	updates_open: 'app',
	journal_ask: 'app',
	rule_apply: 'app',
	stats_dashboard: 'app',
	wrapped_save: 'app'
} as const satisfies Record<string, UsageArea>;

export type UsageFeature = keyof typeof USAGE_FEATURES;

/**
 * Comandi del backend che partono solo da un gesto: `invoke` li conta quando
 * riescono. Fuori di proposito quelli che Studio chiama anche da solo (letture,
 * salute dei modelli, sincronizzazione fra copie): qui un poll conterebbe come
 * uso (USO-002).
 */
export const COMMAND_FEATURES: Partial<Record<BackendCommand, UsageFeature>> = {
	project_create_new: 'project_create',
	github_clone_repo: 'project_clone',
	git_branch_switch: 'branch_switch',
	git_branch_create_v2: 'branch_create',
	git_merge_into: 'branch_merge',
	git_merge_in_place: 'branch_merge',
	worktree_create: 'lane_create',
	worktree_land: 'lane_land',
	worktree_undo_land: 'lane_undo',
	git_commit: 'git_commit',
	git_push: 'git_push',
	git_pull: 'git_pull',
	pr_create: 'git_pr_create',
	pr_merge: 'git_pr_merge',
	git_commit_message_suggest: 'git_ai_text',
	pr_text_suggest: 'git_ai_text',
	review_turn: 'chat_review',
	path_create_file: 'file_create',
	path_create_directory: 'file_create',
	path_rename: 'file_rename',
	path_trash: 'file_trash',
	file_write: 'file_save',
	project_symbol_usages: 'file_usages',
	open_project_external: 'file_external',
	save_diagram: 'diagram_save',
	design_window_open: 'design_window',
	lab_prototype_create: 'lab_create',
	lab_prototype_duplicate: 'lab_duplicate',
	lab_git_restore: 'lab_restore',
	lab_export: 'lab_export',
	automations_activate: 'automation_activate',
	automations_run_now: 'automation_run_now',
	remote_create_handoff: 'remote_handoff',
	link_pair: 'machine_pair',
	link_pair_lan: 'machine_pair',
	tray_send: 'tray_send',
	tray_save: 'tray_save',
	usage_reset_redeem: 'quota_reset',
	save_model_config: 'models_save',
	save_project_model_roles: 'models_save',
	project_docs_ask: 'journal_ask',
	apply_rule_suggestion: 'rule_apply',
	stats_open_dashboard: 'stats_dashboard',
	wrapped_save_postcard: 'wrapped_save'
};

/** Comandi RPC verso omp che nascono da un gesto nella chat. */
export const RPC_FEATURES: Readonly<Record<string, UsageFeature | undefined>> = {
	btw: 'chat_btw',
	fork: 'chat_fork',
	branch: 'chat_fork',
	compact: 'chat_compact',
	handoff: 'chat_handoff',
	dictation_start: 'chat_dictation'
};
