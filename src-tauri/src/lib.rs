mod agents;
mod config;
mod files;
mod git;
mod hooks;
mod ide;
mod pty;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(pty::PtyManager::default())
        .setup(|app| {
            if let Ok(dir) = app.path().app_data_dir() {
                app.state::<pty::PtyManager>()
                    .report_agents_to(dir.join("agents"));
            }
            agents::watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_ack,
            pty::pty_resize,
            pty::pty_kill,
            config::config_load,
            config::config_save,
            ide::open_in_ide,
            files::fs_read_dir,
            files::fs_search_files,
            git::git_status,
            git::git_diff,
            git::git_branches,
            git::git_checkout_branch,
            hooks::hooks_installed,
            hooks::hooks_install,
            hooks::hooks_uninstall
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pulso");
}
