import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestKey, useBranchRequest } from "./useBranchRequest";

const ipc = vi.hoisted(() => ({ prCurrent: vi.fn() }));
vi.mock("../lib/tauri", () => ipc);

const found = { provider: "github", request: { number: 61 } };
const read = () => useBranchRequest.getState().reads[requestKey("/code/api", "feature/x")];

describe("useBranchRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBranchRequest.setState(useBranchRequest.getInitialState());
    ipc.prCurrent.mockResolvedValue(found);
  });

  it("keeps the last answer when asking again fails, and says why", async () => {
    await useBranchRequest.getState().reload("/code/api", "feature/x");
    ipc.prCurrent.mockRejectedValue("no network");

    await useBranchRequest.getState().reload("/code/api", "feature/x");

    expect(read()).toEqual({ view: found, error: "no network" });
  });

  it("still asks when loading a branch the sidebar only saw", async () => {
    useBranchRequest.getState().see("/code/api", "main");

    useBranchRequest.getState().load("/code/api", "main");

    expect(ipc.prCurrent).toHaveBeenCalledWith("/code/api");
  });
});
