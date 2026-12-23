import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { call, win } from "../lib/ipc";
import { setBackgroundFile } from "../lib/appearance";
import { useMe, useUi } from "../app/store";
import { useAccountType } from "../lib/accountType";
import { Icon, Spinner } from "./ui";
import { t } from "../lib/i18n";

type Credit = { author?: string | null; source?: string | null; page?: string | null; site: "Wallhaven" | "MoeWalls"; title?: string };
type Result = { id: string; kind: "picture" | "video"; title?: string; thumb: string; file?: string; page: string; wallhavenId?: string; credit?: Credit; resolution?: string };
type Page = { items: Result[]; lastPage?: number };

const CREDIT_KEY = "ruby.bgCredit";

export function backgroundCredit(): Credit | null {
  try {
    return JSON.parse(localStorage.getItem(CREDIT_KEY) ?? "null");
  } catch {
    return null;
  }
}
export function setBackgroundCredit(c: Credit | null) {
  try {
    if (c) localStorage.setItem(CREDIT_KEY, JSON.stringify(c));
    else localStorage.removeItem(CREDIT_KEY);
  } catch {
    /* credit display only */
  }
}

/** Where the current background came from, linking back to it. */
export function CreditLine() {
  const c = backgroundCredit();
  if (!c) return null;
  const link = c.source || c.page;
  return (
    <span className="muted small wp-credit">
      {c.title ? <b>{c.title}</b> : t("Background")}
      {c.author ? <> {t("by {author}", { author: c.author })}</> : null} · {t("from {site}", { site: c.site })}
      {link ? (
        <>
          {" · "}
          <button className="link small" onClick={() => void win.openExternal(link)}>
            {c.source ? t("original") : t("view")}
          </button>
        </>
      ) : null}
    </span>
  );
}

const b64ToBlob = (data: string, mime: string) => {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out], { type: mime });
};

/** A search preview, fetched by Ruby and shown as a data URL. */
function Preview({ url }: { url: string }) {
  const q = useQuery({ queryKey: ["wpThumb", url], queryFn: () => call<string>("wallpaperThumb", url), staleTime: Infinity, retry: 1 });
  return q.data ? <img src={q.data} alt="" draggable={false} /> : <span className={`wp-ph ${q.isError ? "err" : "skel"}`} />;
}

const MATURE_KEY = "ruby.matureWallpapers";
const WAIT = 3;

/** Shown before mature pictures are turned on. Continue can't be pressed for a few seconds, so nobody clicks through by accident. */
function MatureWarning({ onDone }: { onDone: (ok: boolean) => void }) {
  const [left, setLeft] = useState(WAIT);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onDone(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);
  return createPortal(
    <div className="modal-scrim confirm-scrim" onClick={() => onDone(false)}>
      <div className="buy-dialog confirm-dialog" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <p>{t("Mature pictures can be suggestive or inappropriate. Show them?")}</p>
        <div className="confirm-actions">
          <button className="btn btn-secondary" autoFocus onClick={() => onDone(false)}>
            {t("Cancel")}
          </button>
          <button className="btn btn-primary" disabled={left > 0} onClick={() => onDone(true)}>
            {left > 0 ? t("Continue ({n})", { n: left }) : t("Continue")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Mature pictures: off until turned on, for this account only, and only offered to adults. */
function useMature() {
  const me = useMe();
  const band = useAccountType().data?.band;
  const adult = band === "18-20" || band === "21+";
  const [saved, setSaved] = useState(() => localStorage.getItem(MATURE_KEY));
  const set = (on: boolean) => {
    if (on) localStorage.setItem(MATURE_KEY, String(me.id));
    else localStorage.removeItem(MATURE_KEY);
    setSaved(on ? String(me.id) : null);
  };
  return { adult, on: adult && !!me.id && saved === String(me.id), set };
}

/** Live wallpapers from MoeWalls and pictures from Wallhaven; picking one makes it the background. */
export function WallpaperSearch({ onPicked }: { onPicked: () => void }) {
  const { toast } = useUi();
  const [kind, setKind] = useState<"video" | "picture">("video");
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const mature = useMature();
  const [warn, setWarn] = useState(false);
  const showMature = kind === "picture" && mature.on;

  // Search as you type, once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setQ(draft.trim()), 450);
    return () => clearTimeout(timer);
  }, [draft]);

  const search = useInfiniteQuery({
    queryKey: ["wallpapers", kind, q, showMature],
    queryFn: ({ pageParam }) => (kind === "picture" ? call<Page>("wallpaperPictures", q, pageParam, showMature) : call<Page>("wallpaperVideos", q, pageParam)),
    initialPageParam: 1,
    getNextPageParam: (last, all) => (last.lastPage && all.length < last.lastPage ? all.length + 1 : undefined),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const items = search.data?.pages.flatMap((p) => p.items ?? []) ?? [];
  // Load the next page when the end of the results is near. The grid scrolls by itself, so the marker
  // is inside it and measured against it: below the grid it would always be on screen, loading forever.
  const grid = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = search;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void fetchNextPage();
      },
      { root: grid.current, rootMargin: "300px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, items.length]);

  const pick = async (r: Result) => {
    setBusy(r.id);
    try {
      const file = r.kind === "video" ? await call<string>("wallpaperVideoFile", r.page) : r.file!;
      const credit: Credit | null =
        r.credit ?? (r.wallhavenId ? await call<Credit>("wallpaperCredit", r.wallhavenId).catch(() => ({ site: "Wallhaven" as const, page: r.page })) : null);
      const { mime, data } = await call<{ mime: string; data: string }>("wallpaperDownload", file);
      const ext = mime.split("/")[1] ?? "bin";
      const thumb = await call<string>("wallpaperThumb", r.thumb).catch(() => null);
      setBackgroundCredit(credit);
      await setBackgroundFile(new File([b64ToBlob(data, mime)], `${r.id}.${ext}`, { type: mime }), { id: r.id, title: r.title ?? r.credit?.title ?? (r.kind === "video" ? t("Live wallpaper") : t("Wallhaven picture")), thumb, credit });
      toast(r.title ? t("Background set: {title}.", { title: r.title }) : t("Background set."));
      onPicked();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="wp-search">
      <div className="wp-search-bar">
        <label className="wp-search-input">
          <Icon name="magnifying-glass" size={18} />
          <input
            placeholder={kind === "video" ? t("Search live wallpapers: rain, genshin, lofi…") : t("Search pictures: night city, landscape…")}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {draft ? (
            <button className="icon-btn" aria-label={t("Clear search")} onClick={() => setDraft("")}>
              <Icon name="x-small" size={16} />
            </button>
          ) : null}
        </label>
        <div className="segmented small">
          <button className={kind === "video" ? "active" : ""} onClick={() => setKind("video")}>
            {t("Live")}
          </button>
          <button className={kind === "picture" ? "active" : ""} onClick={() => setKind("picture")}>
            {t("Pictures")}
          </button>
        </div>
        {kind === "picture" && mature.adult ? (
          <label className="wp-mature">
            {t("Mature")}
            <input type="checkbox" className="switch" checked={mature.on} onChange={(e) => (e.target.checked ? setWarn(true) : mature.set(false))} />
          </label>
        ) : null}
      </div>
      {search.isLoading ? (
        <div className="wp-grid">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} className="wp-tile">
              <span className="wp-ph skel" />
            </span>
          ))}
        </div>
      ) : search.error && !items.length ? (
        <div className="muted small">{search.error instanceof Error ? search.error.message : t("Search isn't available right now.")}</div>
      ) : !items.length ? (
        <div className="muted small">{t("Nothing found. Try other words.")}</div>
      ) : (
        <div ref={grid} className="wp-grid" key={`${kind}:${q}:${showMature}`}>
          {items.map((r) => (
            <button key={r.id} className="wp-tile" disabled={!!busy} onClick={() => void pick(r)} title={r.title ?? r.resolution ?? ""}>
              <Preview url={r.thumb} />
              {r.kind === "video" ? <span className="bg-tile-tag">{t("LIVE")}</span> : null}
              {r.title ? <span className="wp-title ellipsis">{r.title}</span> : null}
              {busy === r.id ? (
                <span className="wp-busy">
                  <Spinner size={20} />
                </span>
              ) : null}
            </button>
          ))}
          {hasNextPage ? (
            <div ref={sentinel} className="wp-sentinel">
              {isFetchNextPageError && !isFetchingNextPage ? (
                <button className="btn btn-secondary btn-small" onClick={() => void fetchNextPage()}>
                  {t("Try again")}
                </button>
              ) : isFetchingNextPage ? (
                <Spinner size={20} />
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      {warn ? (
        <MatureWarning
          onDone={(ok) => {
            setWarn(false);
            if (ok) mature.set(true);
          }}
        />
      ) : null}
    </div>
  );
}
