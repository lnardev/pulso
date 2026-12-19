import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { followKeyboardLayout } from "./lib/optionKey";
import { onAgentsChanged } from "./lib/tauri";
import { openFirstSession, startConfigSync } from "./store/persistence";
import { useAppStore } from "./store/useAppStore";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

followKeyboardLayout();
void onAgentsChanged((agents) => useAppStore.getState().setAgents(agents));
void startConfigSync().then(openFirstSession);

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
