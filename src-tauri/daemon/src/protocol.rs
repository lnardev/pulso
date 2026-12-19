//! What a client and the daemon say to each other: `[length u32][kind u8][body]`,
//! with control messages as JSON and terminal bytes as they are.

use std::io::{self, ErrorKind, Read, Write};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

/// Both ends must speak the same one.
pub const VERSION: u32 = 1;
/// Longest frame either end accepts, so a bad length cannot exhaust memory.
pub const MAX_FRAME: usize = 256 * 1024;

/// What `pulso-daemon version` says: the crate's version and the protocol's.
pub fn build() -> String {
    format!("{} {VERSION}", env!("CARGO_PKG_VERSION"))
}

const CONTROL: u8 = 0;
const DATA: u8 = 1;

#[derive(Debug, PartialEq)]
pub enum Message<T> {
    Control(T),
    /// Input going to a terminal, or output coming from it.
    Data {
        id: String,
        bytes: Vec<u8>,
    },
}

/// A request and the number its reply carries.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct Call {
    pub seq: u64,
    pub request: Request,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub enum Request {
    /// Must come first.
    Hello {
        version: u32,
    },
    /// Without a `cwd`, the shell starts in the home directory.
    Create {
        id: String,
        cwd: Option<String>,
        cols: u16,
        rows: u16,
    },
    /// Takes the session over and receives its history, then what follows.
    Attach {
        id: String,
    },
    Detach {
        id: String,
    },
    Ack {
        id: String,
        bytes: usize,
    },
    Resize {
        id: String,
        cols: u16,
        rows: u16,
    },
    List,
    /// Ends every session and the daemon itself.
    Stop,
    Kill {
        id: String,
    },
}

/// What the daemon says besides terminal output.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub enum Notice {
    Reply {
        seq: u64,
        result: Result<Answer, String>,
    },
    Exit {
        id: String,
    },
    /// Comes before the history: that many of the next bytes are old output,
    /// not to be acknowledged, nor answered if they ask the terminal something.
    Attached {
        id: String,
        history: usize,
    },
    /// Another client attached to the session.
    Detached {
        id: String,
    },
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub enum Answer {
    Done,
    Sessions(Vec<SessionInfo>),
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct SessionInfo {
    pub id: String,
    pub exited: bool,
}

fn invalid(reason: impl Into<Box<dyn std::error::Error + Send + Sync>>) -> io::Error {
    io::Error::new(ErrorKind::InvalidData, reason)
}

pub fn send<T: Serialize>(writer: &mut impl Write, message: &Message<T>) -> io::Result<()> {
    let body = match message {
        Message::Control(control) => {
            let mut body = vec![CONTROL];
            serde_json::to_writer(&mut body, control)?;
            body
        }
        Message::Data { id, bytes } => {
            let length = u8::try_from(id.len()).map_err(|_| invalid("id too long"))?;
            [&[DATA, length], id.as_bytes(), bytes].concat()
        }
    };
    if body.len() > MAX_FRAME {
        return Err(invalid("frame too long"));
    }
    writer.write_all(&(body.len() as u32).to_be_bytes())?;
    writer.write_all(&body)?;
    writer.flush()
}

/// The next message, or `None` once the other end has closed between two.
pub fn receive<T: DeserializeOwned>(reader: &mut impl Read) -> io::Result<Option<Message<T>>> {
    let mut header = Vec::with_capacity(4);
    reader.by_ref().take(4).read_to_end(&mut header)?;
    if header.is_empty() {
        return Ok(None);
    }
    let header: [u8; 4] = header
        .try_into()
        .map_err(|_| io::Error::from(ErrorKind::UnexpectedEof))?;
    let length = u32::from_be_bytes(header) as usize;
    if length > MAX_FRAME {
        return Err(invalid("frame too long"));
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    parse(&body).map(Some)
}

fn parse<T: DeserializeOwned>(body: &[u8]) -> io::Result<Message<T>> {
    match body {
        [CONTROL, json @ ..] => Ok(Message::Control(
            serde_json::from_slice(json).map_err(invalid)?,
        )),
        [DATA, length, rest @ ..] if rest.len() >= usize::from(*length) => {
            let (id, bytes) = rest.split_at(usize::from(*length));
            Ok(Message::Data {
                id: String::from_utf8(id.to_vec()).map_err(invalid)?,
                bytes: bytes.to_vec(),
            })
        }
        _ => Err(invalid("unknown frame")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::ErrorKind;

    fn sent(message: &Message<Call>) -> Vec<u8> {
        let mut wire = Vec::new();
        send(&mut wire, message).expect("send");
        wire
    }

    #[test]
    fn what_is_sent_is_what_arrives() {
        let messages = [
            Message::Control(Call {
                seq: 7,
                request: Request::Resize {
                    id: "a".into(),
                    cols: 101,
                    rows: 37,
                },
            }),
            Message::Data {
                id: "a".into(),
                bytes: vec![0, 27, 255, b'\n'],
            },
            Message::Control(Call {
                seq: 8,
                request: Request::List,
            }),
        ];
        let wire: Vec<u8> = messages.iter().flat_map(|message| sent(message)).collect();
        let mut reader = wire.as_slice();

        for expected in messages {
            assert_eq!(
                receive::<Call>(&mut reader).expect("receive"),
                Some(expected)
            );
        }
        assert_eq!(receive::<Call>(&mut reader).expect("end"), None);
    }

    #[test]
    fn a_length_beyond_the_limit_is_refused_before_anything_is_read() {
        let wire = u32::MAX.to_be_bytes();
        let error = receive::<Call>(&mut wire.as_slice()).expect_err("too long");
        assert_eq!(error.kind(), ErrorKind::InvalidData);
    }

    #[test]
    fn a_message_cut_short_is_an_error() {
        let whole = sent(&Message::Data {
            id: "a".into(),
            bytes: b"hello".to_vec(),
        });
        for length in [2, 4, whole.len() - 1] {
            let error = receive::<Call>(&mut &whole[..length]).expect_err("cut");
            assert_eq!(error.kind(), ErrorKind::UnexpectedEof, "{length}");
        }
    }

    #[test]
    fn nonsense_is_an_error_not_a_panic() {
        for body in [
            &b""[..],
            b"\x07junk",
            b"\x00{not json",
            b"\x01",
            b"\x01\x09ab",
        ] {
            let mut wire = (body.len() as u32).to_be_bytes().to_vec();
            wire.extend_from_slice(body);
            let error = receive::<Call>(&mut wire.as_slice()).expect_err("nonsense");
            assert_eq!(error.kind(), ErrorKind::InvalidData, "{body:?}");
        }
    }
}
