//! Terminals that do not depend on the window showing them.

mod client;
mod protocol;
mod ring;
mod server;
mod session;

pub use client::{list, Link, RemoteSession, RemoteSink, Timing};
pub use protocol::{
    build, receive, send, Answer, Call, Message, Notice, Request, SessionInfo, MAX_FRAME, VERSION,
};
pub use server::{Server, AGENT_FILE_VARIABLE};
pub use session::{is_valid_id, resolve_shell, Foreground, Launch, PtySink, Sessions};
