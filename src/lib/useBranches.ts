import { useEffect, useState } from "react";
import { type BranchList, gitBranches } from "./tauri";

export function useBranches(root: string): { branches: BranchList | null; error: string | null } {
  const [branches, setBranches] = useState<BranchList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    gitBranches(root)
      .then(setBranches)
      .catch((failure: unknown) => setError(String(failure)));
  }, [root]);

  return { branches, error };
}
