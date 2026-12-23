// Ruby plugin sandbox runtime. Runs inside an opaque-origin iframe (sandbox="allow-scripts").
//
// The plugin talks to Ruby only through postMessage; Ruby checks every request. Two modes:
//   "bg"    - the plugin's main instance (hidden): registrations, events, styles added to Ruby.
//   "mount" - a visible frame for one page / settings section / Customize tab. The plugin's code
//             runs again here and the matching `mount` draws into this frame's document.
(function () {
  "use strict";
  var parentWin = window.parent;
  var started = false;
  var mode = "bg";
  var target = null;
  var info = null;
  var store = {};
  var unloaders = [];
  var defs = { page: {}, settings: {}, customize: {} };
  var mountCleanup = null;
  var nextReq = 1;
  var replies = {};
  var nextStyle = 1;

  function post(msg) {
    parentWin.postMessage(msg, "*");
  }
  function errText(e) {
    try {
      return String((e && (e.stack || e.message)) || e).slice(0, 2000);
    } catch (_) {
      return "error";
    }
  }
  function badCss(text) {
    return /@import|url\s*\(|image-set\s*\(|expression\s*\(|javascript:|behavior\s*:|-moz-binding/i.test(text);
  }
  function checkCss(css) {
    var text = String(css);
    if (text.length > 50000) throw new Error("ruby.addStyles: CSS is too large (50 KB max)");
    if (badCss(text)) throw new Error("ruby.addStyles: CSS can't load resources (url(), @import)");
    return text;
  }
  function str(v, max) {
    return String(v == null ? "" : v).slice(0, max);
  }

  function makeApi() {
    function register(kind, def, extra) {
      if (!def || typeof def.mount !== "function") throw new Error("ruby.register: mount(container) is required");
      var id = str(def.id, 64);
      defs[kind][id] = def;
      if (mode === "bg") {
        post({ t: "register", kind: kind, id: id, label: str(def.label, 60), title: str(def.title, 60), icon: str(def.icon, 40), iconUrl: extra && def.iconUrl ? str(def.iconUrl, 400000) : null });
      }
    }
    return Object.freeze({
      id: info.id,
      name: info.name,
      apiVersion: 1,
      sandboxed: true,
      version: info.version,
      user: Object.freeze({ id: info.user.id, name: info.user.name, displayName: info.user.displayName }),
      iconUrl: info.icon || null,
      registerPage: function (p) { register("page", p, true); },
      registerSettings: function (s) { register("settings", s); },
      registerCustomizeTab: function (c) { register("customize", c); },
      on: function (event, cb) {
        if (mode !== "bg" || typeof cb !== "function") return;
        window.addEventListener("ruby:" + event, function (e) { cb(e.detail); });
      },
      onUnload: function (cb) {
        if (typeof cb === "function") unloaders.push(cb);
      },
      addStyles: function (css) {
        var text = checkCss(css);
        if (mode === "bg") {
          var sid = nextStyle++;
          post({ t: "styles", sid: sid, css: text });
          var gone = false;
          return function () {
            if (gone) return;
            gone = true;
            post({ t: "unstyle", sid: sid });
          };
        }
        var el = document.createElement("style");
        el.textContent = text;
        document.head.append(el);
        return function () { el.remove(); };
      },
      toast: function (message, kind) { post({ t: "toast", msg: str(message, 300), kind: kind === "error" ? "error" : undefined }); },
      confirm: function (message) {
        var n = nextReq++;
        post({ t: "confirm", n: n, msg: str(message, 300) });
        return new Promise(function (resolve) { replies[n] = resolve; });
      },
      openExternal: function (url) {
        if (/^https?:\/\//i.test(String(url))) post({ t: "open", url: str(url, 2000) });
      },
      navigate: function (name) { post({ t: "nav", name: str(name, 40) }); },
      storage: Object.freeze({
        get: function (key) {
          key = str(key, 200);
          return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
        },
        set: function (key, value) {
          key = str(key, 200);
          value = String(value);
          if (value.length > 1000000) throw new Error("ruby.storage: value is too large (1 MB max)");
          store[key] = value;
          post({ t: "set", key: key, value: value });
        },
      }),
    });
  }

  function applyTheme(theme) {
    if (!theme) return;
    (theme.links || []).forEach(function (href) {
      if (!/^\/[^/]/.test(href)) return; // Ruby's own stylesheets only
      var l = document.createElement("link");
      l.rel = "stylesheet";
      l.href = href;
      document.head.append(l);
    });
    (theme.inline || []).forEach(function (css) {
      var s = document.createElement("style");
      s.textContent = css;
      document.head.append(s);
    });
    document.documentElement.className = str(theme.rootClass, 1000);
    if (theme.rootStyle) document.documentElement.setAttribute("style", str(theme.rootStyle, 5000));
    var fix = document.createElement("style");
    fix.textContent =
      "html, body { background: transparent !important; margin: 0 !important; min-width: 0 !important; height: auto !important; min-height: 0 !important; overflow: hidden !important; }" +
      "#ruby-plugin-root { display: flow-root; }";
    document.head.append(fix);
  }
  function run(code, done) {
    window.__rubyPluginApi = makeApi();
    var src =
      '(function () { var ruby = window.__rubyPluginApi; delete window.__rubyPluginApi;\n' +
      "try { (function (ruby) {\n\"use strict\";\n" + code + "\n}).call(undefined, ruby); window.__rubyPluginOk = true; }\n" +
      "catch (e) { window.__rubyPluginErr = e; } })();\n" +
      "//# sourceURL=ruby-plugin://" + encodeURIComponent(info.id) + "/index.js\n";
    var url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    var el = document.createElement("script");
    var syntaxErr = null;
    var onErr = function (ev) { syntaxErr = ev.error || ev.message; };
    window.addEventListener("error", onErr);
    el.src = url;
    el.onload = el.onerror = function () {
      window.removeEventListener("error", onErr);
      URL.revokeObjectURL(url);
      el.remove();
      if (window.__rubyPluginOk) done(null);
      else done(window.__rubyPluginErr || syntaxErr || new Error("the plugin's script didn't run"));
    };
    document.head.append(el);
  }

  function reportHeight() {
    var root = document.getElementById("ruby-plugin-root");
    if (!root) return;
    var send = function () { post({ t: "height", h: Math.ceil(root.getBoundingClientRect().height) }); };
    new ResizeObserver(send).observe(root);
    send();
  }

  function doMount() {
    var def = defs[target.kind] && defs[target.kind][target.id];
    if (!def) throw new Error("this plugin no longer provides " + target.kind + " \"" + target.id + "\"");
    var root = document.createElement("div");
    root.id = "ruby-plugin-root";
    // Rows in a settings section look like the ones in Ruby's own settings.
    if (target.kind === "settings") root.className = "device-prefs";
    document.body.append(root);
    var r = def.mount(root);
    if (typeof r === "function") mountCleanup = r;
    reportHeight();
  }

  function unload() {
    try { if (mountCleanup) mountCleanup(); } catch (_) {}
    unloaders.forEach(function (cb) { try { cb(); } catch (_) {} });
    unloaders = [];
  }

  window.addEventListener("message", function (e) {
    if (e.source !== parentWin) return;
    var m = e.data;
    if (!m || typeof m !== "object") return;
    if (m.t === "init" && !started) {
      started = true;
      mode = m.mode === "mount" ? "mount" : "bg";
      target = m.target || null;
      info = m.info;
      store = m.storage || {};
      if (mode === "mount") applyTheme(m.theme);
      run(m.code, function (err) {
        if (err) return post({ t: "error", message: errText(err) });
        if (mode === "mount") {
          try { doMount(); } catch (e2) { return post({ t: "error", message: errText(e2) }); }
        }
        post({ t: "loaded" });
      });
    } else if (m.t === "event" && mode === "bg") {
      window.dispatchEvent(new CustomEvent("ruby:" + str(m.event, 40), { detail: m.payload }));
    } else if (m.t === "reply" && replies[m.n]) {
      var cb = replies[m.n];
      delete replies[m.n];
      cb(m.value === true);
    } else if (m.t === "storage") {
      store[str(m.key, 200)] = String(m.value);
    } else if (m.t === "unload") {
      unload();
    }
  });
  window.addEventListener("error", function (ev) {
    if (started) post({ t: "log", message: errText(ev.error || ev.message) });
  });
  post({ t: "ready" });
})();
