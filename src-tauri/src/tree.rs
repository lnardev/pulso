//! A command together with whatever it starts, so that all of it can be ended.

#[cfg(unix)]
pub use unix::Tree;
#[cfg(windows)]
pub use windows::Tree;

#[cfg(unix)]
mod unix {
    use std::process::{Child, Command};

    /// The process group the command leads.
    #[derive(Debug)]
    pub struct Tree(u32);

    impl Tree {
        pub fn of(child: &Child) -> Self {
            Self(child.id())
        }

        /// Asks for the whole tree to end, letting it clean up.
        pub fn ask(&self) {
            self.signal("-TERM");
        }

        pub fn end(&self) {
            self.signal("-KILL");
        }

        fn signal(&self, signal: &str) {
            let group = format!("-{}", self.0);
            let _ = Command::new("kill").args([signal, "--", &group]).status();
        }
    }
}

#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::process::Child;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(attributes: *const c_void, name: *const u16) -> *mut c_void;
        fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
        fn TerminateJobObject(job: *mut c_void, exit_code: u32) -> i32;
    }

    /// A job object: what a process in it starts joins it too, and stays there
    /// after that process has ended. `None` where Windows refused one.
    #[derive(Debug)]
    pub struct Tree(Option<OwnedHandle>);

    impl Tree {
        pub fn of(child: &Child) -> Self {
            // SAFETY: both arguments may be null, for an unnamed job.
            let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
            if job.is_null() {
                return Self(None);
            }
            // SAFETY: `job` was just created and nothing else closes it.
            let job = unsafe { OwnedHandle::from_raw_handle(job) };
            // SAFETY: both handles are open, held by `job` and `child`.
            let joined = unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) };
            Self((joined != 0).then_some(job))
        }

        /// Console programs cannot be asked to end on Windows.
        pub fn ask(&self) {}

        pub fn end(&self) {
            if let Some(job) = &self.0 {
                // SAFETY: the handle is open for as long as `self` holds it.
                unsafe { TerminateJobObject(job.as_raw_handle(), 1) };
            }
        }
    }
}
