//! Tells the interface when the files of the workspace in front change.

use std::path::{Component, Path};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, State};

/// Changes this close together are told as one.
const WINDOW: Duration = Duration::from_millis(250);

/// Whether a change under `root` can alter what the app shows. Builds, installed
/// packages and git's object store change in bulk without doing so.
fn matters(root: &Path, path: &Path) -> bool {
    let inside = path.strip_prefix(root).unwrap_or(path);
    let mut in_git = false;
    for part in inside.components() {
        let Component::Normal(name) = part else {
            continue;
        };
        if name == "node_modules" || name == "target" || (in_git && name == "objects") {
            return false;
        }
        in_git = name == ".git";
    }
    true
}

/// Reading a file is reported too on some systems, and reading it again for that
/// would never end.
fn is_change(root: &Path, event: &Event) -> bool {
    if event.need_rescan() {
        return true;
    }
    !event.kind.is_access() && event.paths.iter().any(|path| matters(root, path))
}

/// Calls `emit` once for all the changes of a window, until the watcher that
/// sends them is dropped.
fn group(changes: &Receiver<()>, emit: impl Fn()) {
    while changes.recv().is_ok() {
        let end = Instant::now() + WINDOW;
        while let Some(left) = end.checked_duration_since(Instant::now()) {
            match changes.recv_timeout(left) {
                Ok(()) => {}
                Err(RecvTimeoutError::Timeout) => break,
                // Nothing is told about a folder that is no longer watched.
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        emit();
    }
}

fn watch(root: &Path, on_change: impl Fn() + Send + 'static) -> Result<RecommendedWatcher, String> {
    // The system reports real paths, whatever link leads to the folder.
    let real = root
        .canonicalize()
        .map_err(|error| format!("cannot watch {}: {error}", root.display()))?;
    let (sender, changes) = mpsc::channel();
    let base = real.clone();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        if event.is_ok_and(|event| is_change(&base, &event)) {
            // It only fails once the grouping thread has ended.
            let _ = sender.send(());
        }
    })
    .map_err(|error| error.to_string())?;
    watcher
        .watch(&real, RecursiveMode::Recursive)
        .map_err(|error| format!("cannot watch {}: {error}", root.display()))?;
    thread::spawn(move || group(&changes, on_change));
    Ok(watcher)
}

/// The one watcher of the app.
#[derive(Default)]
pub struct Watch(Mutex<Option<RecommendedWatcher>>);

impl Watch {
    fn current(&self) -> MutexGuard<'_, Option<RecommendedWatcher>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn stop(&self) {
        self.current().take();
    }

    /// Watches `root` instead of the folder before; `None` watches nothing.
    pub fn replace(&self, root: Option<&Path>, on_change: impl Fn() + Send + 'static) -> Result<(), String> {
        let mut current = self.current();
        current.take();
        if let Some(root) = root {
            *current = Some(watch(root, on_change)?);
        }
        Ok(())
    }
}

/// Emits `fs-changed` with `path`, as given, while it is the folder watched.
#[tauri::command(async)]
pub fn watch_workspace(app: AppHandle, watching: State<'_, Watch>, path: Option<String>) -> Result<(), String> {
    let root = path.clone().unwrap_or_default();
    watching.replace(path.as_deref().map(Path::new), move || {
        // Emitting only fails while the app is shutting down.
        let _ = app.emit("fs-changed", &root);
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::status;
    use crate::git::tests::{commit_all, committed, empty_dir, write};
    use std::fs;
    use std::sync::mpsc::{self, Receiver, RecvTimeoutError};

    const ARRIVES: Duration = Duration::from_secs(5);
    const QUIET: Duration = Duration::from_millis(800);

    fn signal() -> (impl Fn() + Send + 'static, Receiver<()>) {
        let (sender, receiver) = mpsc::channel();
        (move || { let _ = sender.send(()); }, receiver)
    }

    /// Past whatever the system still reports about how the folder was set up.
    fn settle(events: &Receiver<()>) {
        while events.recv_timeout(QUIET).is_ok() {}
    }

    fn watching(folder: &Path) -> (Watch, Receiver<()>) {
        let (watch, (on_change, events)) = (Watch::default(), signal());
        watch.replace(Some(folder), on_change).expect("watch");
        settle(&events);
        (watch, events)
    }

    #[test]
    fn a_burst_of_writes_is_told_as_a_few_events() {
        let folder = empty_dir("watch-burst");
        let (_watch, events) = watching(&folder);

        for number in 0..50 {
            write(&folder, &format!("file-{number}"), "x");
        }

        assert_eq!(events.recv_timeout(ARRIVES), Ok(()));
        assert!(std::iter::from_fn(|| events.recv_timeout(QUIET).ok()).count() <= 2);
    }

    #[test]
    fn changes_that_never_stop_are_told_once_per_window() {
        let (changes, received) = mpsc::channel();
        let (told, events) = mpsc::channel();
        thread::spawn(move || group(&received, || { let _ = told.send(Instant::now()); }));

        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(900) {
            changes.send(()).expect("grouping");
        }
        let times: Vec<Instant> = std::iter::from_fn(|| events.recv_timeout(QUIET).ok()).collect();

        assert!((3..=5).contains(&times.len()), "{}", times.len());
        assert!(times.windows(2).all(|pair| pair[1] - pair[0] >= WINDOW));
    }

    #[test]
    fn only_what_the_app_shows_counts_as_a_change() {
        let root = Path::new("/code/api");
        for (path, expected) in [
            ("src/main.rs", true),
            (".env.example", true),
            (".git/HEAD", true),
            (".git/index", true),
            (".git/refs/heads/main", true),
            (".git/objects/ab/cdef", false),
            ("node_modules/react/index.js", false),
            ("web/node_modules/x", false),
            ("src-tauri/target/debug/app", false),
            ("docs/objects/a.md", true),
        ] {
            assert_eq!(matters(root, &root.join(path)), expected, "{path}");
        }
    }

    #[test]
    fn a_change_in_an_ignored_folder_is_not_told() {
        let folder = empty_dir("watch-ignored");
        for name in ["node_modules", "target", ".git/objects"] {
            fs::create_dir_all(folder.join(name)).expect("folder");
        }
        let (_watch, events) = watching(&folder);

        for name in ["node_modules/a", "target/b", ".git/objects/c"] {
            write(&folder, name, "x");
        }
        assert_eq!(events.recv_timeout(QUIET), Err(RecvTimeoutError::Timeout));

        for name in [".git/HEAD", ".git/index"] {
            write(&folder, name, "x");
            assert_eq!(events.recv_timeout(ARRIVES), Ok(()), "{name}");
            settle(&events);
        }
    }

    #[test]
    fn reading_is_not_a_change() {
        let folder = empty_dir("watch-read");
        write(&folder, "a", "a");
        let (_watch, events) = watching(&folder);

        fs::read_to_string(folder.join("a")).expect("read");
        fs::read_dir(&folder).expect("list").count();

        assert_eq!(events.recv_timeout(QUIET), Err(RecvTimeoutError::Timeout));
    }

    #[test]
    fn reading_git_again_after_a_change_does_not_feed_itself() {
        let repo = committed("watch-git");
        write(&repo, "b", "kept\n");
        commit_all(&repo);
        write(&repo, "b", "edited\n");
        write(&repo, "untracked", "new\n");
        let (_watch, events) = watching(&repo);
        // Same content, new times: the case in which git may rewrite its index.
        write(&repo, "a", &fs::read_to_string(repo.join("a")).expect("read"));
        assert_eq!(events.recv_timeout(ARRIVES), Ok(()));

        // As the interface does: every event reads the repository again.
        let mut reads = 0;
        while reads < 5 {
            status(&repo).expect("status");
            reads += 1;
            if events.recv_timeout(QUIET).is_err() {
                break;
            }
        }

        assert!(reads < 5, "reading git keeps raising events");
    }

    #[test]
    fn another_folder_stops_the_one_before() {
        let (first, second) = (empty_dir("watch-first"), empty_dir("watch-second"));
        let (watch, before) = watching(&first);
        let (on_change, after) = signal();

        watch.replace(Some(&second), on_change).expect("watch");
        settle(&after);
        write(&first, "late", "x");

        // Disconnected, not merely silent: its thread is gone.
        assert_eq!(before.recv_timeout(ARRIVES), Err(RecvTimeoutError::Disconnected));
        assert_eq!(after.recv_timeout(QUIET), Err(RecvTimeoutError::Timeout));
        write(&second, "new", "x");
        assert_eq!(after.recv_timeout(ARRIVES), Ok(()));
    }

    #[test]
    fn stopping_ends_the_thread() {
        let (watch, events) = watching(&empty_dir("watch-stop"));

        watch.stop();

        assert_eq!(events.recv_timeout(ARRIVES), Err(RecvTimeoutError::Disconnected));
    }

    #[test]
    fn a_folder_that_cannot_be_watched_is_an_error_and_leaves_nothing_watched() {
        let folder = empty_dir("watch-missing");
        let (watch, before) = watching(&folder);

        let said = watch.replace(Some(&folder.join("gone")), || {});

        assert!(said.is_err(), "{said:?}");
        assert_eq!(before.recv_timeout(ARRIVES), Err(RecvTimeoutError::Disconnected));
    }

    #[test]
    fn deleting_the_watched_folder_does_no_harm() {
        let folder = empty_dir("watch-deleted");
        let (watch, events) = watching(&folder);

        fs::remove_dir_all(&folder).expect("remove");
        settle(&events);

        assert_eq!(watch.replace(None, || {}), Ok(()));
    }
}
