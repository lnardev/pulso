import type { Checks, Provider } from "../../../lib/tauri";

/** What each service calls the thing. */
export const NOUN: Record<Provider, string> = { github: "pull request", gitlab: "merge request" };

export const CHECKS: Record<Checks, string> = { passing: "Checks passing", failing: "Checks failing", pending: "Checks running" };
