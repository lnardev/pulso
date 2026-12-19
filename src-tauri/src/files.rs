//! Listing, search, reading and creation of the files of a workspace folder.
use std::fs;
use std::io::Read;
use std::path::Path;

use serde::Serialize;

/// Folders that search skips: version control data and generated output.
const NOT_SEARCHED: [&str; 3] = [".git", "node_modules", "target"];
const MAX_RESULTS: usize = 200;
/// Larger files are left to an editor: showing them would freeze the window.
const SHOWN_LIMIT: u64 = 1024 * 1024;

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
}

/// The content of one file, to show it. Links are followed.
pub fn read_text(path: &Path) -> Result<FileText, String> {
    let fail = |error: std::io::Error| format!("cannot read {}: {error}", path.display());
    // A folder has no text, and reading a pipe or a device may never end.
    if !fs::metadata(path).map_err(fail)?.is_file() {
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
    Ok(FileText { text, size })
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
pub fn fs_read_dir(path: String) -> Result<Vec<FileNode>, String> {
    read_dir(Path::new(&path))
}

#[tauri::command(async)]
pub fn fs_create_file(parent: String, name: String) -> Result<(), String> {
    create_file(Path::new(&parent), &name)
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
