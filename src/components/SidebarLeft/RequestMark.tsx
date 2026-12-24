import { useRequestWatch } from "../../lib/useRequestWatch";
import { requestKey, useBranchRequest } from "../../store/useBranchRequest";
import { MARK, NOUN } from "../SidebarRight/PullRequest/words";
import { requestLook } from "./requestLook";

/** How the request of the branch of a project stands, if it has one. */
export function RequestMark({ path, branch }: { path: string; branch: string }) {
  const view = useBranchRequest((state) => state.reads[requestKey(path, branch)]?.view);
  useRequestWatch(path, branch);

  if (!view?.request) return null;
  const { word, Icon, color } = requestLook(view.request);
  const noun = NOUN[view.provider];
  const label = `${noun.charAt(0).toUpperCase()}${noun.slice(1)} ${MARK[view.provider]}${view.request.number}, ${word}`;

  return (
    <span role="img" aria-label={label} title={label} className={`ml-auto shrink-0 ${color}`}>
      <Icon size={12} aria-hidden />
    </span>
  );
}
