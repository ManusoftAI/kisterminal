import { createRoot } from "react-dom/client";
import { Unplug } from "lucide-react";
import { TerminalView, type Lang } from "kisterminal-client";
import "kisterminal-client/style.css";
import "./style.css";
import { cutConnection, install } from "./backend";
import { TEXTS } from "./texts";

const wish = new URLSearchParams(location.search).get("lang") ?? navigator.language;
const lang: Lang = wish.startsWith("de") ? "de" : "en";
document.documentElement.lang = lang;
install(lang);

createRoot(document.getElementById("root")!).render(
  <>
    <header>
      <span>{TEXTS[lang].banner}</span>
      <a href="https://github.com/ManusoftAI/kisterminal">GitHub</a>
    </header>
    <TerminalView
      lang={lang}
      maximize={false}
      menuItems={[{ label: TEXTS[lang].cut, icon: <Unplug size={14} />, onSelect: () => cutConnection() }]}
    />
  </>
);
