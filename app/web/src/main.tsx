import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LogOut } from "lucide-react";
import { TerminalPopup, TerminalView, type Lang } from "kisterminal-client";
import "kisterminal-client/style.css";
import "./style.css";
import Login from "./Login";

interface Session {
  loggedIn: boolean;
  language: "auto" | Lang;
  host?: string;
  minimizeTabs?: boolean;
}

/** Address of the window with a single session: /?term=<id> */
const popup = new URLSearchParams(location.search).get("term");

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [offline, setOffline] = useState(false);

  const load = useCallback(() => {
    setOffline(false);
    fetch("/api/session").then((r) => r.json()).then(setSession).catch(() => setOffline(true));
  }, []);
  useEffect(load, [load]);

  const lang: Lang =
    session && session.language !== "auto" ? session.language : navigator.language.startsWith("de") ? "de" : "en";
  useEffect(() => {
    document.documentElement.lang = lang;
    if (!popup) document.title = session?.host ? `${session.host} · kisterminal` : "kisterminal";
  }, [lang, session]);

  if (offline) {
    return (
      <div className="login">
        <p>{lang === "de" ? "Der Server antwortet nicht." : "The server does not answer."}</p>
        <button onClick={load}>{lang === "de" ? "Noch einmal" : "Try again"}</button>
      </div>
    );
  }
  if (!session) return null;
  if (!session.loggedIn) return <Login lang={lang} onDone={setSession} />;

  const loggedOut = () => setSession({ ...session, loggedIn: false });
  if (popup) return <TerminalPopup id={popup} lang={lang} appName="kisterminal" onUnauthorized={loggedOut} />;
  return (
    <TerminalView
      lang={lang}
      maximize={false}
      minimizeTabs={session.minimizeTabs}
      onUnauthorized={loggedOut}
      popupUrl={(id) => `/?term=${encodeURIComponent(id)}`}
      menuItems={[
        {
          label: lang === "de" ? "Abmelden" : "Log out",
          icon: <LogOut size={14} />,
          onSelect: () =>
            void fetch("/api/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then(loggedOut),
        },
      ]}
    />
  );
}

createRoot(document.getElementById("root")!).render(<App />);
