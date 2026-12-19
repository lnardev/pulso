//! `pulso-daemon serve | connect | stop | version`

#[cfg(unix)]
mod connect;
#[cfg(unix)]
mod home;
#[cfg(unix)]
mod serve;

#[cfg(unix)]
fn main() -> std::process::ExitCode {
    let subcommand = std::env::args().nth(1);
    let outcome = match subcommand.as_deref() {
        Some("serve") => serve::run(),
        Some("connect") => connect::bridge(),
        Some("stop") => connect::stop(),
        Some("version") => {
            println!("{}", pulso_daemon::build());
            Ok(())
        }
        _ => Err("usage: pulso-daemon serve | connect | stop | version".into()),
    };
    match outcome {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(reason) => {
            eprintln!("pulso-daemon: {reason}");
            std::process::ExitCode::FAILURE
        }
    }
}

#[cfg(not(unix))]
fn main() -> std::process::ExitCode {
    eprintln!("pulso-daemon: not supported on this system yet");
    std::process::ExitCode::FAILURE
}
