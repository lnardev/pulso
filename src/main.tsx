import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { useAppStore } from "./store/useAppStore";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

useAppStore.getState().addTab();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
