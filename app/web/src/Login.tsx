import { useState, type FormEvent } from "react";
import type { Lang } from "kisterminal-client";
import Logo from "./Logo";

const TEXT = {
  en: { password: "Password", open: "Open", 401: "That is not the password.", 429: "Too many attempts. Try again in 15 minutes.", failed: "The server does not answer." },
  de: { password: "Passwort", open: "Öffnen", 401: "Das ist nicht das Passwort.", 429: "Zu viele Versuche. In 15 Minuten geht es wieder.", failed: "Der Server antwortet nicht." },
};

export default function Login<S>({ lang, onDone }: { lang: Lang; onDone: (session: S) => void }) {
  const t = TEXT[lang];
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.ok) return onDone(await res.json());
      setError(res.status === 401 ? t[401] : res.status === 429 ? t[429] : t.failed);
    } catch {
      setError(t.failed);
    }
    setBusy(false);
  };

  return (
    <form className="login" onSubmit={submit}>
      <Logo />
      {/* Password managers want a user name to go with the password */}
      <input type="text" autoComplete="username" value="kisterminal" readOnly hidden />
      <input
        type="password"
        autoComplete="current-password"
        placeholder={t.password}
        aria-label={t.password}
        value={password}
        autoFocus
        onChange={(e) => setPassword(e.target.value)}
      />
      <button disabled={busy || !password}>{t.open}</button>
      <p role="alert">{error}</p>
    </form>
  );
}
