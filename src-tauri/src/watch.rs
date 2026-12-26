//! Tells the interface when the files of the workspace in front change.

use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, State};

use crate::git::git_folder;

/// Changes this close together are told as one.
const WINDOW: Duration = Duration::from_millis(250);

/// The least time between two tellings, since each one is read again with git.
const GAP: Duration = Duration::from_secs(1);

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

/// The git folder of `real` when it sits elsewhere, as in a linked worktree,
/// where `git add` and `git commit` write nothing in the folder itself.
fn outside_git(real: &Path) -> Option<PathBuf> {
    // A folder git cannot be asked about is watched on its own.
    let folder = git_folder(real).ok()??.canonicalize().ok()?;
    (!folder.starts_with(real)).then_some(folder)
}

/// Reading a file is reported too on some systems, and reading it again for that
/// would never end.
fn is_change(root: &Path, git: Option<&Path>, event: &Event) -> bool {
    if event.need_rescan() {
        return true;
    }
    let shown = |path: &PathBuf| match git.and_then(|git| path.strip_prefix(git).ok()) {
        Some(inside) => !inside.starts_with("objects"),
        None => matters(root, path),
    };
    !event.kind.is_access() && event.paths.iter().any(shown)
}

/// Calls `emit` once for all the changes of a window, at most once every `GAP`,
/// until the watcher that sends them is dropped.
fn group(changes: &Receiver<()>, emit: impl Fn()) {
    let mut told: Option<Instant> = None;
    while changes.recv().is_ok() {
        let gathered = Instant::now() + WINDOW;
        let end = told.map_or(gathered, |last| gathered.max(last + GAP));
        while let Some(left) = end.checked_duration_since(Instant::now()) {
            match changes.recv_timeout(left) {
                Ok(()) => {}
                Err(RecvTimeoutError::Timeout) => break,
                // Nothing is told about a folder that is no longer watched.
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        told = Some(Instant::now());
        emit();
    }
}

/// A watcher of `root` and of its git folder, with why the latter is not watched.
fn watch(root: &Path, on_change: impl Fn() + Send + 'static) -> Result<(RecommendedWatcher, Option<String>), String> {
    // The system reports real paths, whatever link leads to the folder.
    let real = root
        .canonicalize()
        .map_err(|error| format!("cannot watch {}: {error}", root.display()))?;
    let (sender, changes) = mpsc::channel();
    let git = outside_git(&real);
    let (base, elsewhere) = (real.clone(), git.clone());
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        if event.is_ok_and(|event| is_change(&base, elsewhere.as_deref(), &event)) {
            // It only fails once the grouping thread has ended.
            let _ = sender.send(());
        }
    })
    .map_err(|error| error.to_string())?;
    watcher
        .watch(&real, RecursiveMode::Recursive)
        .map_err(|error| format!("cannot watch {}: {error}", root.display()))?;
    let unwatched = git.and_then(|git| {
        let failure = watcher.watch(&git, RecursiveMode::Recursive).err()?;
        Some(format!("cannot watch {}: {failure}", git.display()))
    });
    thread::spawn(move || group(&changes, on_change));
    Ok((watcher, unwatched))
}

/// The watchers of the app, one for each folder shown.
#[derive(Default)]
pub struct Watch(Mutex<Vec<RecommendedWatcher>>);

impl Watch {
    fn current(&self) -> MutexGuard<'_, Vec<RecommendedWatcher>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn stop(&self) {
        self.current().clear();
    }

    /// Watches `roots` instead of the folders before. One that cannot be
    /// watched is reported, and the others are watched all the same.
    pub fn replace(&self, roots: &[&Path], on_change: impl Fn(&Path) + Clone + Send + 'static) -> Result<(), String> {
        let mut current = self.current();
        current.clear();
        let mut failures = Vec::new();
        for root in roots {
            let (told, on_change) = (root.to_path_buf(), on_change.clone());
            match watch(root, move || on_change(&told)) {
                Ok((watcher, unwatched)) => {
                    current.push(watcher);
                    failures.extend(unwatched);
                }
                Err(failure) => failures.push(failure),
            }
        }
        if failures.is_empty() {
            Ok(())
        } else {
            Err(failures.join("; "))
        }
    }
}

/// Emits `fs-changed` with the path, as given, of the folder that changed.
#[tauri::command(async)]
pub fn watch_workspace(app: AppHandle, watching: State<'_, Watch>, paths: Vec<String>) -> Result<(), String> {
    let roots: Vec<&Path> = paths.iter().map(Path::new).collect();
    watching.replace(&roots, move |root| {
        // Emitting only fails while the app is shutting down.
        let _ = app.emit("fs-changed", root.to_string_lossy());
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::status;
    use crate::git::tests::{commit_all, committed, empty_dir, run, write};
    use std::fs;
    use std::path::PathBuf;
    use std::sync::mpsc::{self, Receiver, RecvTimeoutError};

    const ARRIVES: Duration = Duration::from_secs(5);
    const QUIET: Duration = Duration::from_millis(800);

    fn signal() -> (impl Fn() + Clone + Send + 'static, Receiver<()>) {
        let (sender, receiver) = mpsc::channel();
        (move || { let _ = sender.send(()); }, receiver)
    }

    /// Past whatever the system still reports about how the folder was set up.
    fn settle(events: &Receiver<()>) {
        while events.recv_timeout(QUIET).is_ok() {}
    }

    fn watching(folder: &Path) -> (Watch, Receiver<()>) {
        let (watch, (on_change, events)) = (Watch::default(), signal());
        watch.replace(&[folder], move |_| on_change()).expect("watch");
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
    fn changes_that_never_stop_are_told_at_most_once_a_second() {
        let (changes, received) = mpsc::channel();
        let (told, events) = mpsc::channel();
        thread::spawn(move || group(&received, || { let _ = told.send(Instant::now()); }));

        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(2500) {
            changes.send(()).expect("grouping");
            thread::sleep(Duration::from_millis(5));
        }
        let times: Vec<Instant> = std::iter::from_fn(|| events.recv_timeout(GAP + QUIET).ok()).collect();

        assert!((3..=4).contains(&times.len()), "{}", times.len());
        assert!(times.windows(2).all(|pair| pair[1] - pair[0] >= GAP));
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
    fn a_commit_in_a_linked_worktree_is_told() {
        let repo = committed("watch-worktree");
        let linked = empty_dir("watch-worktree-linked").join("fix");
        run(&repo, &["worktree", "add", "-q", "-b", "fix", linked.to_str().expect("utf-8")]);
        let (_watch, said, events) = watching_all(&[&linked]);
        assert_eq!(said, Ok(()));

        run(&linked, &["commit", "-q", "--allow-empty", "-m", "agent"]);

        assert_eq!(told(&events), vec![linked.clone()]);
    }

    #[test]
    fn another_folder_stops_the_one_before() {
        let (first, second) = (empty_dir("watch-first"), empty_dir("watch-second"));
        let (watch, before) = watching(&first);
        let (on_change, after) = signal();

        watch.replace(&[&second], move |_| on_change()).expect("watch");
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

        let said = watch.replace(&[&folder.join("gone")], |_| {});

        assert!(said.is_err(), "{said:?}");
        assert_eq!(before.recv_timeout(ARRIVES), Err(RecvTimeoutError::Disconnected));
    }

    #[test]
    fn deleting_the_watched_folder_does_no_harm() {
        let folder = empty_dir("watch-deleted");
        let (watch, events) = watching(&folder);

        fs::remove_dir_all(&folder).expect("remove");
        settle(&events);

        assert_eq!(watch.replace(&[], |_| {}), Ok(()));
    }

    fn watching_all(roots: &[&Path]) -> (Watch, Result<(), String>, Receiver<PathBuf>) {
        let watch = Watch::default();
        let (sender, events) = mpsc::channel();
        let said = watch.replace(roots, move |root| { let _ = sender.send(root.to_path_buf()); });
        while events.recv_timeout(QUIET).is_ok() {}
        (watch, said, events)
    }

    fn told(events: &Receiver<PathBuf>) -> Vec<PathBuf> {
        let mut roots: Vec<PathBuf> = events.recv_timeout(ARRIVES).into_iter().collect();
        roots.extend(std::iter::from_fn(|| events.recv_timeout(QUIET).ok()));
        roots.sort();
        roots.dedup();
        roots
    }

    #[test]
    fn a_change_is_told_with_the_folder_it_happened_in() {
        let (api, web) = (empty_dir("watch-two-api"), empty_dir("watch-two-web"));
        let (_watch, said, events) = watching_all(&[&api, &web]);
        assert_eq!(said, Ok(()));

        write(&web, "page", "x");
        assert_eq!(told(&events), vec![web.clone()]);
        write(&api, "route", "x");
        assert_eq!(told(&events), vec![api.clone()]);
    }

    #[test]
    fn a_folder_that_is_gone_is_reported_and_the_others_are_watched() {
        let api = empty_dir("watch-partial");
        let (_watch, said, events) = watching_all(&[&api.join("gone"), &api]);
        assert!(said.is_err_and(|error| error.contains("gone")));

        write(&api, "a", "x");
        assert_eq!(told(&events), vec![api.clone()]);
    }

    #[test]
    fn a_folder_inside_another_is_told_for_both_and_then_stops() {
        let outer = empty_dir("watch-nested");
        let inner = outer.join("web");
        fs::create_dir_all(&inner).expect("folder");
        let (_watch, _, events) = watching_all(&[&outer, &inner]);

        write(&inner, "page", "x");

        assert_eq!(told(&events), vec![outer.clone(), inner.clone()]);
        assert_eq!(events.recv_timeout(QUIET), Err(RecvTimeoutError::Timeout));
    }
}
