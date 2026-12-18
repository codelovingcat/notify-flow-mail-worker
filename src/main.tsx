import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import MailAuthGate from "./components/MailAuthGate";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MailAuthGate>{actions=><App {...actions}/>}</MailAuthGate>
  </StrictMode>
);
