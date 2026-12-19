mod agents;
mod config;
mod files;
mod keyboard;
mod git;
mod hooks;
mod ide;
mod project;
mod pty;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(pty::PtyManager::default())
        .manage(project::Clones::default())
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
            keyboard::keyboard_layout,
            files::fs_create_file,
            project::project_folders,
            project::project_create,
            project::project_clone,
            git::git_status,
            git::git_diff,
            git::git_branches,
            git::git_checkout_branch,
            hooks::hooks_installed,
            hooks::hooks_install,
            hooks::hooks_uninstall
        ])
        .build(tauri::generate_context!())
        .expect("error while running Pulso")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<project::Clones>().stop_all();
            }
        });
}
