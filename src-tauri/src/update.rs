//! Looks for a newer release of the app and puts it in place of this one.

use std::ffi::OsStr;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::ide::{hand_to_system, SYSTEM_OPENER};

const RELEASE_PAGE: &str = "https://github.com/lnardev/pulso/releases/tag/v";
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
/// Linux ships an archive, which the app cannot replace itself with.
const INSTALLABLE: bool = cfg!(any(target_os = "macos", windows));

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Available {
    version: String,
    /// Whether the app can install it itself, or only send to the download.
    installable: bool,
}

/// Held while an installation runs.
#[derive(Debug, Default)]
pub struct Installing(AtomicBool);

#[derive(Debug)]
pub struct Turn<'a>(&'a AtomicBool);

impl Installing {
    fn begin(&self) -> Result<Turn<'_>, String> {
        if self.0.swap(true, Ordering::SeqCst) {
            return Err("the update is already being installed".to_string());
        }
        Ok(Turn(&self.0))
    }
}

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// The version comes from the network, so it may only be a version.
fn release_page(version: &str) -> Result<String, String> {
    let allowed = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+');
    if !version.starts_with(|c: char| c.is_ascii_digit()) || !version.chars().all(allowed) {
        return Err(format!("not a version: {version:?}"));
    }
    Ok(format!("{RELEASE_PAGE}{version}"))
}

/// The newer release, if the latest published one is newer than this app.
async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let closing = app.clone();
    let updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        // Windows ends the app itself to install, without the usual exit.
        .on_before_exit(move || crate::close_everything(&closing))
        .build()
        .map_err(|error| error.to_string())?;
    updater.check().await.map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<Available>, String> {
    let found = find(&app).await?;
    Ok(found.map(|update| Available {
        version: update.version,
        installable: INSTALLABLE,
    }))
}

/// Downloads the newer release, which must carry our signature, and restarts.
#[tauri::command]
pub async fn update_install(app: AppHandle, installing: State<'_, Installing>) -> Result<(), String> {
    if !INSTALLABLE {
        return Err("download the new version from its release page".to_string());
    }
    let _turn = installing.begin()?;
    let mut update = find(&app).await?.ok_or("there is no newer version")?;
    // The limit is for looking: a download takes as long as the connection needs.
    update.timeout = None;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|error| format!("cannot install the update: {error}"))?;
    app.request_restart();
    Ok(())
}

#[tauri::command(async)]
pub fn update_open_page(version: String) -> Result<(), String> {
    hand_to_system(Path::new(SYSTEM_OPENER), OsStr::new(&release_page(&version)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_app_is_configured_to_accept_only_releases_signed_for_their_version() {
        let app: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).expect("json");

        let updater: tauri_plugin_updater::Config =
            serde_json::from_value(app["plugins"]["updater"].clone()).expect("the app would not start");

        assert!(!updater.pubkey.is_empty());
        assert!(updater.require_signed_version);
        assert_eq!(
            updater.endpoints.iter().map(|url| url.as_str()).collect::<Vec<_>>(),
            ["https://github.com/lnardev/pulso/releases/latest/download/latest.json"]
        );
    }

    #[test]
    fn the_page_of_a_release_is_named_after_its_version() {
        assert_eq!(
            release_page("0.3.1"),
            Ok("https://github.com/lnardev/pulso/releases/tag/v0.3.1".to_string())
        );
    }

    #[test]
    fn a_version_cannot_lead_anywhere_else() {
        for wrong in ["", "../x", "1.0.0/../..", "1.0.0?a=b", "1.0.0#x", "1.0.0 x"] {
            assert!(release_page(wrong).is_err(), "{wrong:?}");
        }
    }

    #[test]
    fn only_one_installation_runs_at_a_time() {
        let installing = Installing::default();

        let first = installing.begin().expect("free");
        assert!(installing.begin().is_err());
        drop(first);

        assert!(installing.begin().is_ok(), "free again after a failed installation");
    }
}
