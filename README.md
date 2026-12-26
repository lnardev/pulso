# Pulso

![Pulso: a terminal built in Rust](docs/banner.jpg)

A desktop app for working with terminals by project, including terminals on other machines that keep running when you close the app or lose the connection.

Built with Tauri 2, Rust, React and xterm.js.

## Features

- **Side panels:** each can be minimized to a narrow bar, which keeps the projects on the left and the views on the right one click away.
- **Workspaces:** each folder groups its terminals. Pin, label, rename and archive them.
- **Panes:** terminals are on the left and open files and diffs on the right, or above a terminal that is already there, so both stay in view. Split the centre area to the right or downwards, and maximize a pane.
- **Files and Git:** file tree and search, viewer with highlighting and Markdown, changes and diffs, branches, commit, push, pull, merge and pull request creation, with who has reviewed and approved it.
- **Several repositories:** add a second folder to a workspace, such as the front end beside the back end. The pane menu opens Claude, Codex, Gemini or Command Code with all of them, or tells any other agent where they are; Changes, the pull request, Tasks and the Git button act on the one you choose.
- **External editor:** open the project in VS Code, Cursor or Zed.
- **Agents:** detects Claude Code, Codex, Gemini, OpenCode and Command Code in local terminals and reports their status.
- **Remote machines:** persistent terminals on other computers over SSH.
- **Appearance:** configurable themes, fonts and sizes.

## Supported systems

| System | As the app | As a remote machine |
| :--- | :--- | :--- |
| macOS | Yes | The daemon builds; installing it on a remote Mac has not been tested |
| Linux (x86_64) | Yes | Yes (x86_64, aarch64) |
| Windows (x86_64) | Yes | No |

The Linux and Windows apps are new: they are built by GitHub Actions and have not been tried on a real desktop yet. On Windows, agents are not detected.

## Download

Installers are on the [releases page](https://github.com/lnardev/pulso/releases):

| System | File |
| :--- | :--- |
| macOS, Apple Silicon | `aarch64.dmg` |
| macOS, Intel | `x64.dmg` |
| Windows (x86_64) | `.exe` |
| Linux (x86_64) | `.tar.gz`: extract it and run `bin/pulso`. It needs WebKitGTK 4.1 |

The Windows and Linux builds start with version 0.2.0 and have not been tried on a real desktop.

The app is not signed with an Apple developer certificate, so macOS blocks it the first time. Open it once, then go to `System Settings → Privacy & Security` and press `Open Anyway`.

From version 0.3.0 the app looks for a newer release and offers to install it on macOS and Windows; on Linux it offers the download. Updates are signed: the [`release`](.github/workflows/release.yml) workflow needs the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets, and only a published release marked as latest is offered.

To publish a release, set the version in `src-tauri/tauri.conf.json` and push a matching tag, such as `v0.1.0`. The [`release`](.github/workflows/release.yml) workflow builds the installers and leaves a draft release to review.

## Requirements

- Node.js 24 and stable Rust (developed with Rust 1.100).
- The [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.
- `git`. To create pull requests, also [`gh`](https://cli.github.com/).
- For remote machines, the system's `ssh` client.

## Getting started

```sh
npm ci
npm run tauri dev
```

To build the installer:

```sh
npm run tauri build
```

Before installing the daemon on other machines, read the next section: its binaries are not in the repository.

## Daemon binaries

The `Install` button sends the other machine a binary bundled with the app. The [`daemon`](.github/workflows/daemon.yml) workflow builds them for Linux and macOS. Download them before building the app:

```sh
gh run list --workflow daemon --limit 5
gh run download <run-id> -D src-tauri/daemon-bin
```

Each binary ends up in `src-tauri/daemon-bin/<system>/pulso-daemon`.

## Remote machines

1. In `Settings → Machines`, press `Add a machine`. Pick an alias from `~/.ssh/config`, or type `user@host` and the port.
2. Press `Install` on the machine's card.
3. In the sidebar, open a terminal with the machine's `+`.

Closing the app or losing the network only disconnects: the session stays on the machine and comes back with its recent output (up to 1 MiB). Closing the tab ends the session.

A right click on a machine offers:

| Option | Effect |
| :--- | :--- |
| `Disconnect` | Takes its terminals off the screen; they keep running |
| `Refresh terminals` | Brings them back |
| `Details` | Destination, port, status, system and daemon |
| `Stop…` | Ends all its terminals and the daemon |
| `Remove…` | Removes the machine from Pulso |

### SSH access

Pulso never asks for or stores passwords. The connection has to work without prompts:

- Use a key, loaded in `ssh-agent` if it has a passphrase.
- Connect once from a terminal to accept the host key.

On the remote machine, the daemon lives in `~/.pulso`. `Uninstall`, in `Settings → Machines`, stops it and deletes that folder.

Known limitation: a `localhost` link of a remote terminal opens on this computer, as no port is forwarded.

Known limitation: if you close a tab while the machine is unreachable and then quit the app, the session keeps running there.

## Worktrees

Right-click a project to work on several branches at once. **New worktree…** creates a branch in its own folder, `<repository>.worktrees/<branch>`, and lists it under the project. Ignored files such as `.env` and `node_modules` are not copied. **Worktrees…** lists every worktree of the repository, including those made by other tools, and can forget the ones whose folder is gone.

A task on the task board can also **Start in a worktree**: the branch is proposed from its text, and Claude receives the task as its first message.

**Delete worktree…** removes the folder and keeps the branch. It names the ignored files that go with it, asks a second time when there are uncommitted changes, and never deletes the main checkout.

Before deleting, its terminals are closed, along with what they started and what still holds them. A program that detached from its terminal (`setsid`), or was left by a shell that had already ended, is not detected: stop it first. On Windows only the shell itself is waited for.

## Shortcuts

| Action | macOS | Linux and Windows |
| :--- | :--- | :--- |
| Split to the right | `⌘\` | `Ctrl+⇧+\` |
| Split downwards | `⇧⌘\` | `Ctrl+Alt+\` |
| Archive the workspace | `⇧⌘⌫` | `Ctrl+⇧+⌫` |
| New tab | `⌘T` | `Ctrl+⇧+T` |
| Search files | `⌘P` | `Ctrl+⇧+P` |
| Go to the workspace 1–9 of the sidebar | `⌘1…9` | `Ctrl+1…9` |

## Development

```sh
npm run test                                                  # interface
npm run build                                                 # types and bundle
cargo test --manifest-path src-tauri/Cargo.toml --workspace   # app and daemon
```

| Folder | Contents |
| :--- | :--- |
| `src/` | React interface |
| `src-tauri/src/` | App backend |
| `src-tauri/daemon/` | `pulso-daemon`: terminals, history, protocol and client |

## License

[GPL 3.0](LICENSE) (`GPL-3.0-only`).
