import { createRoot } from "react-dom/client";
import { TerminalPopup, TerminalView } from "webterm-client";
import "webterm-client/style.css";

const q = new URLSearchParams(location.search);
const lang = q.get("lang") === "de" ? "de" : "en";
const popup = q.get("term");
createRoot(document.getElementById("root")!).render(
  popup ? <TerminalPopup id={popup} lang={lang} /> : <TerminalView lang={lang} popupUrl={(id) => `/?term=${id}`} />
);
