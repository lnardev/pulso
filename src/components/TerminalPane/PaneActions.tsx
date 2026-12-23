import { Bot, Columns2, Ellipsis, Maximize, MessageSquareText, Minimize, Rows2 } from "lucide-react";
import { useState } from "react";
import { FOLDER_AGENTS, type FolderAgent, folderNote, launchCommand } from "../../lib/agentFolders";
import { sendToTerminal } from "../../lib/comments";
import { SPLIT_KEYS } from "../../lib/usePaneShortcuts";
import { panesOf } from "../../store/arrange";
import { useAppStore } from "../../store/useAppStore";
import { ContextMenu, MenuItem } from "../ContextMenu";

const UNTYPABLE = "A folder name has characters that cannot be typed into a terminal.";

/** At the end of a pane's tab bar: maximize, once there are others, and split. */
export function PaneActions({ pane, split }: { pane: string; split: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const maximized = useAppStore((state) => panesOf(state).maximized);
  const workspace = useAppStore((state) => state.workspaces.find((entry) => entry.id === state.activeWorkspaceId));
  const { toggleMaximized, focusPane, splitPane, addCommandTab, setNotice } = useAppStore.getState();
  const folders = workspace?.folders ?? [];
  // The commands are quoted for a POSIX shell, which Windows does not start.
  const agents = navigator.userAgent.includes("Windows") ? [] : FOLDER_AGENTS;
  const label = maximized ? "Restore pane" : "Maximize pane";
  const Size = maximized ? Minimize : Maximize;
  const splitting = (direction: "right" | "down") => (): void => {
    setAt(null);
    focusPane(pane);
    splitPane(direction);
  };

  const launching = (agent: FolderAgent) => (): void => {
    setAt(null);
    const command = launchCommand(agent, folders);
    if (command === null) return setNotice(UNTYPABLE);
    focusPane(pane);
    addCommandTab(command);
  };
  const telling = (main: string) => (): void => {
    setAt(null);
    const note = folderNote([main, ...folders]);
    if (note === null) return setNotice(UNTYPABLE);
    focusPane(pane);
    void sendToTerminal(note).then((failure) => failure && setNotice(failure));
  };

  return (
    <>
      {split && (
        <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => toggleMaximized(pane)}>
          <Size size={14} aria-hidden />
        </button>
      )}
      <button
        type="button"
        className="icon-button"
        aria-label="Pane actions"
        title="Pane actions"
        aria-haspopup="menu"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt({ x: box.right, y: box.bottom });
        }}
      >
        <Ellipsis size={14} aria-hidden />
      </button>
      {at && (
        <ContextMenu label="Pane actions" at={at} align="end" onClose={() => setAt(null)}>
          <MenuItem icon={Columns2} label="Split pane right" hint={SPLIT_KEYS.right} onPick={splitting("right")} />
          <MenuItem icon={Rows2} label="Split pane down" hint={SPLIT_KEYS.down} onPick={splitting("down")} />
          {workspace && folders.length > 0 && (
            <>
              {agents.map((agent) => (
                <MenuItem key={agent.program} icon={Bot} label={`Open ${agent.name} with all folders`} onPick={launching(agent)} />
              ))}
              <MenuItem icon={MessageSquareText} label="Tell the agent about the folders" onPick={telling(workspace.path)} />
            </>
          )}
        </ContextMenu>
      )}
    </>
  );
}
