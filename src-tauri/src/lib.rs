mod agents;
mod config;
mod files;
mod fonts;
mod git;
mod git_actions;
mod history;
mod hooks;
mod hosting;
mod ide;
mod keyboard;
mod line_pick;
mod machines;
mod process;
mod project;
mod pty;
mod remote;
mod tree;
mod update;
mod watch;
mod worktree;

use tauri::Manager;

/// Ends what the app started before it goes away. Remote sessions stay running.
fn close_everything(app: &tauri::AppHandle) {
    app.state::<process::Running>().stop_all();
    app.state::<pty::PtyManager>().detach_remotes();
    app.state::<watch::Watch>().stop();
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(pty::PtyManager::default())
        .manage(process::Running::default())
        .manage(watch::Watch::default())
        .manage(update::Installing::default())
        .setup(|app| {
            if let Ok(dir) = app.path().app_data_dir() {
                app.state::<pty::PtyManager>()
                    .report_agents_to(dir.join("agents"));
            }
            agents::watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            watch::watch_workspace,
            machines::ssh_aliases,
            machines::machine_check,
            machines::machine_install,
            machines::machine_uninstall,
            machines::machine_stop,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_ack,
            pty::pty_resize,
            pty::pty_kill,
            pty::pty_end,
            pty::pty_detach,
            remote::machine_sessions,
            config::config_load,
            config::config_save,
            config::todo_load,
            config::todo_save,
            ide::open_in_ide,
            ide::open_in_file_manager,
            files::fs_read_dir,
            files::fs_read_file,
            files::fs_write_file,
            files::fs_read_image,
            files::fs_search_files,
            fonts::system_fonts,
            keyboard::keyboard_layout,
            files::fs_create_file,
            files::fs_rename,
            files::fs_duplicate,
            files::fs_delete,
            project::project_folders,
            project::project_create,
            project::project_clone,
            git::git_status,
            git::git_diff,
            git::git_diff_head,
            git::git_branches,
            git::git_branch,
            git::git_checkout_branch,
            git::git_delete_branch,
            git::git_stashed,
            git::git_restore_stash,
            history::git_log,
            history::git_commit_files,
            history::git_commit_diff,
            git_actions::git_commit,
            git_actions::git_stage,
            git_actions::git_unstage,
            git_actions::git_discard,
            git_actions::git_push,
            git_actions::git_fetch,
            git_actions::git_last_fetched,
            git_actions::git_pull,
            git_actions::git_pull_and_push,
            git_actions::git_update_from_main,
            git_actions::git_merge_locally,
            git_actions::git_abort_merge,
            worktree::worktree_list,
            worktree::worktree_create,
            worktree::worktree_linked,
            worktree::worktree_inspect,
            worktree::worktree_contains,
            worktree::worktree_remove,
            worktree::worktree_prune,
            hosting::pr_prefill,
            hosting::pr_create,
            hosting::pr_current,
            hosting::pr_reviews,
            hosting::pr_list,
            hosting::pr_open_page,
            hosting::issue_list,
            hosting::issue_open_page,
            hosting::integration_status,
            hosting::open_install_page,
            hosting::open_link,
            hooks::hooks_installed,
            hooks::hooks_install,
            hooks::hooks_uninstall,
            update::update_check,
            update::update_install,
            update::update_open_page
        ])
        .build(tauri::generate_context!())
        .expect("error while running Pulso")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                close_everything(app);
            }
        });
}
