import { useEffect, useState } from "react";
import { session, type AppAccount } from "../lib/api";
import { on, win } from "../lib/ipc";
import { Skel, Spinner } from "../components/ui";
import { t } from "../lib/i18n";

const asset = (p: string) => `${import.meta.env.BASE_URL}${p}`;

/** Real pages of Ruby, photographed with made-up friends (public/showcase). */
const SLIDES = [
  { img: "home", title: () => t("Home") },
  { img: "customize", title: () => t("Customize") },
  { img: "graphics", title: () => t("Graphics") },
  { img: "chat", title: () => t("Chat") },
];

function Showcase() {
  const [at, setAt] = useState(0);
  // Always moves on by itself; picking a slide gives that one its full time first.
  useEffect(() => {
    const id = setTimeout(() => setAt((at + 1) % SLIDES.length), 5000);
    return () => clearTimeout(id);
  }, [at]);
  return (
    <section className="login-show" data-tauri-drag-region>
      <div className="login-shot">
        {SLIDES.map((s, i) => (
          <img key={s.img} src={asset(`showcase/${s.img}.webp`)} alt="" draggable={false} className={i === at ? "on" : ""} />
        ))}
      </div>
      <div className="login-tabs">
        {SLIDES.map((s, i) => (
          <button
            key={s.img}
            className={i === at ? "on" : ""}
            aria-pressed={i === at}
            onClick={() => setAt(i)}
          >
            {s.title()}
          </button>
        ))}
      </div>
    </section>
  );
}

export function Login() {
  const [busy, setBusy] = useState<"" | "web" | "app">("");
  const [error, setError] = useState("");
  // undefined while looking; null when the Roblox app isn't signed in.
  const [account, setAccount] = useState<AppAccount | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    void (async () => {
      // Roblox may still be rendering the picture: show the name now and ask again for it.
      for (let i = 0; live && i < 8; i++) {
        const r = await session.robloxAppProfile().catch(() => null);
        if (!live) return;
        if (r || i === 0) setAccount(r?.account ?? null);
        if (r && (!r.account || r.account.avatar)) return;
        await new Promise((done) => setTimeout(done, 2000));
      }
    })();
    const sub = on<{ signedIn: boolean }>("login-window-closed", (e) => {
      if (!e.signedIn) setBusy("");
    });
    return () => {
      live = false;
      void sub.then((un) => un());
    };
  }, []);

  const signIn = async () => {
    setError("");
    setBusy("web");
    await session.signIn().catch((e) => {
      setError(String(e));
      setBusy("");
    });
  };

  const useApp = async () => {
    setError("");
    setBusy("app");
    const res = await session.useRobloxAppSession().catch(() => ({ ok: false }));
    if (!res.ok) {
      setError(t("No signed-in Roblox app session was found on this PC."));
      setAccount(null);
      setBusy("");
    }
  };

  const webLabel = busy === "web" ? t("Finish signing in the new window...") : account ? t("Use a different account") : t("Sign in to Roblox");
  return (
    <div className="login" data-tauri-drag-region>
      <div className="login-controls">
        <button aria-label={t("Minimize")} onClick={() => win.minimize()}>
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" /></svg>
        </button>
        <button aria-label={t("Close")} onClick={() => win.close()}>
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" /></svg>
        </button>
      </div>
      <main className="login-panel" data-tauri-drag-region>
        <div className="login-brand">
          <img src={asset("RubyLauncher.png")} alt="" width={28} height={28} />
          <span>Ruby</span>
        </div>
        <div className="login-main">
          {account === undefined ? (
            <div className="login-who" aria-busy="true">
              <Skel w={88} h={88} r="50%" />
              <Skel w={150} h={24} />
              <Skel w={100} h={14} />
            </div>
          ) : account ? (
            <div className="login-who">
              {account.avatar ? <img src={account.avatar} alt="" width={88} height={88} draggable={false} /> : <span className="login-initial">{account.displayName.slice(0, 1)}</span>}
              <h1 className="ellipsis">{account.displayName}</h1>
              <p className="muted ellipsis">@{account.name}</p>
            </div>
          ) : (
            <p className="login-lead">{t("Sign in with your Roblox account to continue.")}</p>
          )}
          {account ? (
            <button className="btn btn-primary btn-block" onClick={useApp} disabled={!!busy}>
              {busy === "app" ? <Spinner size={18} /> : t("Continue")}
            </button>
          ) : null}
          <button className={`btn btn-block ${account === null ? "btn-primary" : "btn-secondary"}`} onClick={signIn} disabled={!!busy}>
            {webLabel}
          </button>
          {error ? <p className="error-text">{error}</p> : null}
        </div>
      </main>
      <Showcase />
    </div>
  );
}
