import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { startAgentAlerts } from "./lib/agentAlerts";
import { followKeyboardLayout } from "./lib/optionKey";
import { unlockSounds } from "./lib/sounds";
import { followRemoteSessions } from "./lib/remoteSessions";
import { onAgentsChanged } from "./lib/tauri";
import { openFirstSession, startConfigSync } from "./store/persistence";
import { useAppStore } from "./store/useAppStore";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

startAgentAlerts();
followKeyboardLayout();
unlockSounds();
void onAgentsChanged((agents) => useAppStore.getState().setAgents(agents));
void startConfigSync().then(openFirstSession).then(followRemoteSessions);

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
