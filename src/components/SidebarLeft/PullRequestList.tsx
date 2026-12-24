import type { Workspace } from "../../lib/tauri";
import { useBranch } from "../../lib/useBranch";
import { useRequestWatch } from "../../lib/useRequestWatch";
import { useAppStore } from "../../store/useAppStore";
import { requestKey, useBranchRequest } from "../../store/useBranchRequest";
import { MARK } from "../SidebarRight/PullRequest/words";
import { requestLook } from "./requestLook";
import { SectionHeading, useFolded } from "./SectionHeading";

/** Follows the branch of a workspace, so that its request is listed even while its row is folded away. */
function Follow({ path }: { path: string }) {
  useRequestWatch(path, useBranch(path));
  return null;
}

/** The requests of the branches the workspaces are on; nothing while there is none. */
export function PullRequestList() {
  const workspaces = useAppStore((state) => state.workspaces);
  const reads = useBranchRequest((state) => state.reads);
  const seen = useBranchRequest((state) => state.seen);
  const [folded] = useFolded("pulls");
  const visible = workspaces.filter((workspace) => !workspace.archived);
  const listed = visible.flatMap((workspace: Workspace) => {
    const view = reads[requestKey(workspace.path, seen[workspace.path] ?? "")]?.view;
    return view?.request ? [{ workspace, provider: view.provider, request: view.request }] : [];
  });

  return (
    <>
      {visible.map(({ id, path }) => (
        <Follow key={id} path={path} />
      ))}
      {listed.length > 0 && (
        <div className="max-h-[30%] shrink-0 overflow-y-auto border-t-2 border-border px-2 py-1">
          <SectionHeading section="pulls" title="Pull requests" count={listed.length} />
          {!folded && (
            <ul>
              {listed.map(({ workspace, provider, request }) => {
                const { word, Icon, color } = requestLook(request);
                return (
                  <li key={workspace.id}>
                    <button type="button" className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-xs hover:bg-hover" title={`${request.title} (${word})`} onClick={() => useAppStore.getState().selectWorkspace(workspace.id)}>
                      <Icon size={12} aria-hidden className={`shrink-0 ${color}`} />
                      <span className="shrink-0 text-muted">{`${MARK[provider]}${request.number}`}</span>
                      <span className="min-w-0 flex-1 truncate text-fg">{request.title}</span>
                      <span className="max-w-[35%] shrink-0 truncate text-muted">{workspace.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
