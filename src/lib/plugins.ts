// Ruby's plugin host.
//
// Plugins are small JavaScript programs the user drops into Ruby's plugins folder. Each enabled
// plugin's code is handed to this host (fetched from Rust in `listPlugins`) and run with a single
// `ruby` object as its only entry point. Plugins render their UI into a plain DOM container, so
// they don't depend on Ruby's React version or reach into its internals.
//
// Safety: each plugin runs in its own sandboxed iframe (opaque origin), so it cannot reach Ruby's
// page, cookies, storage, network or native layer. It talks to Ruby only through checked
// messages, and plugins are OFF until the user turns them on. See docs/PLUGINS.md.

import { useSyncExternalStore } from "react";
import { call } from "./ipc";

export const PLUGIN_API_VERSION = 1;

export type PluginInfo = { id: string; name: string; version: string; author: string; description: string; enabled: boolean; source?: "featured" | "local"; icon?: string | null; code?: string | null };

export type PluginPage = { pluginId: string; id: string; label: string; icon?: string; iconUrl?: string | null; mount: (container: HTMLElement) => void | (() => void) };
export type PluginSettings = { pluginId: string; id: string; title: string; mount: (container: HTMLElement) => void | (() => void) };
export type PluginCustomizeTab = { pluginId: string; id: string; label: string; icon?: string; mount: (container: HTMLElement) => void | (() => void) };

/** Public, non-sensitive bits the host hands to plugins. Never includes the Roblox cookie. */
export type PluginUser = { id: number; name: string; displayName: string };
export type HostContext = {
  toast: (m: string, kind?: "error") => void;
  navigate: (name: string) => void;
  confirm: (message: string) => Promise<boolean>;
  openExternal: (url: string) => void;
  user: PluginUser;
  version: string;
};

type RubyEvent = "navigate" | "gameLaunch" | "gameLeave";

type Registry = {
  pages: PluginPage[];
  settings: PluginSettings[];
  customizeTabs: PluginCustomizeTab[];
};

const registry: Registry = { pages: [], settings: [], customizeTabs: [] };
const listeners = new Set<() => void>();
const emitChange = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Pages contributed by plugins (shown in the left bar). */
export function usePluginPages(): PluginPage[] {
  return useSyncExternalStore(subscribe, () => registry.pages);
}
/** Settings sections contributed by plugins (shown under Ruby Settings › Plugins). */
export function usePluginSettings(): PluginSettings[] {
  return useSyncExternalStore(subscribe, () => registry.settings);
}
/** Tabs contributed by plugins to the Customize page. */
export function usePluginCustomizeTabs(): PluginCustomizeTab[] {
  return useSyncExternalStore(subscribe, () => registry.customizeTabs);
}

// ── Sandbox host ──────────────────────────────────────────────────────────────────────────────
// Every plugin runs in its own iframe with sandbox="allow-scripts" (an opaque origin): it can't
// touch Ruby's page, cookies, storage, network or native layer. It can only send the messages
// below, and Ruby checks each one. public/plugin-sandbox.js is the other side.

const SANDBOX_URL = "/plugin-sandbox.html";
const LOAD_TIMEOUT = 8000;
const BAD_CSS = /@import|url\s*\(|image-set\s*\(|expression\s*\(|javascript:|behavior\s*:|-moz-binding/i;

type Frame = {
  el: HTMLIFrameElement;
  info: PluginInfo;
  mode: "bg" | "mount";
  init: Record<string, unknown>;
  settle: (err?: Error) => void;
  onHeight?: (h: number) => void;
};
type Running = { info: PluginInfo; bg: Frame; styles: Map<number, HTMLStyleElement>; reloadTimer?: number };

const frames = new Set<Frame>();
const running = new Map<string, Running>();
let hostCtx: HostContext | null = null;
let hiddenHost: HTMLElement | null = null;

const storageKey = (id: string, key: string) => `ruby.plugin.${id}.${key}`;
function storageSnapshot(id: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const prefix = storageKey(id, "");
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) out[k.slice(prefix.length)] = localStorage.getItem(k) ?? "";
    }
  } catch {
    /* storage unavailable */
  }
  return out;
}

/** Ruby's look, so plugin pages and settings match the app. */
function themeSnapshot() {
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    // The built page links them as "./assets/…"; the sandbox only takes paths from the root.
    .map((l) => new URL(l.href, location.href))
    .filter((u) => u.origin === location.origin)
    .map((u) => u.pathname + u.search);
  const inline = [...document.querySelectorAll<HTMLStyleElement>("style:not([data-plugin])")].map((s) => s.textContent ?? "");
  return { links, inline, rootClass: document.documentElement.className, rootStyle: document.documentElement.getAttribute("style") ?? "" };
}

function postTo(f: Frame, msg: unknown) {
  f.el.contentWindow?.postMessage(msg, "*");
}

/** Create a sandboxed frame running `info`'s code. `ready` settles once the code has run. */
function createFrame(info: PluginInfo, mode: "bg" | "mount", parent: HTMLElement, extra: Record<string, unknown>) {
  const el = document.createElement("iframe");
  el.setAttribute("sandbox", "allow-scripts");
  el.setAttribute("referrerpolicy", "no-referrer");
  el.setAttribute("title", info.name);
  el.className = mode === "bg" ? "plugin-bg-frame" : "plugin-frame";
  el.src = SANDBOX_URL;
  let settle: (err?: Error) => void = () => {};
  const ready = new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => settle(new Error("timed out")), LOAD_TIMEOUT);
    let done = false;
    settle = (err) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
  });
  const init = {
    t: "init",
    mode,
    code: info.code,
    info: { id: info.id, name: info.name, icon: info.icon ?? null, user: hostCtx?.user, version: hostCtx?.version },
    storage: storageSnapshot(info.id),
    ...extra,
  };
  const frame: Frame = { el, info, mode, init, settle: (e) => settle(e) };
  frames.add(frame);
  parent.append(el);
  return { frame, ready };
}

function destroyFrame(f: Frame) {
  if (!frames.delete(f)) return;
  postTo(f, { t: "unload" });
  f.settle(new Error("closed"));
  // Give the plugin a moment to run its cleanup, then drop the frame.
  window.setTimeout(() => f.el.remove(), 50);
}

type RegisterMsg = { kind?: string; id?: string; label?: string; title?: string; icon?: string; iconUrl?: string | null };
function addRegistration(info: PluginInfo, m: RegisterMsg) {
  const id = String(m.id ?? "").slice(0, 64);
  const mountFor = (kind: string) => (container: HTMLElement) => mountInFrame(info.id, { kind, id }, container);
  const label = String(m.label || info.name).slice(0, 60);
  const icon = m.icon ? String(m.icon).slice(0, 40) : undefined;
  // After a restart (settings changed) keep existing entries, so open panels aren't redrawn.
  const has = (list: Array<{ pluginId: string; id: string }>) => list.some((x) => x.pluginId === info.id && x.id === id);
  if ((m.kind === "page" && has(registry.pages)) || (m.kind === "settings" && has(registry.settings)) || (m.kind === "customize" && has(registry.customizeTabs))) return;
  if (m.kind === "page") {
    // Only the plugin's own icon (a data: URL Ruby made from its folder) may be used as an image.
    const iconUrl = m.iconUrl && m.iconUrl === info.icon ? m.iconUrl : null;
    registry.pages = [...registry.pages, { pluginId: info.id, id, label, icon, iconUrl, mount: mountFor("page") }];
  } else if (m.kind === "settings") {
    registry.settings = [...registry.settings, { pluginId: info.id, id, title: String(m.title || info.name).slice(0, 60), mount: mountFor("settings") }];
  } else if (m.kind === "customize") {
    registry.customizeTabs = [...registry.customizeTabs, { pluginId: info.id, id, label, icon, mount: mountFor("customize") }];
  } else return;
  emitChange();
}

function dropRegistrations(pluginId: string) {
  registry.pages = registry.pages.filter((p) => p.pluginId !== pluginId);
  registry.settings = registry.settings.filter((p) => p.pluginId !== pluginId);
  registry.customizeTabs = registry.customizeTabs.filter((p) => p.pluginId !== pluginId);
  emitChange();
}

/** Draw one plugin page / settings section / tab into `container`, in its own sandboxed frame. */
function mountInFrame(pluginId: string, target: { kind: string; id: string }, container: HTMLElement) {
  const r = running.get(pluginId);
  if (!r) return;
  const box = document.createElement("div");
  box.className = `plugin-frame-box plugin-frame-${target.kind}`;
  container.append(box);
  const { frame, ready } = createFrame(r.info, "mount", box, { target, theme: themeSnapshot() });
  // The frame grows to fit what the plugin draws; Ruby's page scrolls as usual.
  frame.onHeight = (h) => (frame.el.style.height = `${Math.max(20, Math.min(h, 4000))}px`);
  ready.catch((e: Error) => {
    if (!frames.has(frame) && e.message === "closed") return;
    frame.el.remove();
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = `${r.info.name} couldn't show this: ${e.message}`;
    box.append(p);
  });
  return () => {
    destroyFrame(frame);
    window.setTimeout(() => box.remove(), 60);
  };
}

function stopPlugin(pluginId: string, keepRegistrations = false) {
  const r = running.get(pluginId);
  if (!r) return;
  window.clearTimeout(r.reloadTimer);
  destroyFrame(r.bg);
  r.styles.forEach((s) => s.remove());
  running.delete(pluginId);
  if (!keepRegistrations) dropRegistrations(pluginId);
}

async function startPlugin(info: PluginInfo): Promise<boolean> {
  if (!hiddenHost) {
    hiddenHost = document.createElement("div");
    hiddenHost.className = "plugin-bg-host";
    hiddenHost.setAttribute("aria-hidden", "true");
    document.body.append(hiddenHost);
  }
  const { frame, ready } = createFrame(info, "bg", hiddenHost, {});
  running.set(info.id, { info, bg: frame, styles: new Map() });
  try {
    await ready;
    return true;
  } catch (e) {
    console.error(`[plugin ${info.id}] failed to load`, e);
    if (running.get(info.id)?.bg === frame) stopPlugin(info.id);
    return false;
  }
}

/** Restart a plugin's main instance (after its settings change, so it re-applies them). Open
 *  pages and settings panels stay as they are. */
function reloadBg(pluginId: string) {
  const r = running.get(pluginId);
  if (!r) return;
  const info = r.info;
  // Its old styles stay until the new instance has added its own, so the look doesn't flicker.
  const old = [...r.styles.values()];
  r.styles.clear();
  stopPlugin(pluginId, true);
  void startPlugin(info).finally(() => old.forEach((s) => s.remove()));
}

function frameFor(source: MessageEventSource | null): Frame | undefined {
  if (!source) return undefined;
  for (const f of frames) if (f.el.contentWindow === source) return f;
  return undefined;
}

window.addEventListener("message", (e) => {
  const f = frameFor(e.source);
  if (!f) return; // not one of our plugin frames
  const m = e.data as Record<string, unknown> & { t?: string };
  if (!m || typeof m !== "object") return;
  const id = f.info.id;
  const r = running.get(id);
  const isBg = f.mode === "bg" && r?.bg === f;
  switch (m.t) {
    case "ready":
      postTo(f, f.init);
      break;
    case "loaded":
      f.settle();
      break;
    case "error":
      console.error(`[plugin ${id}]`, m.message);
      f.settle(new Error(String(m.message ?? "error").split("\n")[0].slice(0, 200)));
      break;
    case "log":
      console.error(`[plugin ${id}]`, m.message);
      break;
    case "register":
      if (isBg) addRegistration(f.info, m as RegisterMsg);
      break;
    case "styles": {
      if (!isBg || !r) break;
      const css = String(m.css ?? "");
      if (css.length > 50_000 || BAD_CSS.test(css) || r.styles.size >= 50) break;
      const el = document.createElement("style");
      el.dataset.plugin = id;
      el.textContent = css;
      document.head.append(el);
      r.styles.set(Number(m.sid), el);
      break;
    }
    case "unstyle":
      if (isBg && r) {
        r.styles.get(Number(m.sid))?.remove();
        r.styles.delete(Number(m.sid));
      }
      break;
    case "toast":
      hostCtx?.toast(String(m.msg ?? "").slice(0, 300), m.kind === "error" ? "error" : undefined);
      break;
    case "confirm":
      // Always say which plugin is asking, so a plugin can't pose as Ruby.
      void hostCtx?.confirm(`${f.info.name}: ${String(m.msg ?? "").slice(0, 300)}`).then((ok) => postTo(f, { t: "reply", n: m.n, value: ok }));
      break;
    case "open": {
      const url = String(m.url ?? "");
      if (/^https?:\/\//i.test(url)) hostCtx?.openExternal(url);
      break;
    }
    case "nav":
      hostCtx?.navigate(String(m.name ?? "").slice(0, 40));
      break;
    case "set": {
      const key = String(m.key ?? "").slice(0, 200);
      const value = String(m.value ?? "");
      if (value.length > 1_000_000) break;
      try {
        localStorage.setItem(storageKey(id, key), value);
      } catch {
        /* best effort */
      }
      for (const other of frames) if (other !== f && other.info.id === id) postTo(other, { t: "storage", key, value });
      // Changed from a page or settings panel: restart the main instance so it applies it.
      if (f.mode === "mount" && r) {
        window.clearTimeout(r.reloadTimer);
        r.reloadTimer = window.setTimeout(() => reloadBg(id), 300);
      }
      break;
    }
    case "height":
      f.onHeight?.(Number(m.h) || 0);
      break;
  }
});

/** Send a Ruby event to every running plugin. */
export function emitRubyEvent(event: RubyEvent, payload?: unknown) {
  let data: unknown = undefined;
  try {
    data = payload === undefined ? undefined : JSON.parse(JSON.stringify(payload));
  } catch {
    data = undefined;
  }
  for (const r of running.values()) postTo(r.bg, { t: "event", event, payload: data });
}

/** Stop every plugin (used before reloading them). */
export function unloadPlugins() {
  for (const id of [...running.keys()]) stopPlugin(id);
  registry.pages = [];
  registry.settings = [];
  registry.customizeTabs = [];
  emitChange();
}

/** Load and run every enabled plugin, each in its own sandbox. Safe to call again. */
export async function loadPlugins(host: HostContext) {
  hostCtx = host;
  unloadPlugins();
  let res: { plugins: PluginInfo[] };
  try {
    res = await call<{ plugins: PluginInfo[] }>("listPlugins");
  } catch {
    return;
  }
  await Promise.all(
    res.plugins
      .filter((info) => info.enabled && info.code)
      .map(async (info) => {
        const ok = await startPlugin(info);
        if (!ok) host.toast(`Plugin "${info.name}" failed to load.`, "error");
      }),
  );
}

/** Current plugin registrations (for non-React callers and tests). */
export function pluginRegistrations() {
  return { pages: registry.pages, settings: registry.settings, customizeTabs: registry.customizeTabs };
}
