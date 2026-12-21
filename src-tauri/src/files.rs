//! Listing, search, reading and creation of the files of a workspace folder.
use std::fs;
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Folders that search skips: version control data and generated output.
const NOT_SEARCHED: [&str; 3] = [".git", "node_modules", "target"];
const MAX_RESULTS: usize = 200;
/// Larger files are left to an editor: showing them would freeze the window.
const SHOWN_LIMIT: u64 = 1024 * 1024;
/// What the window can draw, by the extension of the name.
const IMAGE_KINDS: [&str; 9] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif"];
/// A picture is shown whole, so it is held to a limit of its own.
const IMAGE_LIMIT: u64 = 25 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

/// One folder's entries, folders first, without `.git`.
pub fn read_dir(dir: &Path) -> Result<Vec<FileNode>, String> {
    let fail = |error: std::io::Error| format!("cannot read {}: {error}", dir.display());
    let mut nodes = Vec::new();
    for entry in fs::read_dir(dir).map_err(fail)? {
        let entry = entry.map_err(fail)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".git" {
            continue;
        }
        let path = entry.path();
        nodes.push(FileNode {
            name,
            is_dir: path.is_dir(),
            path: path.to_string_lossy().into_owned(),
        });
    }
    nodes.sort_by_cached_key(|node| (!node.is_dir, node.name.to_lowercase()));
    Ok(nodes)
}

#[derive(Debug, Serialize)]
pub struct FileText {
    pub text: String,
    /// In bytes, as it is on disk.
    pub size: u64,
    /// When it was last changed on disk, in milliseconds since the epoch.
    pub modified: u64,
    /// Valid UTF-8: saving it changes nothing but what was typed.
    pub editable: bool,
}

fn modified_ms(metadata: &fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |elapsed| elapsed.as_millis() as u64)
}

/// The content of one file, to show it. Links are followed.
pub fn read_text(path: &Path) -> Result<FileText, String> {
    let fail = |error: std::io::Error| format!("cannot read {}: {error}", path.display());
    // A folder has no text, and reading a pipe or a device may never end.
    let metadata = fs::metadata(path).map_err(fail)?;
    if !metadata.is_file() {
        return Err("this is not a file".to_string());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(SHOWN_LIMIT + 1).read_to_end(&mut bytes))
        .map_err(fail)?;
    let size = bytes.len() as u64;
    if size > SHOWN_LIMIT {
        return Err("this file is too large to show here (over 1 MB)".to_string());
    }
    if bytes.contains(&0) {
        return Err("this is a binary file".to_string());
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    // The text carries a replacement character wherever the bytes were not UTF-8.
    let editable = std::str::from_utf8(&bytes).is_ok();
    Ok(FileText { text, size, modified: modified_ms(&metadata), editable })
}

/// A name for the file written beside `name` before it takes its place: another one for each
/// save, even two at once, and short enough for a name that is near the limit of the system.
fn temporary_name(name: &str) -> String {
    static SAVES: AtomicU64 = AtomicU64::new(0);
    let end = name.char_indices().map(|(at, letter)| at + letter.len_utf8()).take_while(|end| *end <= 100).last().unwrap_or(0);
    format!(".{}.pulso-{}-{}.tmp", &name[..end], std::process::id(), SAVES.fetch_add(1, Ordering::Relaxed))
}

/// A new file that is no more open to others than `like` is, from the first byte written.
fn create_beside(path: &Path, like: &fs::Metadata) -> io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        options.mode(like.permissions().mode());
    }
    #[cfg(not(unix))]
    let _ = like;
    options.open(path)
}

/// Replaces the file with `text` and answers when it was changed. Refused if it changed on
/// disk since `expected`, the time its text was read, or if it is read-only. The new content
/// goes to a file beside it that then takes its place, so that a failure leaves the old one
/// whole. Links are followed.
pub fn write_text(path: &Path, text: &str, expected: u64) -> Result<u64, String> {
    let fail = |error: io::Error| format!("cannot write {}: {error}", path.display());
    if text.len() as u64 > SHOWN_LIMIT {
        return Err("this text is too large to save here (over 1 MB)".to_string());
    }
    let target = fs::canonicalize(path).map_err(fail)?;
    let metadata = fs::metadata(&target).map_err(fail)?;
    if !metadata.is_file() {
        return Err("this is not a file".to_string());
    }
    // Replacing a file does not ask for its permission to be written, so it is asked here.
    if metadata.permissions().readonly() {
        return Err("this file is read-only".to_string());
    }
    if modified_ms(&metadata) != expected {
        return Err("this file changed on disk since it was opened".to_string());
    }
    let name = target.file_name().unwrap_or_default().to_string_lossy();
    let temporary = target.with_file_name(temporary_name(&name));
    let replaced = create_beside(&temporary, &metadata)
        .and_then(|mut file| file.write_all(text.as_bytes()))
        .and_then(|()| fs::set_permissions(&temporary, metadata.permissions()))
        .and_then(|()| fs::rename(&temporary, &target));
    if let Err(error) = replaced {
        let _ = fs::remove_file(&temporary);
        return Err(fail(error));
    }
    fs::metadata(&target).map(|written| modified_ms(&written)).map_err(fail)
}

/// The bytes of a picture, to draw it. Only what is named as an image is read, and links are followed.
pub fn read_image(path: &Path) -> Result<Vec<u8>, String> {
    let named_so = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| IMAGE_KINDS.iter().any(|kind| kind.eq_ignore_ascii_case(extension)));
    if !named_so {
        return Err("this is not an image".to_string());
    }
    let fail = |error: std::io::Error| format!("cannot read {}: {error}", path.display());
    let metadata = fs::metadata(path).map_err(fail)?;
    if !metadata.is_file() {
        return Err("this is not a file".to_string());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(IMAGE_LIMIT + 1).read_to_end(&mut bytes))
        .map_err(fail)?;
    if bytes.len() as u64 > IMAGE_LIMIT {
        return Err("this image is too large to show here (over 25 MB)".to_string());
    }
    Ok(bytes)
}

/// The name of one file or folder, never a path.
pub fn entry_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if !is_name(name, cfg!(windows)) {
        return Err(format!("'{name}' is not a valid name"));
    }
    Ok(name)
}

/// Windows also separates with a backslash, and reads `C:` as another drive.
fn is_name(name: &str, windows: bool) -> bool {
    !matches!(name, "" | "." | "..")
        && !name.contains('/')
        && !(windows && name.contains(['\\', ':']))
}

/// Creates an empty file, never replacing what already has the name.
pub fn create_file(dir: &Path, name: &str) -> Result<(), String> {
    let name = entry_name(name)?;
    fs::File::create_new(dir.join(name))
        .map(drop)
        .map_err(|error| format!("cannot create {name}: {error}"))
}

/// Fails unless `path` is an entry below `root`: not the folder itself, and not reached
/// through a link that leads out of it. The last part may be a link, which is not followed.
fn inside(root: &Path, path: &Path) -> Result<(), String> {
    let refuse = || format!("{} is not inside the workspace", path.display());
    let root = root
        .canonicalize()
        .map_err(|error| format!("cannot read {}: {error}", root.display()))?;
    let name = path.file_name().ok_or_else(refuse)?;
    let parent = path.parent().ok_or_else(refuse)?.canonicalize().map_err(|_| refuse())?;
    let real = parent.join(name);
    if real != root && real.starts_with(&root) {
        Ok(())
    } else {
        Err(refuse())
    }
}

/// Gives an entry of the workspace another name, never replacing what already has it.
pub fn rename_entry(root: &Path, path: &Path, name: &str) -> Result<(), String> {
    inside(root, path)?;
    let name = entry_name(name)?;
    let target = path.with_file_name(name);
    if target == path {
        return Ok(());
    }
    // Where case does not count, a new case for the same name is the same entry.
    let same_entry = path.file_name().is_some_and(|old| old.to_string_lossy().to_lowercase() == name.to_lowercase());
    if !same_entry && target.symlink_metadata().is_ok() {
        return Err(format!("{name} already exists"));
    }
    fs::rename(path, &target).map_err(|error| format!("cannot rename to {name}: {error}"))
}

/// `a.txt` is copied as `a copy.txt`, then `a copy 2.txt`; a folder has no extension.
fn copy_candidate(path: &Path, number: u32, has_extension: bool) -> PathBuf {
    let name = path.file_name().unwrap_or_default();
    let (stem, extension) = if has_extension {
        (path.file_stem().unwrap_or(name), path.extension())
    } else {
        (name, None)
    };
    let mut copy = stem.to_os_string();
    copy.push(" copy");
    if number > 1 {
        copy.push(format!(" {number}"));
    }
    if let Some(extension) = extension {
        copy.push(".");
        copy.push(extension);
    }
    path.with_file_name(copy)
}

#[cfg(unix)]
fn copy_link(from: &Path, to: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(fs::read_link(from)?, to)
}

#[cfg(windows)]
fn copy_link(from: &Path, to: &Path) -> io::Result<()> {
    let target = fs::read_link(from)?;
    if from.is_dir() {
        std::os::windows::fs::symlink_dir(target, to)
    } else {
        std::os::windows::fs::symlink_file(target, to)
    }
}

/// Copies a file, a link (as a link) or a folder with everything in it.
fn copy_entry(from: &Path, to: &Path) -> io::Result<()> {
    let kind = fs::symlink_metadata(from)?.file_type();
    if kind.is_symlink() {
        return copy_link(from, to);
    }
    if !kind.is_dir() {
        return fs::copy(from, to).map(drop);
    }
    fs::create_dir(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        copy_entry(&entry.path(), &to.join(entry.file_name()))?;
    }
    Ok(())
}

/// Copies an entry of the workspace next to itself and says where the copy is.
pub fn duplicate_entry(root: &Path, path: &Path) -> Result<PathBuf, String> {
    inside(root, path)?;
    let is_dir = fs::symlink_metadata(path).is_ok_and(|meta| meta.is_dir());
    let target = (1..)
        .map(|number| copy_candidate(path, number, !is_dir))
        .find(|candidate| candidate.symlink_metadata().is_err())
        .ok_or("no free name for the copy")?;
    if let Err(error) = copy_entry(path, &target) {
        // The copy is ours, so a half-made one goes away.
        let _ = fs::remove_dir_all(&target).or_else(|_| fs::remove_file(&target));
        return Err(format!("cannot copy {}: {error}", path.display()));
    }
    Ok(target)
}

/// Hands an entry of the workspace to `remove`, which is the only thing that deletes.
pub fn delete_entry(
    root: &Path,
    path: &Path,
    remove: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    inside(root, path)?;
    remove(path)
}

/// Relative paths of every file below `root`. Links to folders are not followed,
/// and folders that cannot be read are skipped.
fn files_below(root: &Path) -> Result<Vec<String>, String> {
    let mut pending = vec![root.to_path_buf()];
    let mut files = Vec::new();
    while let Some(dir) = pending.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if dir == root => {
                return Err(format!("cannot read {}: {error}", root.display()));
            }
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let skipped = NOT_SEARCHED.iter().any(|name| entry.file_name() == *name);
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                if !skipped {
                    pending.push(path);
                }
            } else if !path.is_dir() {
                if let Ok(relative) = path.strip_prefix(root) {
                    files.push(relative.to_string_lossy().into_owned());
                }
            }
        }
    }
    Ok(files)
}

/// Files whose relative path contains `query`, ignoring case; matches in the
/// file name come first.
pub fn search_files(root: &Path, query: &str) -> Result<Vec<String>, String> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let mut ranked: Vec<(bool, String)> = files_below(root)?
        .into_iter()
        .filter(|path| path.to_lowercase().contains(&query))
        .map(|path| {
            let name = Path::new(&path).file_name().unwrap_or_default().to_string_lossy().to_lowercase();
            (!name.contains(&query), path)
        })
        .collect();
    ranked.sort();
    ranked.truncate(MAX_RESULTS);
    Ok(ranked.into_iter().map(|(_, path)| path).collect())
}

#[tauri::command(async)]
pub fn fs_read_file(path: String) -> Result<FileText, String> {
    read_text(Path::new(&path))
}

#[tauri::command(async)]
pub fn fs_write_file(path: String, text: String, expected: u64) -> Result<u64, String> {
    write_text(Path::new(&path), &text, expected)
}

/// Answers with the raw bytes, which reach the interface as they are.
#[tauri::command(async)]
pub fn fs_read_image(path: String) -> Result<tauri::ipc::Response, String> {
    read_image(Path::new(&path)).map(tauri::ipc::Response::new)
}

#[tauri::command(async)]
pub fn fs_read_dir(path: String) -> Result<Vec<FileNode>, String> {
    read_dir(Path::new(&path))
}

#[tauri::command(async)]
pub fn fs_create_file(parent: String, name: String) -> Result<(), String> {
    create_file(Path::new(&parent), &name)
}

#[tauri::command(async)]
pub fn fs_rename(root: String, path: String, name: String) -> Result<(), String> {
    rename_entry(Path::new(&root), Path::new(&path), &name)
}

#[tauri::command(async)]
pub fn fs_duplicate(root: String, path: String) -> Result<String, String> {
    duplicate_entry(Path::new(&root), Path::new(&path)).map(|copy| copy.to_string_lossy().into_owned())
}

/// Moves the entry to the trash, so that it can be put back.
#[tauri::command(async)]
pub fn fs_delete(root: String, path: String) -> Result<(), String> {
    delete_entry(Path::new(&root), Path::new(&path), |entry| {
        trash::delete(entry).map_err(|error| format!("cannot move {} to the trash: {error}", entry.display()))
    })
}

#[tauri::command(async)]
pub fn fs_search_files(root: String, query: String) -> Result<Vec<String>, String> {
    search_files(Path::new(&root), &query)
}

// These rely on Unix programs and permissions.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::path::PathBuf;

    fn tree(name: &str, files: &[&str]) -> PathBuf {
        let root = std::env::temp_dir().join(format!("pulso-files-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("root");
        for file in files {
            let path = root.join(file);
            fs::create_dir_all(path.parent().expect("parent")).expect("dirs");
            fs::write(path, "x").expect("write");
        }
        root
    }

    #[test]
    fn a_name_is_never_a_path_on_either_system() {
        for wrong in ["", " ", ".", "..", "a/b", "a/"] {
            assert!(!is_name(wrong.trim(), false), "{wrong:?}");
            assert!(!is_name(wrong.trim(), true), "{wrong:?}");
        }
        // Legal in a file name everywhere but on Windows, where they make a path.
        for name in ["a\\b", "..\\b", "C:b", "C:\\b"] {
            assert!(is_name(name, false), "{name:?}");
            assert!(!is_name(name, true), "{name:?}");
        }
        assert!(is_name(".env", true));
    }

    #[test]
    fn a_text_file_is_read_with_its_size() {
        let root = tree("read", &[]);
        fs::write(root.join("a.md"), "año\n").expect("write");

        let read = read_text(&root.join("a.md")).expect("read");

        assert_eq!((read.text.as_str(), read.size), ("año\n", 5));
    }

    #[test]
    fn bytes_that_are_not_utf8_are_replaced_and_links_followed() {
        let root = tree("read-latin", &[]);
        fs::write(root.join("latin"), b"a\xf1o").expect("write");
        symlink(root.join("latin"), root.join("link")).expect("link");

        let read = read_text(&root.join("link")).expect("read");

        assert_eq!((read.text.as_str(), read.size), ("a\u{fffd}o", 3));
    }

    #[test]
    fn only_valid_utf8_can_be_edited_and_the_read_says_when_it_was_changed() {
        let root = tree("read-editable", &[]);
        fs::write(root.join("good"), "año").expect("write");
        fs::write(root.join("latin"), b"a\xf1o").expect("write");

        let good = read_text(&root.join("good")).expect("read");
        let latin = read_text(&root.join("latin")).expect("read");

        assert!(good.editable && !latin.editable);
        assert!(good.modified > 0);
    }

    #[test]
    fn a_file_is_replaced_whole_keeping_its_permissions_and_leaving_nothing_behind() {
        let root = tree("write", &[]);
        let path = root.join("run.sh");
        fs::write(&path, "old").expect("write");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("mode");
        let read = read_text(&path).expect("read");

        let modified = write_text(&path, "new\n", read.modified).expect("write");

        assert_eq!(fs::read_to_string(&path).expect("read"), "new\n");
        assert_eq!(fs::metadata(&path).expect("meta").permissions().mode() & 0o777, 0o755);
        assert_eq!(read_text(&path).expect("read").modified, modified);
        assert_eq!(names(&root), [("run.sh".to_string(), false)]);
    }

    #[test]
    fn a_file_changed_on_disk_since_it_was_read_is_not_overwritten() {
        let root = tree("write-stale", &[]);
        let path = root.join("a.txt");
        fs::write(&path, "mine").expect("write");
        let read = read_text(&path).expect("read");
        fs::write(&path, "theirs").expect("write");
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        fs::File::options().write(true).open(&path).expect("open").set_modified(later).expect("time");

        let error = write_text(&path, "overwrite", read.modified).expect_err("stale");

        assert!(error.contains("changed on disk"), "{error}");
        assert_eq!(fs::read_to_string(&path).expect("read"), "theirs");
    }

    #[test]
    fn writing_through_a_link_changes_what_it_points_to_and_keeps_the_link() {
        let root = tree("write-link", &[]);
        fs::write(root.join("real"), "old").expect("write");
        symlink(root.join("real"), root.join("link")).expect("link");
        let read = read_text(&root.join("link")).expect("read");

        write_text(&root.join("link"), "new", read.modified).expect("write");

        assert_eq!(fs::read_to_string(root.join("real")).expect("read"), "new");
        assert!(fs::symlink_metadata(root.join("link")).expect("meta").file_type().is_symlink());
    }

    #[test]
    fn a_read_only_file_is_not_replaced_and_a_private_one_is_never_readable_by_others_on_the_way() {
        let root = tree("write-modes", &[]);
        fs::write(root.join("locked"), "old").expect("write");
        fs::set_permissions(root.join("locked"), fs::Permissions::from_mode(0o444)).expect("mode");
        let read = read_text(&root.join("locked")).expect("read");

        let error = write_text(&root.join("locked"), "new", read.modified).expect_err("read-only");

        assert!(error.contains("read-only"), "{error}");
        assert_eq!(fs::read_to_string(root.join("locked")).expect("read"), "old");

        fs::write(root.join("secret"), "old").expect("write");
        let secret = fs::metadata(root.join("secret")).expect("meta");
        fs::set_permissions(root.join("secret"), fs::Permissions::from_mode(0o600)).expect("mode");
        let beside = create_beside(&root.join(".secret.tmp"), &fs::metadata(root.join("secret")).expect("meta")).expect("create");
        drop((beside, secret));
        assert_eq!(fs::metadata(root.join(".secret.tmp")).expect("meta").permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn two_saves_of_one_file_and_a_very_long_name_do_not_share_or_overflow_the_temporary_name() {
        let root = tree("write-names", &[]);
        let long = format!("{}.txt", "n".repeat(250));
        fs::write(root.join(&long), "old").expect("write");
        let read = read_text(&root.join(&long)).expect("read");

        write_text(&root.join(&long), "new", read.modified).expect("write");

        assert_eq!(fs::read_to_string(root.join(&long)).expect("read"), "new");
        assert_ne!(temporary_name("a"), temporary_name("a"));
    }

    #[test]
    fn what_is_not_a_file_is_not_written() {
        let root = tree("write-refused", &["folder/a"]);

        for name in ["folder", "missing"] {
            assert!(write_text(&root.join(name), "x", 0).is_err(), "{name}");
        }
        fs::write(root.join("big"), "x").expect("write");
        let modified = read_text(&root.join("big")).expect("read").modified;
        assert!(write_text(&root.join("big"), &"a".repeat(SHOWN_LIMIT as usize + 1), modified).is_err());
        assert_eq!(fs::read_to_string(root.join("big")).expect("read"), "x");
        assert!(!root.join("missing").exists());
    }

    #[test]
    fn an_image_is_read_whole_and_only_when_its_name_says_it_is_one() {
        let root = tree("image-read", &["folder/a.png", "notes.txt", "page.svg"]);
        fs::write(root.join("Photo.JPG"), [0xFF, 0xD8, 0xFF, 0x00]).expect("write");
        fs::write(root.join("huge.png"), vec![0; IMAGE_LIMIT as usize + 1]).expect("write");
        fs::write(root.join("fits.png"), vec![0; IMAGE_LIMIT as usize]).expect("write");

        assert_eq!(read_image(&root.join("Photo.JPG")), Ok(vec![0xFF, 0xD8, 0xFF, 0x00]));
        assert_eq!(read_image(&root.join("page.svg")), Ok(b"x".to_vec()));
        assert_eq!(read_image(&root.join("fits.png")).map(|bytes| bytes.len() as u64), Ok(IMAGE_LIMIT));
        for (name, reason) in [("notes.txt", "not an image"), ("folder", "not an image"), ("huge.png", "too large"), ("missing.png", "cannot read")] {
            let error = read_image(&root.join(name)).expect_err(name);
            assert!(error.contains(reason), "{name}: {error}");
        }
    }

    #[test]
    fn what_has_no_text_to_show_is_refused() {
        let root = tree("read-refused", &["folder/a"]);
        fs::write(root.join("binary"), b"a\0b").expect("write");
        fs::write(root.join("full"), vec![b'a'; SHOWN_LIMIT as usize]).expect("write");
        fs::write(root.join("over"), vec![b'a'; SHOWN_LIMIT as usize + 1]).expect("write");
        // Reading a pipe would never end.
        let pipe = std::process::Command::new("mkfifo").arg(root.join("pipe")).status();
        assert!(pipe.is_ok_and(|status| status.success()));

        assert!(read_text(&root.join("full")).is_ok());
        for (name, reason) in [
            ("folder", "not a file"),
            ("pipe", "not a file"),
            ("missing", "cannot read"),
            ("binary", "binary file"),
            ("over", "too large"),
        ] {
            let error = read_text(&root.join(name)).expect_err(name);
            assert!(error.contains(reason), "{name}: {error}");
        }
    }

    #[test]
    fn creates_an_empty_file_once() {
        let root = tree("create", &["taken.txt"]);
        create_file(&root, " new file.md ").expect("create");
        assert_eq!(fs::read_to_string(root.join("new file.md")).expect("read"), "");

        let error = create_file(&root, "taken.txt").unwrap_err();
        assert!(error.contains("taken.txt"), "{error}");
        assert_eq!(fs::read_to_string(root.join("taken.txt")).expect("read"), "x");
    }

    #[test]
    fn a_new_file_stays_in_its_folder() {
        let root = tree("escape", &["inside/keep"]);
        for name in ["", "  ", ".", "..", "../out", "inside/deeper", "/etc/out"] {
            assert!(create_file(&root, name).is_err(), "{name:?}");
        }
        // A link that already has the name is not followed to what it points at.
        symlink(root.join("target"), root.join("link")).expect("link");
        assert!(create_file(&root, "link").is_err());
        assert!(!root.join("target").exists());
    }

    fn names(dir: &Path) -> Vec<(String, bool)> {
        read_dir(dir)
            .expect("read")
            .into_iter()
            .map(|node| (node.name, node.is_dir))
            .collect()
    }

    #[test]
    fn folders_come_first_and_names_ignore_case() {
        let root = tree(
            "order",
            &["b.txt", "A.md", "src/x", "Docs/y", ".git/HEAD", ".env"],
        );
        let expected = [
            ("Docs", true),
            ("src", true),
            (".env", false),
            ("A.md", false),
            ("b.txt", false),
        ];
        assert_eq!(
            names(&root),
            expected.map(|(name, is_dir)| (name.to_string(), is_dir))
        );
    }

    #[test]
    fn names_with_spaces_and_accents_keep_their_full_path() {
        let root = tree("unicode", &["mi año \"1\".txt"]);
        let nodes = read_dir(&root).expect("read");
        assert_eq!(Path::new(&nodes[0].path), root.join("mi año \"1\".txt"));
        assert_eq!(
            search_files(&root, "AÑO").expect("search"),
            ["mi año \"1\".txt"]
        );
    }

    #[test]
    fn an_empty_folder_lists_nothing() {
        assert!(names(&tree("empty", &[])).is_empty());
    }

    #[test]
    fn an_unreadable_folder_fails_on_its_own() {
        let root = tree("locked", &["locked/secret", "open.txt"]);
        let locked = root.join("locked");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).expect("chmod");

        assert_eq!(names(&root).len(), 2);
        assert!(read_dir(&locked).is_err());
        assert_eq!(search_files(&root, "t").expect("search"), ["open.txt"]);

        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).expect("chmod");
    }

    #[test]
    fn search_lists_name_matches_before_path_matches() {
        let root = tree(
            "rank",
            &["api/zeta.rs", "src/Api.ts", "src/other.ts", "api/a/b.rs"],
        );
        assert_eq!(
            search_files(&root, "api").expect("search"),
            ["src/Api.ts", "api/a/b.rs", "api/zeta.rs"]
        );
        assert!(search_files(&root, "  ").expect("search").is_empty());
    }

    #[test]
    fn search_skips_generated_folders_and_link_loops() {
        let root = tree(
            "skip",
            &[
                ".git/match",
                "node_modules/p/match",
                "target/match",
                "src/match",
            ],
        );
        symlink(&root, root.join("src/loop")).expect("symlink");
        assert_eq!(search_files(&root, "match").expect("search"), ["src/match"]);
    }

    #[test]
    fn search_returns_at_most_two_hundred_files() {
        let files: Vec<String> = (0..250).map(|index| format!("file-{index:03}")).collect();
        let files: Vec<&str> = files.iter().map(String::as_str).collect();
        let found = search_files(&tree("limit", &files), "file").expect("search");
        assert_eq!(found.len(), 200);
        assert_eq!(found[199], "file-199");
    }

    #[test]
    fn an_entry_is_renamed_without_replacing_another() {
        let root = tree("rename", &["a.txt", "b.txt", "dir/in.txt"]);

        rename_entry(&root, &root.join("a.txt"), " c.txt ").expect("rename a file");
        rename_entry(&root, &root.join("dir"), "folder").expect("rename a folder");

        assert!(root.join("c.txt").is_file() && !root.join("a.txt").exists());
        assert!(root.join("folder/in.txt").is_file());
        let taken = rename_entry(&root, &root.join("c.txt"), "b.txt");
        assert!(taken.expect_err("taken").contains("already exists"));
        assert!(root.join("c.txt").is_file() && root.join("b.txt").is_file());
        for wrong in ["", "..", "x/y"] {
            assert!(rename_entry(&root, &root.join("c.txt"), wrong).is_err(), "{wrong:?}");
        }
        assert!(rename_entry(&root, &root.join("c.txt"), "c.txt").is_ok());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn nothing_outside_the_workspace_or_the_workspace_itself_is_touched() {
        let root = tree("guard", &["in.txt"]);
        let outside = tree("guard-outside", &["out.txt"]);
        symlink(&outside, root.join("door")).expect("link");
        let refused: [PathBuf; 4] = [
            root.clone(),
            outside.join("out.txt"),
            root.join("../pulso-files-nobody"),
            root.join("door/out.txt"),
        ];

        for path in &refused {
            assert!(rename_entry(&root, path, "x").is_err(), "rename {path:?}");
            assert!(duplicate_entry(&root, path).is_err(), "duplicate {path:?}");
            let mut removed = false;
            let result = delete_entry(&root, path, |_| {
                removed = true;
                Ok(())
            });
            assert!(result.is_err() && !removed, "delete {path:?}");
        }
        assert!(outside.join("out.txt").is_file());
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn a_link_is_handled_as_itself_and_never_as_what_it_points_to() {
        let root = tree("link", &[]);
        let outside = tree("link-outside", &["out.txt"]);
        symlink(&outside, root.join("door")).expect("link");
        let mut seen = None;

        delete_entry(&root, &root.join("door"), |path| {
            seen = Some(path.to_path_buf());
            Ok(())
        })
        .expect("delete");
        rename_entry(&root, &root.join("door"), "gate").expect("rename");

        assert_eq!(seen, Some(root.join("door")));
        assert!(root.join("gate").is_symlink());
        assert!(outside.join("out.txt").is_file());
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn a_copy_takes_the_first_free_name_and_keeps_the_extension() {
        let root = tree("copy", &["a.txt", ".env", "Makefile", "x.tar.gz"]);

        let names: Vec<String> = ["a.txt", "a.txt", ".env", "Makefile", "x.tar.gz"]
            .iter()
            .map(|name| {
                let copy = duplicate_entry(&root, &root.join(name)).expect("copy");
                copy.file_name().expect("name").to_string_lossy().into_owned()
            })
            .collect();

        assert_eq!(names, ["a copy.txt", "a copy 2.txt", ".env copy", "Makefile copy", "x.tar copy.gz"]);
        assert_eq!(fs::read_to_string(root.join("a copy.txt")).expect("read"), "x");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_folder_is_copied_with_everything_in_it() {
        let root = tree("copy-dir", &["src/a.rs", "src/deep/b.rs"]);
        symlink("a.rs", root.join("src/link")).expect("link");

        let copy = duplicate_entry(&root, &root.join("src")).expect("copy");

        assert_eq!(copy, root.join("src copy"));
        assert!(copy.join("a.rs").is_file() && copy.join("deep/b.rs").is_file());
        assert!(copy.join("link").is_symlink());
        assert!(root.join("src/deep/b.rs").is_file());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn what_cannot_be_removed_is_reported_and_stays() {
        let root = tree("delete", &["a.txt"]);

        let result = delete_entry(&root, &root.join("a.txt"), |_| Err("no trash".to_string()));

        assert_eq!(result, Err("no trash".to_string()));
        assert!(root.join("a.txt").is_file());
        let _ = fs::remove_dir_all(&root);
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;

    #[test]
    fn windows_search_puts_matches_in_the_file_name_first() {
        let root = std::env::temp_dir().join(format!("pulso-search-{}", std::process::id()));
        for file in [r"api\other.rs", r"zz\api.rs"] {
            let path = root.join(file);
            fs::create_dir_all(path.parent().expect("folder")).expect("folder");
            fs::write(path, "").expect("file");
        }

        let found = search_files(&root, "api").expect("search");
        let _ = fs::remove_dir_all(&root);

        assert_eq!(found, [r"zz\api.rs", r"api\other.rs"]);
    }
}
