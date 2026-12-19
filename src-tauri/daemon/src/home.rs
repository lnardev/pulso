//! The daemon's private directory, `~/.pulso`.

use std::fs::{self, DirBuilder};
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::PathBuf;

pub struct Home {
    directory: PathBuf,
}

impl Home {
    /// Creates the directory if needed. Whoever can reach the socket can type
    /// into the terminals, so one that others can enter is refused.
    pub fn open() -> Result<Self, String> {
        let home = std::env::var_os("HOME").ok_or("no home directory")?;
        let directory = PathBuf::from(home).join(".pulso");
        let fail = |reason: String| format!("{}: {reason}", directory.display());
        match DirBuilder::new().mode(0o700).create(&directory) {
            Err(error) if error.kind() != ErrorKind::AlreadyExists => {
                return Err(fail(error.to_string()))
            }
            _ => {}
        }
        let metadata = fs::symlink_metadata(&directory).map_err(|error| fail(error.to_string()))?;
        if !metadata.is_dir() || metadata.permissions().mode() & 0o077 != 0 {
            return Err(fail("must be a directory with permissions 700".to_string()));
        }
        Ok(Self { directory })
    }

    pub fn socket(&self) -> PathBuf {
        self.directory.join("daemon.sock")
    }

    /// Held by the one daemon that is serving.
    pub fn lock(&self) -> PathBuf {
        self.directory.join("daemon.lock")
    }
}
