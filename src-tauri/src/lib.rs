pub mod automations;
mod desktop_presence;
#[macro_use]
pub mod i18n;
use automations::{
    automations_activate, automations_acknowledge, automations_ai_pending, automations_ai_update,
    automations_cancel, automations_delete, automations_event,
    automations_export, automations_extend_wait, automations_host_handshake, automations_import,
    automations_output, automations_preview,
    automations_project_pending, automations_project_result,
    automations_resume_admission, automations_resume_release, automations_run_now,
    automations_save_draft, automations_secret_delete, automations_secret_put,
    automations_set_state, automations_settings, automations_snapshot, automations_title_claim,
    automations_title_release, automations_update_context,
};
use desktop_presence::{
    desktop_presence_authorize_exit, desktop_presence_get_active_jobs, desktop_presence_get_state,
    desktop_presence_hide_main, desktop_presence_open_automations, desktop_presence_prepare_exit,
    desktop_presence_request_close, desktop_presence_request_exit, desktop_presence_respond_close,
    desktop_presence_respond_exit, desktop_presence_set_attention, desktop_presence_set_locale,
    desktop_presence_show_main, desktop_presence_update_settings,
};
mod design;
mod diagrams;
mod external_open;
use external_open::{external_open_take, external_route_many, PendingOpens};
mod file_watch;
use file_watch::file_watch_set;
mod fs_atomic;
mod keep_awake;
mod agent_access;
mod link;
mod lanes_store;
use lanes_store::{lanes_store_backup, lanes_store_read, lanes_store_write_atomic};
pub mod lane_bridge;
mod pace;
mod pace_memory;
use lane_bridge::lane_bridge_respond;
mod github;
use github::{
    git_sync_repo, git_upstream_status, github_clone_repo, project_create_new,
    github_get_actions_jobs, github_get_actions_status, github_get_actions_workflows,
    github_get_status, github_install_cli, github_list_remote_repos,
    github_logout, github_set_token, github_use_gh_cli, project_detect_github_remotes,
};
pub mod process_tree;
use process_tree::{lane_processes_list, lane_processes_stop};
mod previews;
use previews::{file_stat_many, preview_file_mtime, studio_preview_ack};
mod pty;
use pty::{
    pty_close, pty_force_kill, pty_open, pty_resize, pty_session_info, pty_write, PtyManager,
};
mod rpc;
use rpc::{
    force_kill_session, rpc_abort, rpc_close, rpc_diagnostics, rpc_force_kill, rpc_open,
    rpc_open_lab, rpc_remote_chats, rpc_send, rpc_set_prewalk, rpc_write_hang_report, rpc_cleanup_automation_sessions,
    RpcManager,
};
mod projects;
mod task_context;
#[cfg(test)]
mod test_fs;
use projects::{
    file_git_head, file_git_rev, file_read, file_read_bytes, file_write, git_current_branch,
    media_read_bytes,
    git_diff_stats,
    git_last_commit, git_recent_commits, git_working_numstat, path_create_directory,
    path_create_file, path_rename, path_trash, preview_file, project_content_search,
    project_files_list, project_files_search, project_git_ignored, project_git_status,
    project_tasks_read, project_tasks_unwatch, project_tasks_watch, project_tasks_write,
    project_canonicalize_child_dir, resolve_project_file, tree_read, fs_browse, worktree_apply_allowlist, worktree_create,
    worktree_delete_lane_branch,
    worktree_inspect, worktree_land, worktree_list, worktree_profile_scan, worktree_remove,
    worktree_review_inspect, worktree_undo_land,
    worktree_close_branch, worktree_closed_restore, worktree_closed_undo, worktree_closed_delete_remote,
    worktree_republish_branch, worktree_commit_contained, worktree_closed_list,
    worktree_lane_integration_state, worktree_lane_unintegrated_summary,
    worktree_attach_branch, worktree_list_branches,
};
mod omp_ops;
mod session_move;
use omp_ops::{
    check_omp_update, get_omp_changelog_status, get_omp_version, mark_omp_changelog_seen,
    omp_update_remote_report, omp_update_remote_start, omp_update_remote_status,
    omp_user_theme, provider_hosts, read_historical_session_messages, run_omp_update,
    session_credential_pins, sessions_list, sessions_search, sweep_stale_logs, theme_apply,
    usage_reset_list, usage_reset_redeem, usage_snapshot,
};
mod stats_ops;
use stats_ops::{stats_open_dashboard, stats_summary, stats_sync};
mod usage_ops;
use usage_ops::{usage_clear, usage_record, usage_report, usage_set_enabled};
mod downloads;
use downloads::save_diagram;
mod wrapped_ops;
use wrapped_ops::{stats_wrapped, wrapped_save_postcard};
mod studio_updater;
use studio_updater::{
    cancel_studio_update_download, check_studio_update, fetch_update_changelog, get_studio_version,
    install_studio_update_and_restart, start_studio_update_download, studio_restart,
    studio_update_remote_report, studio_update_remote_start, studio_update_remote_status,
    StudioUpdaterState,
};
mod models_ops;
mod free_models;
use free_models::{
    free_models_connect_provider, free_models_disconnect_provider, free_models_enable_provider,
    free_models_probe, free_models_refresh, free_models_resolve_conflict,
    free_models_set_order, free_models_set_provider_excluded, free_models_set_settings, free_models_state,
};
mod provider_auth;
use provider_auth::{check_provider_authentication, get_provider_authentication_states, record_provider_authentication};
use models_ops::{
    apply_model_fixes, check_model_health, get_auth_accounts, get_available_models_catalog,
    get_agent_model_overrides, get_cache_warming_setting, get_custom_providers, get_model_config, get_model_providers,
    get_models_catalog, get_prewalk_settings, get_role_suggestions, get_subagent_model_settings,
    probe_model_server, refresh_model_provider, refresh_models_catalog, remove_agent_model_override, remove_auth_account, save_custom_providers,
    save_model_config, save_project_model_roles, set_agent_model_override, set_cache_warming_setting, set_prewalk_settings,
    set_model_role_storage, set_startup_model_preset, set_subagent_model_settings,
};
pub(crate) mod path_lookup;
mod setup;
mod workstation;
use setup::{
    detect_project_roots, install_nerd_font, install_omp, setup_apply_config, setup_detect_tools,
    setup_progress_get, setup_progress_set, setup_status,
};
mod setup_roles;
use setup_roles::setup_propose_roles;
mod alerts;
use alerts::{clear_app_attention, init_windows_aumid, set_app_attention};
mod project_notifications;
use project_notifications::{dismiss_project_notifications, send_project_notification};
mod system_idle;
use system_idle::system_idle_seconds;
mod main_window;
mod stage;
mod window_icon;
mod system_fonts;
mod perf_trace;
use perf_trace::perf_trace_append;
mod perf_flags;
mod git_env;
mod git_ai;
mod git_read;
mod git_state;
pub mod git_branches;
use git_state::{
    git_state_fingerprint, git_state_fingerprints, git_state_refresh, git_state_snapshot, git_state_unwatch,
    git_state_watch,
};
mod studio_log;
use studio_log::{studio_log_append, studio_log_path};
mod external;
use external::open_project_external;
mod rules_ops;
use rules_ops::{
    analyze_project_friction, apply_rule_suggestion, create_project_agents_md,
    get_project_context,
};
mod directives_ops;
use directives_ops::{
    analyze_task_directives_friction, generate_task_directive_ai, refine_task_directive_ai,
};
mod capture;
mod prompt_helper_ops;
mod apple_model;
mod local_intelligence;
mod suggestions_ops;
mod fixed_suggestions_ops;
mod turn_review_ops;
use suggestions_ops::generate_prompt_suggestions;
use fixed_suggestions_ops::generate_fixed_suggestions;
mod lane_naming_ops;
use lane_naming_ops::generate_lane_name;
mod task_title_ops;
use task_title_ops::{background_job_cancel, generate_task_title};
mod journal_ops;
use journal_ops::project_docs_ask;
pub mod session_index;
use session_index::{session_index_refresh, session_index_untitled, session_title_save};
mod companion_ops;
use companion_ops::{
    companion_prewarm, fit_companion_to_content, get_companion_state, hide_companion_window,
    init_global_shortcut, parse_quick_task_ai, persist_companion_geometry, set_companion_pinned,
    toggle_companion_window, track_companion_geometry, get_companion_shortcut,
    set_companion_shortcut,
};

mod doctor_ops;
use doctor_ops::run_studio_doctor;
mod mac_permissions;
mod subagent_cost;
use subagent_cost::session_subagent_cost;
mod subagent_trace;
mod subagent_transcript;
use subagent_trace::session_subagent_trace;
use subagent_transcript::session_subagent_transcript;

pub mod lab;
use lab::{
    lab_export, lab_git_commit, lab_git_files_at, lab_git_log, lab_git_restore, lab_index_list,
    lab_index_remove, lab_index_update, lab_meta_read, lab_paths, lab_preview_publish,
    lab_preview_publish_shared, lab_preview_status_write, lab_preview_unpublish,
    lab_prototype_associate, lab_prototype_create, lab_prototype_duplicate, lab_watch_start,
    lab_watch_stop, lab_workspace_exists, lab_workspace_snapshot, studio_preview_publish,
};
pub mod chat_attachments;
use chat_attachments::{
    chat_attachment_read_image, cleanup_chat_attachments, stage_chat_attachment,
};
mod chat_receipts;
use chat_receipts::{
    chat_draft_delete, chat_draft_list, chat_draft_save, chat_receipt_lookup,
};
mod copy_compare;
mod tray;
pub mod remote;
use remote::{
    remote_capture_studio_window, remote_command_result, remote_create_handoff,
    remote_frontend_ready, remote_get_status, remote_list_phones, remote_open_machines_window,
    remote_pair, remote_publish_chat_event, remote_publish_state, remote_set_capture_permission,
    remote_set_enabled, remote_set_machine_name, remote_unpair,
};

use tauri::Manager;

/// Riporta la finestra principale al minimo dichiarato in `tauri.conf.json`.
/// Il minimo nativo limita solo il trascinamento dei bordi: il ripristino da
/// massimizzata applica il rettangolo salvato da window-state anche se e' piu'
/// piccolo (es. 486x240 dopo un trascinamento accidentale della topbar).
fn enforce_main_min_size(window: &tauri::Window) {
    let app = window.app_handle();
    let Some((min_w, min_h)) = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .and_then(|w| Some((w.min_width?, w.min_height?)))
    else {
        return;
    };
    let window = window.clone();
    // Differito al giro successivo del loop: dentro l'evento Resized, e nel ciclo
    // modale di spostamento, un set_size sincrono rientrerebbe nei gestori
    // (incluso quello di window-state) mentre sono ancora attivi.
    let _ = app.run_on_main_thread(move || {
        if window.is_maximized().unwrap_or(true)
            || window.is_minimized().unwrap_or(true)
            || window.is_fullscreen().unwrap_or(true)
        {
            return;
        }
        let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
            return;
        };
        if size.width == 0 || size.height == 0 {
            return;
        }
        let logical = size.to_logical::<f64>(scale);
        if logical.width + 0.5 >= min_w && logical.height + 0.5 >= min_h {
            return;
        }
        let _ = window.set_size(tauri::LogicalSize::new(
            logical.width.max(min_w),
            logical.height.max(min_h),
        ));
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Il custode del posto non inizializza Tauri, plugin o finestre.
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--studio-pace-lease")) {
        return pace::helper();
    }
    // PF-0.1: l'origine della colonna «+secondi dall'avvio» si fissa qui, prima
    // di qualunque modulo di `setup`; il sink delle righe nasce con
    // `perf_trace::init` poche righe dopo, quindi le misure del setup trovano
    // gia' l'orologio giusto.
    perf_trace::start();
    tauri::Builder::default()
        .manage(PtyManager::new())
        .manage(RpcManager::new())
        .manage(link::LinkManager::default())
        .manage(StudioUpdaterState::new())
        .manage(diagrams::DiagramWatcherState::new())
        .manage(projects::ProjectTasksState::new())
        .manage(PendingOpens::default())
        // Una WebView che si ricarica perde i suoi Channel: le sessioni agente
        // restano vive e la finestra ricaricata le riprende (`rpc_open`, MI02).
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                use tauri::Manager;
                let label = webview.label().to_owned();
                if label == main_window::LABEL {
                    stage::close_all(webview.app_handle());
                }
                if let Some(manager) = webview.try_state::<RpcManager>() {
                    manager.detach_window(&label);
                }
                if let Some(manager) = webview.try_state::<PtyManager>() {
                    manager.detach_window(&label);
                }
                // Le iscrizioni del collegamento hanno un `Channel` morto dopo la
                // ricarica: continuerebbero a spedirvi ogni frame remoto e sul
                // peer la sessione non diventerebbe mai orfana (S1-rpc-02/C1).
                if let Some(manager) = webview.try_state::<link::LinkManager>() {
                    manager.detach_window(&label);
                }
                // Gli osservatori dei file della WebView di prima non hanno piu'
                // un editor che li chiede (F11-E4).
                crate::file_watch::detach_window(webview.app_handle(), &label);
                // I comandi degli agenti esterni aspettano questa finestra:
                // ricaricata, rispondono «non pronta» fino al nuovo ascolto.
                agent_access::detach_window(webview.app_handle(), &label);
            }
        })
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            // "Apri con… Studio" con Studio gia' aperto: il file arriva qui come
            // argomento della seconda istanza (EXT-002).
            let paths = external_open::paths_from_args(&args, std::path::Path::new(&cwd));
            if !paths.is_empty() {
                external_open::enqueue(app, paths);
                return;
            }
            if let Some(window) = main_window::window(app) {
                // Nascosta nell'area di notifica: un nuovo avvio (icona fissata nella
                // taskbar, menu Start) e' l'utente che vuole riaprire Studio, e senza
                // finestra non ci sarebbe nemmeno un pulsante da far lampeggiare.
                if !window.is_visible().unwrap_or(true) {
                    let _ = desktop_presence::show_main_window(app);
                    return;
                }
                // Se la finestra e' ridotta a icona, ripristinala. Mai chiamare
                // `set_focus()` incondizionatamente: se l'utente sta scrivendo in
                // un'altra applicazione e un processo figlio (agente, build, test)
                // tenta di avviare una seconda istanza, ruberebbe la finestra attiva
                // del sistema operativo interrompendo la digitazione. Un flash
                // informativo sulla barra delle applicazioni e' sufficiente e sicuro.
                let _ = window.unminimize();
                let _ =
                    window.request_user_attention(Some(tauri::UserAttentionType::Informational));
            }
        }))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::DECORATIONS,
                )
                // La Companion ha una persistenza propria (`companion_ops`) con
                // due modalita': centrata in Spotlight, a coordinate fisse in
                // Widget. Lasciarla al plugin significava due proprietari della
                // stessa geometria e la finestra riaperta a sorpresa all'avvio.
                .with_denylist(&["companion"])
                .build(),
        )
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            system_fonts::list_monospace_fonts,
            pace::pace_snapshot,
            pace::pace_action,
            link::link_status,
            link::link_reset_identity,
            link::link_activity,
            link::link_audit,
            link::link_configure,
            link::link_pairing_code,
            link::link_pair,
            link::link_discovery_start,
            link::link_discovery_stop,
            link::link_pair_lan,
            link::link_pair_lan_answer,
            link::devices_set_name,
            link::devices_set_server,
            link::server_setup::devices_check_server,
            link::server_setup::devices_save_server_files,
            link::remote_create_phone_code,
            link::remote_revoke_device,
            link::link_permissions,
            link::link_revoke,
            link::link_invoke,
            link::link_reconnect_now,
            link::streams::link_open_rpc,
            link::streams::link_open_pty,
            link::host::link_host_action,
            link::host::link_command_result,
            link::host::link_command_alive,
            link::host::link_publish_state,
            link::host::link_host_states,
            link::forward::link_forward_open,
            link::forward::link_forward_close,
            link::forward::link_forward_window,
            link::exec::exec_start,
            link::exec::exec_nightly_ready,
            link::omp_settings::omp_sync_preferences,
            link::omp_settings::omp_sync_snapshot,
            link::omp_settings::omp_sync_apply,
            session_move::session_move_export,
            session_move::session_move_import,
            session_move::session_move_manifest,
            session_move::session_move_redirect,
            session_move::session_move_recover,
            github::copies::copy_receive_lane_branch,
            link::exec::exec_status,
            link::exec::exec_cancel,
            link::exec::exec_artifact_chunk,
            link::exec::exec_jobs,
            link::exec::exec_job_log,
            link::exec::exec_job_cancel,
            lane_bridge_respond,
            agent_access::agent_access_status,
            agent_access::agent_access_set_enabled,
            agent_access::agent_access_create_client,
            agent_access::agent_access_update_client,
            agent_access::agent_access_revoke_client,
            agent_access::agent_access_frontend_ready,
            agent_access::agent_access_command_result,
            agent_access::agent_access_command_alive,
            perf_trace_append,
            automations::studio_composer_ready,
            studio_log_append,
            studio_log_path,
            pty_open,
            pty_write,
            pty_resize,
            pty_close,
            pty_force_kill,
            pty_session_info,
            rpc_open,
            rpc_open_lab,
            rpc_send,
            rpc_remote_chats,
            rpc_close,
            rpc_set_prewalk,
            rpc_diagnostics,
            rpc_write_hang_report,
            rpc_abort,
            rpc_force_kill,
            force_kill_session,
            tree_read,
            fs_browse,
            project_files_list,
            project_files_search,
            project_content_search,
            task_context::task_context_sources,
            projects::symbol_usages::project_symbol_usages,
            path_create_file,
            path_create_directory,
            path_rename,
            path_trash,
            file_read,
            file_read_bytes,
            media_read_bytes,
            file_write,
            file_git_head,
            project_git_status,
            project_git_ignored,
            git_last_commit,
            git_recent_commits,
            git_current_branch,
            git_working_numstat,
            git_diff_stats,
            git_state_snapshot,
            git_state_refresh,
            git_state_unwatch,
            git_state_watch,
            git_state_fingerprint,
            git_state_fingerprints,
            file_git_rev,
            git_branches::commands::git_branches_overview,
            git_branches::panel::git_panel_read,
            git_branches::commands::git_branch_switch,
            git_branches::commands::git_branch_create_v2,
            git_branches::commands::git_branch_rename,
            git_branches::commands::git_branch_delete,
            git_branches::commands::git_branch_track,
            git_branches::commands::git_branch_set_base,
            git_branches::commands::git_branch_diff,
            git_branches::commands::git_commit,
            git_branches::commands::git_pull,
            git_branches::commands::git_push,
            git_branches::commands::git_operation_state,
            git_branches::commands::git_operation_continue,
            git_branches::commands::git_operation_abort,
            git_branches::commands::git_merge_into,
            git_branches::commands::git_merge_in_place,
            github::pulls::pr_capability,
            github::pulls::pr_status,
            github::pulls::pr_create,
            github::pulls::pr_merge,
            git_ai::git_commit_message_suggest,
            git_ai::pr_text_suggest,
            preview_file,
            project_tasks_read,
            project_tasks_write,
            project_tasks_watch,
            project_tasks_unwatch,
            projects::relink::project_relink_scan,
            projects::relink::project_paths_check,
            project_canonicalize_child_dir,
            resolve_project_file,
            external_open_take,
            external_route_many,
            file_watch_set,
            worktree_inspect,
            worktree_create,
            worktree_list,
            worktree_remove,
            worktree_profile_scan,
            worktree_apply_allowlist,
            worktree_review_inspect,
            worktree_land,
            worktree_undo_land,
            worktree_close_branch,
            worktree_closed_restore,
            worktree_closed_undo,
            worktree_closed_delete_remote,
            worktree_republish_branch,
            worktree_commit_contained,
            worktree_closed_list,
            worktree_delete_lane_branch,
            worktree_lane_unintegrated_summary,
            worktree_lane_integration_state,
            worktree_attach_branch,
            worktree_list_branches,
            lane_processes_list,
            lane_processes_stop,
            lanes_store_read,
            lanes_store_write_atomic,
            lanes_store_backup,
            usage_snapshot,
            usage_reset_list,
            usage_reset_redeem,
            sessions_list,
            sessions_search,
            session_credential_pins,
            session_subagent_cost,
            session_subagent_trace,
            session_subagent_transcript,
            read_historical_session_messages,
            get_omp_version,
            check_omp_update,
            run_omp_update,
            omp_update_remote_start,
            omp_update_remote_status,
            omp_update_remote_report,
            get_omp_changelog_status,
            mark_omp_changelog_seen,
            theme_apply,
            omp_user_theme,
            provider_hosts,
            get_studio_version,
            check_studio_update,
            fetch_update_changelog,
            start_studio_update_download,
            cancel_studio_update_download,
            install_studio_update_and_restart,
            studio_update_remote_start,
            studio_update_remote_status,
            studio_update_remote_report,
            studio_restart,
            get_model_config,
            save_model_config,
            save_project_model_roles,
            get_models_catalog,
            get_available_models_catalog,
            refresh_models_catalog,
            get_custom_providers,
            save_custom_providers,
            probe_model_server,
            get_model_providers,
            get_auth_accounts,
            remove_auth_account,
            refresh_model_provider,
            check_model_health,
            apply_model_fixes,
            get_role_suggestions,
            get_cache_warming_setting,
            set_cache_warming_setting,
            get_prewalk_settings,
            set_prewalk_settings,
            get_subagent_model_settings,
            set_subagent_model_settings,
            get_agent_model_overrides,
            remove_agent_model_override,
            set_agent_model_override,
            set_startup_model_preset,
            set_model_role_storage,
            free_models_state,
            free_models_refresh,
            free_models_probe,
            free_models_set_settings,
            free_models_set_order,
            free_models_set_provider_excluded,
            free_models_resolve_conflict,
            free_models_enable_provider,
            free_models_connect_provider,
            free_models_disconnect_provider,
            setup_status,
            setup_apply_config,
            setup_detect_tools,
            workstation::workstation_versions,
            workstation::workstation_local_report,
            setup_progress_get,
            setup_progress_set,
            setup_propose_roles,
            run_studio_doctor,
            mac_permissions::macos_permissions,
            mac_permissions::open_permission_pane,
            install_omp,
            install_nerd_font,
            detect_project_roots,
            set_app_attention,
            clear_app_attention,
            open_project_external,
            get_project_context,
            create_project_agents_md,
            analyze_project_friction,
            apply_rule_suggestion,
            generate_task_directive_ai,
            refine_task_directive_ai,
            analyze_task_directives_friction,
            generate_prompt_suggestions,
            generate_fixed_suggestions,
            turn_review_ops::review_turn,
            local_intelligence::local_model_available,
            local_intelligence::generate_local_text,
            prompt_helper_ops::run_prompt_helper,
            capture::capture_request,
            capture::capture_set_shortcut,
            capture::capture_overlay_context,
            capture::capture_overlay_commit,
            capture::capture_overlay_cancel,
            prompt_helper_ops::cancel_prompt_helper,
            generate_lane_name,
            generate_task_title,
            background_job_cancel,
            project_docs_ask,
            session_index_refresh,
            session_index_untitled,
            session_title_save,
            companion_prewarm,
            toggle_companion_window,
            get_companion_shortcut,
            set_companion_shortcut,
            hide_companion_window,
            fit_companion_to_content,
            get_companion_state,
            set_companion_pinned,
            parse_quick_task_ai,
            github_get_status,
            github_set_token,
            github_logout,
            github_use_gh_cli,
            github_install_cli,
            project_detect_github_remotes,
            github_list_remote_repos,
            github_clone_repo,
            github::repos::github_cancel_clone,
            project_create_new,
            git_upstream_status,
            github::identity::github_canonical_repo,
            github::identity::github_update_origin,
            git_sync_repo,
            github::turn_commit::git_turn_snapshot,
            github::turn_commit::git_turn_commit,
            github::turn_commit::copy_commit_pending,
            github::copies::copy_sync_heads,
            github::copies::copy_sync_bundle,
            github::copies::copy_sync,
            github::copies::copy_wip_snapshot,
            github::copies::copy_wip_receive,
            github::copies::copy_wip_finish,
            github::restore::git_recover_pending_restore,
            github::copies::copy_wip_bundle,
            github::copies::copy_sync_bundle_chunk,
            github::copies::copy_design_bundle,
            github::copies::copy_wip_bundle_chunk,
            github::copies::copy_wip_estimate,
            github::copies::git_fast_forward_upstream,
            github_get_actions_status,
            github_get_actions_jobs,
            github_get_actions_workflows,
            lab_paths,
            lab_prototype_create,
            lab_index_list,
            lab_index_update,
            lab_index_remove,
            lab_prototype_associate,
            lab_prototype_duplicate,
            lab_git_commit,
            lab_git_log,
            lab_git_files_at,
            lab_git_restore,
            lab_workspace_snapshot,
            lab_workspace_exists,
            lab_meta_read,
            lab_preview_status_write,
            lab_watch_start,
            lab_watch_stop,
            lab_export,
            lab_preview_publish_shared,
            lab_preview_publish,
            lab_preview_unpublish,
            studio_preview_publish,
            studio_preview_ack,
            save_diagram,
            preview_file_mtime,
            file_stat_many,
            design::design_overview,
            design::design_history,
            design::design_changes,
            design::design_mark,
            design::design_claim,
            design::design_release,
            design::design_requests,
            design::design_shot,
            design::design_files,
            design::design_storage_set,
            design::design_window_open,
            design::design_window_args,
            stage::stage_open,
            stage::stage_args,
            stage::stage_bounds,
            stage::stage_visible,
            stage::stage_focus,
            stage::stage_snapshot,
            stage::stage_close,
            stage_chat_attachment,
            cleanup_chat_attachments,
            chat_attachment_read_image,
            chat_receipt_lookup,
            chat_draft_save,
            chat_draft_list,
            chat_draft_delete,
            copy_compare::compare_file_side,
            tray::tray_send,
            tray::tray_put,
            tray::tray_cancel_incoming,
            tray::tray_outcome,
            tray::tray_snapshot,
            tray::tray_take,
            tray::tray_save,
            tray::tray_attached,
            tray::tray_discard,
            tray::tray_cancel,
            remote_get_status,
            remote_frontend_ready,
            remote_pair,
            remote_set_enabled,
            remote_set_machine_name,
            remote_unpair,
            remote_publish_state,
            remote_command_result,
            remote_publish_chat_event,
            remote_open_machines_window,
            remote_create_handoff,
            remote_list_phones,
            remote_set_capture_permission,
            remote_capture_studio_window,
            send_project_notification,
            dismiss_project_notifications,
            system_idle_seconds,
            stats_summary,
            stats_sync,
            stats_open_dashboard,
            usage_record,
            usage_report,
            usage_set_enabled,
            usage_clear,
            stats_wrapped,
            wrapped_save_postcard,
            check_provider_authentication,
            record_provider_authentication,
            get_provider_authentication_states,
            automations_snapshot,
            automations_save_draft,
            automations_activate,
            automations_set_state,
            automations_delete,
            automations_run_now,
            automations_cancel,
            automations_acknowledge,
            automations_settings,
            automations_update_context,
            automations_event,
            automations_ai_pending,
            automations_ai_update,
            automations_output,
            automations_preview,
            automations_export,
            automations_import,
            automations_secret_put,
            automations_secret_delete,
            automations_project_result,
            automations_project_pending,
            automations_title_claim,
            automations_title_release,
            automations_resume_admission,
            automations_resume_release,
            automations_host_handshake,
            automations_extend_wait,
            rpc_cleanup_automation_sessions,
            desktop_presence_get_state,
            desktop_presence_update_settings,
            desktop_presence_request_close,
            desktop_presence_respond_close,
            desktop_presence_request_exit,
            desktop_presence_prepare_exit,
            desktop_presence_authorize_exit,
            desktop_presence_respond_exit,
            desktop_presence_show_main,
            desktop_presence_hide_main,
            desktop_presence_open_automations,
            desktop_presence_set_attention,
            desktop_presence_get_active_jobs,
            desktop_presence_set_locale,
        ])
        .on_window_event(|window, event| {
            if desktop_presence::on_window_event(window, event) {
                return;
            }
            match event {
            tauri::WindowEvent::Destroyed => {
                studio_log::info("window", format!("{} distrutta", window.label()));
                if window.label() == "main" {
                    if let Some(pty_manager) = window.try_state::<PtyManager>() {
                        pty_manager.close_all();
                    }
                    if let Some(rpc_manager) = window.try_state::<rpc::RpcManager>() {
                        rpc_manager.close_all();
                    }
                    // La Companion viene solo nascosta (`hide()`), non chiusa:
                    // resta una finestra aperta per Tauri e terrebbe vivo il
                    // processo dopo la distruzione della finestra principale.
                    window.app_handle().exit(0);
                }
            }
            // La geometria della Companion si annota in memoria mentre l'utente
            // la trascina: all'uscita la finestra puo' essere gia' distrutta e
            // non rispondere piu' a `inner_size`.
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_)
                if window.label() == "companion" =>
            {
                track_companion_geometry(window);
            }
            // Il minimo di config vale solo per il ridimensionamento col mouse:
            // uscendo dalla massimizzazione (anche trascinando la topbar) Windows
            // riapplica il rettangolo salvato, che puo' essere piu' piccolo.
            tauri::WindowEvent::Resized(_) if window.label() == "main" => {
                enforce_main_min_size(window);
            }
            // La taskbar puo' cambiare colore senza che cambi il tema delle app:
            // il focus e' l'occasione piu' vicina per accorgersene.
            tauri::WindowEvent::ThemeChanged(_) => {
                window_icon::sync(window);
            }
            // Il fuoco nativo si registra: se la finestra lo ha ma l'interfaccia
            // non riceve input, il problema sta nella webview e non nel sistema.
            tauri::WindowEvent::Focused(focused) => {
                if window.label() == "main" {
                    studio_log::info("window", format!("main fuoco nativo={}", focused));
                }
                if *focused {
                    window_icon::sync(window);
                }
            }
            tauri::WindowEvent::CloseRequested { .. } => {
                studio_log::info("window", format!("{} chiusura richiesta", window.label()));
            }
            _ => {}
            }
        })
        .setup(|app| {
            // PF-0.1: uno span per modulo del setup. Ogni blocco chiude il suo
            // span subito, cosi' la riga nel log dice quanto e' costato quel
            // modulo e non quanto e' durato tutto il setup.
            let setup_total = perf_trace::span("startup", "setup totale");
            {
                let _span = perf_trace::span("startup", "studio_log");
                studio_log::init(app.handle());
            }
            {
                let _span = perf_trace::span("startup", "perf_trace");
                perf_trace::init(app.handle());
            }
            perf_flags::init(app.handle());
            {
                let _span = perf_trace::span("startup", "windows aumid");
                init_windows_aumid();
            }
            // PF-A3: apertura di SQLite, checkpoint del WAL e recupero dei crash
            // delle automazioni non servono al primo fotogramma: partono su un
            // thread, e i comandi che leggono il motore attendono li' (vedi
            // `automations::engine_ready`).
            {
                let _span = perf_trace::span("startup", "automations spawn");
                automations::init_async(app.handle().clone());
            }
            {
                let _span = perf_trace::span("startup", "desktop_presence");
                desktop_presence::init(app.handle())?;
            }
            {
                let _span = perf_trace::span("startup", "window_icon");
                if let Some(main) = main_window::window(app.handle()) {
                    window_icon::sync(&main);
                }
            }
            {
                let _span = perf_trace::span("startup", "lane_bridge");
                lane_bridge::start(app.handle().clone());
                pace::start(app.handle().clone());
            }
            {
                let _span = perf_trace::span("startup", "free_models");
                free_models::start(app.handle());
            }
            {
                let _span = perf_trace::span("startup", "watchers");
                // Il watcher dei diagrammi parte subito dopo il setup: ascolta
                // la cartella di scambio e notifica il frontend via
                // `diagram://new`.
                diagrams::spawn_watcher(app.handle().clone());
                previews::spawn_watcher(app.handle().clone());
            }
            {
                let _span = perf_trace::span("startup", "global_shortcut");
                init_global_shortcut(app.handle());
                // La scorciatoia di cattura si registra solo quando il frontend
                // conosce la preferenza salvata (`capture_set_shortcut`): cosi'
                // una cattura disabilitata non espone nulla all'avvio.
            }
            // `omp` non riesce a togliere i propri log quando il PID del file e'
            // stato riciclato: Studio ci ripassa una volta, fuori dal thread
            // dell'interfaccia (vedi omp_ops::sweep_stale_logs).
            std::thread::spawn(sweep_stale_logs);
            {
                let _span = perf_trace::span("startup", "lab paths");
                if let Ok(dir) = app.path().app_local_data_dir() {
                    lab::paths::init(dir.clone());
                    chat_receipts::init(dir);
                }
            }
            {
                let _span = perf_trace::span("startup", "remote");
                remote::init(app.handle().clone());
            }
            {
                let _span = perf_trace::span("startup", "link");
                link::initialize(app.handle());
            }
            {
                let _span = perf_trace::span("startup", "agent_access");
                // Accesso agenti locali (R-AGA-01): apre il socket solo se
                // l'utente l'ha acceso in Impostazioni.
                agent_access::init(app.handle());
            }
            {
                let _span = perf_trace::span("startup", "external_open");
                if let Ok(cwd) = std::env::current_dir() {
                    external_open::push(
                        app.handle(),
                        external_open::paths_from_args(std::env::args(), &cwd),
                    );
                }
            }
            // PF-A2: overlay ed estensioni di omp si verificano una volta per
            // avvio, fuori dal percorso di apertura della prima sessione.
            {
                let _span = perf_trace::span("startup", "omp prerequisites spawn");
                rpc::prepare_open_prerequisites();
            }
            // PF-A4: l'indice delle sessioni non ha un secondo proprietario
            // qui: il lavoro di fondo del frontend lo aggiorna (e rispetta
            // l'interruttore dei job); `sessions_list` legge l'indice.
            drop(setup_total);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if desktop_presence::on_run_event(app_handle, &event) {
                return;
            }
            // macOS consegna "Apri con" come evento, non come argomento.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                let paths = urls
                    .iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .filter(|path| path.is_file())
                    .map(|path| path.to_string_lossy().into_owned())
                    .collect();
                external_open::enqueue(app_handle, paths);
                return;
            }
            if let tauri::RunEvent::Exit = event {
                automations::shutdown();
                directives_ops::cancel_all_background_jobs();
                agent_access::shutdown(app_handle);
                if matches!(event, tauri::RunEvent::Exit) {
                    studio_log::info("app", "uscita");
                }
                if let Some(pty_manager) = app_handle.try_state::<PtyManager>() {
                    pty_manager.close_all();
                }
                if let Some(rpc_manager) = app_handle.try_state::<rpc::RpcManager>() {
                    rpc_manager.close_all();
                }
                stats_ops::stop_dashboard();
                // Ultimo istante in cui la geometria della Companion aperta e'
                // ancora leggibile: senza questo, chi ridimensiona e chiude
                // l'app senza prima nascondere la finestra perde la dimensione.
                persist_companion_geometry(app_handle);
            }
        });
}
