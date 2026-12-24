import { useEffect, useState } from "react";

/** The longest a text is held back for its colours. */
const WAIT_MS = 200;

/** Whether to keep a text out of sight, so it does not show plain and then change. Once shown, it stays. */
export function useColorWait(colored: boolean): boolean {
  const [shown, setShown] = useState(false);
  if (colored && !shown) setShown(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return !shown && !colored;
}
