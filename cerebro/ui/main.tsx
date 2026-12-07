import { createRoot } from "react-dom/client";
import { App } from "./app";
import "./estilo.css";

createRoot(document.getElementById("raiz") as HTMLElement).render(<App />);
