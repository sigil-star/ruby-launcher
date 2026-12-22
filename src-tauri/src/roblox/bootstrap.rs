//! Ruby's own Roblox bootstrapper + client info.
//!
//! When Roblox ships an update, the current version isn't installed yet. Launching an older
//! RobloxPlayerBeta makes it hand off to Roblox's own installer (that's the installer window
//! users saw, and the installer then launches the game itself so Ruby loses track of it).
//! Instead, Ruby installs the current version the same way Bloxstrap/weblauncher do: read the
//! package manifest from setup.rbxcdn.com and unpack the zips into Roblox's Versions folder.

use crate::state::AppState;
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

const SETUP: &str = "https://setup.rbxcdn.com";

/// Where each player package unpacks (same layout Roblox's installer produces).
fn package_dir(name: &str) -> &'static str {
    match name {
        "RobloxApp.zip" | "redist.zip" | "WebView2.zip" => "",
        "shaders.zip" => "shaders/",
        "ssl.zip" => "ssl/",
        "WebView2RuntimeInstaller.zip" => "WebView2RuntimeInstaller/",
        "content-avatar.zip" => "content/avatar/",
        "content-configs.zip" => "content/configs/",
        "content-fonts.zip" => "content/fonts/",
        "content-sky.zip" => "content/sky/",
        "content-sounds.zip" => "content/sounds/",
        "content-textures2.zip" => "content/textures/",
        "content-models.zip" => "content/models/",
        "content-textures3.zip" => "PlatformContent/pc/textures/",
        "content-terrain.zip" => "PlatformContent/pc/terrain/",
        "content-platform-fonts.zip" => "PlatformContent/pc/fonts/",
        "content-platform-dictionaries.zip" => "PlatformContent/pc/shared_compression_dictionaries/",
        "extracontent-luapackages.zip" => "ExtraContent/LuaPackages/",
        "extracontent-translations.zip" => "ExtraContent/translations/",
        "extracontent-models.zip" => "ExtraContent/models/",
        "extracontent-textures.zip" => "ExtraContent/textures/",
        "extracontent-places.zip" => "ExtraContent/places/",
        _ => "",
    }
}

const APP_SETTINGS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n<Settings>\r\n\t<ContentFolder>content</ContentFolder>\r\n\t<BaseUrl>http://www.roblox.com</BaseUrl>\r\n</Settings>\r\n";

/// Roblox's usual Versions folder (%LOCALAPPDATA%, wherever Windows has it).
fn default_versions_dir() -> Option<PathBuf> {
    Some(dirs::data_local_dir()?.join("Roblox").join("Versions"))
}

/// Two spellings of one folder count as the same.
fn same_path(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().trim_end_matches('\\').to_lowercase();
    norm(a) == norm(b)
}

fn push_unique(list: &mut Vec<PathBuf>, p: PathBuf) {
    if !list.iter().any(|x| same_path(x, &p)) {
        list.push(p);
    }
}

/// Build folders Roblox itself recorded in the registry when it was installed. This is how an
/// install on another drive is found.
fn registered_builds() -> Vec<PathBuf> {
    #[allow(unused_mut)]
    let mut out: Vec<PathBuf> = vec![];
    #[cfg(windows)]
    {
        use winreg::{enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}, RegKey};
        const UNINSTALL: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
        for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            let hive = RegKey::predef(hive);
            for app in ["roblox-player", "roblox-studio"] {
                for soft in ["Software", r"Software\WOW6432Node"] {
                    if let Ok(exe) = hive.open_subkey(format!(r"{soft}\ROBLOX Corporation\Environments\{app}")).and_then(|k| k.get_value::<String, _>("clientExe")) {
                        if let Some(dir) = Path::new(exe.trim_matches('"')).parent() {
                            push_unique(&mut out, dir.to_path_buf());
                        }
                    }
                }
                if let Ok(dir) = hive.open_subkey(format!(r"{UNINSTALL}\{app}")).and_then(|k| k.get_value::<String, _>("InstallLocation")) {
                    let dir = dir.trim_matches('"');
                    if !dir.is_empty() {
                        push_unique(&mut out, PathBuf::from(dir));
                    }
                }
            }
        }
    }
    out
}

/// Every folder that can hold Roblox builds: the usual one, wherever Roblox says it's installed
/// (another drive included), and Program Files for installs made as administrator.
pub fn versions_dirs() -> Vec<PathBuf> {
    versions_dirs_from(default_versions_dir(), registered_builds(), ["ProgramFiles(x86)", "ProgramFiles"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect())
}

fn versions_dirs_from(default: Option<PathBuf>, builds: Vec<PathBuf>, program_files: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = default.into_iter().collect();
    let registered = builds
        .into_iter()
        .filter_map(|b| b.parent().map(Path::to_path_buf))
        .filter(|p| p.file_name().is_some_and(|n| n.eq_ignore_ascii_case("Versions")));
    for p in registered.chain(program_files.into_iter().map(|p| p.join("Roblox").join("Versions"))) {
        if p.is_dir() {
            push_unique(&mut out, p);
        }
    }
    out
}

/// Every installed build folder containing `exe`.
pub fn build_dirs(exe: &str) -> Vec<PathBuf> {
    build_dirs_in(&versions_dirs(), registered_builds(), exe)
}

fn build_dirs_in(roots: &[PathBuf], registered: Vec<PathBuf>, exe: &str) -> Vec<PathBuf> {
    let mut out = vec![];
    for root in roots {
        let Ok(entries) = std::fs::read_dir(root) else { continue };
        for e in entries.flatten() {
            let p = e.path();
            // A half-finished install of Ruby's own isn't a build yet.
            if p.extension().is_some_and(|x| x == "ruby-tmp") || !p.join(exe).is_file() {
                continue;
            }
            push_unique(&mut out, p);
        }
    }
    // A build kept outside any Versions folder.
    for p in registered.into_iter().filter(|p| p.join(exe).is_file()) {
        push_unique(&mut out, p);
    }
    out
}

/// The Versions folder new builds go into: the usual one, unless Roblox only lives elsewhere.
pub fn versions_dir() -> Option<PathBuf> {
    pick_versions_dir(versions_dirs())
}

fn pick_versions_dir(dirs: Vec<PathBuf>) -> Option<PathBuf> {
    let has_player = |d: &PathBuf| !build_dirs_in(std::slice::from_ref(d), vec![], "RobloxPlayerBeta.exe").is_empty();
    // Program Files needs administrator rights, so nothing new is installed there.
    let writable = |d: &PathBuf| !["ProgramFiles(x86)", "ProgramFiles"].iter().filter_map(std::env::var_os).any(|p| d.starts_with(PathBuf::from(p)));
    dirs.iter().find(|d| has_player(d) && writable(d)).or_else(|| dirs.first()).cloned()
}

/// Whether a build sits in Roblox's usual folder.
pub fn in_default_dir(build: &Path) -> bool {
    match (build.parent(), default_versions_dir()) {
        (Some(p), Some(d)) => same_path(p, &d),
        _ => false,
    }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("RubyLauncher")
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .unwrap_or_default()
}

/// The rollout channel the signed-in account is on ("" = the public LIVE channel).
pub static USER_CHANNEL: once_cell::sync::Lazy<parking_lot::Mutex<String>> = once_cell::sync::Lazy::new(|| parking_lot::Mutex::new(String::new()));

pub static CHANNEL_CHECKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Make sure USER_CHANNEL is known before building a launch link.
pub async fn ensure_channel(state: &Arc<AppState>) {
    if !CHANNEL_CHECKED.load(std::sync::atomic::Ordering::SeqCst) {
        let _ = current_version(state, "WindowsPlayer").await;
    }
}

/// The version Roblox ships *to this account* for a binary ("WindowsPlayer" / "WindowsStudio64").
///
/// Roblox rolls builds out per channel. If we start the public "LIVE" build while the account
/// is on a newer rollout, the client decides it is out of date and runs RobloxPlayerInstaller,
/// so ask which channel the signed-in user is on first, like the official bootstrapper does.
pub async fn current_version(state: &Arc<AppState>, binary: &str) -> Option<(String, String)> {
    let parse = |v: &Value| -> Option<(String, String)> {
        let guid = v.get("clientVersionUpload")?.as_str().filter(|g| g.starts_with("version-"))?.to_string();
        let ver = v.get("version").and_then(|x| x.as_str()).unwrap_or("").to_string();
        Some((guid, ver))
    };
    let authed = |url: String| async move {
        crate::roblox::http::fetch_roblox_api(state, &url, None).await.ok().and_then(|r| r.get("data").cloned())
    };
    if let Some(ch) = authed(format!("https://clientsettings.roblox.com/v2/user-channel?binaryType={binary}")).await {
        let name = ch.get("channelName").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let custom = !name.is_empty() && !name.eq_ignore_ascii_case("live") && !name.eq_ignore_ascii_case("production");
        if binary == "WindowsPlayer" {
            *USER_CHANNEL.lock() = if custom { name.clone() } else { String::new() };
            CHANNEL_CHECKED.store(true, std::sync::atomic::Ordering::SeqCst);
        }
        if custom {
            if let Some(v) = authed(format!("https://clientsettings.roblox.com/v2/client-version/{binary}/channel/{name}")).await.as_ref().and_then(parse) {
                tracing::info!("{binary}: channel {name} -> {}", v.0);
                return Some(v);
            }
        }
    }
    if let Some(v) = authed(format!("https://clientsettings.roblox.com/v2/client-version/{binary}")).await.as_ref().and_then(parse) {
        return Some(v);
    }
    let v: Value = client().get(format!("https://clientsettings.roblox.com/v2/client-version/{binary}")).send().await.ok()?.json().await.ok()?;
    parse(&v)
}

fn installed(exe: &str) -> Vec<Value> {
    let mut out = vec![];
    for dir in build_dirs(exe) {
        let modified = std::fs::metadata(&dir)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(json!({ "guid": dir.file_name().unwrap_or_default().to_string_lossy(), "path": dir.join(exe).to_string_lossy(), "modified": modified }));
    }
    out.sort_by_key(|v| std::cmp::Reverse(v.get("modified").and_then(|m| m.as_u64()).unwrap_or(0)));
    out
}

pub fn player_exe_for(guid: &str) -> Option<PathBuf> {
    versions_dirs().into_iter().map(|d| d.join(guid).join("RobloxPlayerBeta.exe")).find(|p| p.is_file())
}

fn emit(app: &AppHandle, stage: &str, done: u64, total: u64, detail: &str) {
    let _ = app.emit("roblox-install-progress", json!({ "stage": stage, "done": done, "total": total, "detail": detail }));
}

fn extract_zip(bytes: &[u8], dest: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
        // Roblox zips use backslashes; never write outside the version folder.
        let rel = f.name().map_err(|e| e.to_string())?.replace('\\', "/");
        if rel.starts_with('/') || rel.contains(':') || rel.split('/').any(|seg| seg == "..") {
            continue;
        }
        let out = dest.join(&rel);
        if f.is_dir() || rel.ends_with('/') {
            let _ = std::fs::create_dir_all(&out);
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut buf = Vec::with_capacity(f.size() as usize);
        f.read_to_end(&mut buf).map_err(|e| e.to_string())?;
        std::fs::write(&out, buf).map_err(|e| e.to_string())?;
    }
    Ok(())
}

static INSTALLING: once_cell::sync::Lazy<tokio::sync::Mutex<()>> = once_cell::sync::Lazy::new(|| tokio::sync::Mutex::new(()));

/// Installs Roblox `guid` (player) into the Versions folder. Downloads into a temp folder and
/// renames at the end, so a half-finished install is never launched.
pub async fn install_player(app: &AppHandle, guid: &str) -> Result<PathBuf, String> {
    let _lock = INSTALLING.lock().await;
    if let Some(p) = player_exe_for(guid) {
        return Ok(p);
    }
    let versions = versions_dir().ok_or("no LocalAppData")?;
    let http = client();
    emit(app, "manifest", 0, 0, guid);
    let manifest = http
        .get(format!("{SETUP}/{guid}-rbxPkgManifest.txt"))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    // Format: "v0", then 4 lines per package: name, md5, packed size, unpacked size.
    let lines: Vec<&str> = manifest.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    let mut packages: Vec<(String, u64)> = vec![];
    let mut i = 1;
    while i < lines.len() {
        let name = lines[i].to_string();
        let size = lines.get(i + 2).and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
        if name.ends_with(".zip") {
            packages.push((name, size));
        }
        i += 4;
    }
    if packages.is_empty() {
        return Err("Roblox's package manifest was empty".into());
    }
    let total: u64 = packages.iter().map(|(_, s)| *s).sum::<u64>().max(1);
    let staging = versions.join(format!("{guid}.ruby-tmp"));
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging).map_err(|e| e.to_string())?;

    let mut done: u64 = 0;
    for (name, size) in &packages {
        emit(app, "download", done, total, name);
        let bytes = http
            .get(format!("{SETUP}/{guid}-{name}"))
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?
            .bytes()
            .await
            .map_err(|e| e.to_string())?;
        let dest = staging.join(package_dir(name));
        let bytes = bytes.to_vec();
        tokio::task::spawn_blocking(move || extract_zip(&bytes, &dest))
            .await
            .map_err(|e| e.to_string())??;
        done += size;
        emit(app, "download", done, total, name);
    }
    std::fs::write(staging.join("AppSettings.xml"), APP_SETTINGS).map_err(|e| e.to_string())?;
    let final_dir = versions.join(guid);
    let _ = std::fs::remove_dir_all(&final_dir);
    std::fs::rename(&staging, &final_dir).map_err(|e| e.to_string())?;
    emit(app, "done", total, total, guid);
    player_exe_for(guid).ok_or_else(|| "install finished but RobloxPlayerBeta.exe is missing".into())
}

fn source_file(state: &AppState) -> PathBuf {
    state.data_dir.join("client-source.json")
}

pub fn client_source(state: &AppState) -> Value {
    std::fs::read_to_string(source_file(state))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({ "source": "roblox" }))
}

/// A Roblox version hash like `version-0123456789abcdef`.
pub fn valid_version(guid: &str) -> bool {
    guid.len() == 24 && guid.starts_with("version-") && guid[8..].chars().all(|c| c.is_ascii_hexdigit())
}

pub fn set_client_source(state: &AppState, source: &str) -> Result<Value, String> {
    // "roblox" (latest), "weblauncher" (its pinned build), or "version:<hash>" (a specific build).
    let ok = source == "roblox" || source == "weblauncher" || source.strip_prefix("version:").map(valid_version).unwrap_or(false);
    if !ok {
        return Err("That isn't a valid Roblox version (it looks like version-0123456789abcdef).".into());
    }
    let v = json!({ "source": source });
    std::fs::write(source_file(state), v.to_string()).map_err(|e| e.to_string())?;
    Ok(v)
}

/// weblauncher (github.com/vnnaworks/weblauncher) keeps its own pinned Roblox build — synced to
/// an executor's supported version — under %APPDATA%\weblauncher\core.
pub fn weblauncher_info() -> Value {
    let Some(base) = dirs::config_dir().map(|d| d.join("weblauncher").join("core")) else {
        return json!({ "found": false });
    };
    let cfg: Option<Value> = std::fs::read_to_string(base.join("configuration.json")).ok().and_then(|s| serde_json::from_str(&s).ok());
    let Some(cfg) = cfg else { return json!({ "found": false }) };
    let c = cfg.get("client").cloned().unwrap_or(json!({}));
    let hash = c.get("bootstrapper_hash").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let custom_dir = c.get("versions_dir").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(PathBuf::from);
    let dir = custom_dir.unwrap_or_else(|| base.join("roblox"));
    let exe = dir.join(&hash).join("RobloxPlayerBeta.exe");
    json!({
        "found": true,
        "appVersion": cfg.pointer("/app/installed_version"),
        "exploitSync": c.get("exploit_sync"),
        "channel": c.get("bootstrapper_channel"),
        "pinnedVersion": hash,
        "playerPath": exe.is_file().then(|| exe.to_string_lossy().to_string()),
        "multiInstance": cfg.pointer("/launch/multi_instance"),
    })
}

pub fn weblauncher_player() -> Option<PathBuf> {
    weblauncher_info().get("playerPath").and_then(|v| v.as_str()).map(PathBuf::from).filter(|p| p.is_file())
}

/// Everything the Roblox tab shows.
pub async fn client_info(state: &Arc<AppState>) -> Value {
    let (player, studio) = tokio::join!(current_version(state, "WindowsPlayer"), current_version(state, "WindowsStudio64"));
    let players = installed("RobloxPlayerBeta.exe");
    let studios = installed("RobloxStudioBeta.exe");
    let has = |list: &Vec<Value>, guid: &Option<(String, String)>| {
        guid.as_ref().map(|(g, _)| list.iter().any(|v| v.get("guid").and_then(|x| x.as_str()) == Some(g.as_str()))).unwrap_or(false)
    };
    json!({
        "player": {
            "current": player.as_ref().map(|(g, v)| json!({ "guid": g, "version": v })),
            "upToDate": has(&players, &player),
            "installed": players,
        },
        "studio": {
            "current": studio.as_ref().map(|(g, v)| json!({ "guid": g, "version": v })),
            "upToDate": has(&studios, &studio),
            "installed": studios,
        },
        "weblauncher": weblauncher_info(),
        "source": client_source(state).get("source").cloned().unwrap_or(json!("roblox")),
        "versionsDir": versions_dir().map(|p| p.to_string_lossy().to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build(root: &Path, name: &str) -> PathBuf {
        let d = root.join(name);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("RobloxPlayerBeta.exe"), b"x").unwrap();
        d
    }

    /// Roblox on another drive, under Japanese folder names, with nothing in the usual place.
    #[test]
    fn finds_roblox_outside_the_usual_folder() {
        let tmp = std::env::temp_dir().join(format!("ruby-テスト-{}", uuid::Uuid::new_v4()));
        let usual = tmp.join("ユーザー").join("Roblox").join("Versions");
        let other = tmp.join("別のドライブ").join("Roblox").join("Versions");
        let b = build(&other, "version-0123456789abcdef");
        build(&other, "version-0123456789abcdee.ruby-tmp");

        let roots = versions_dirs_from(Some(usual.clone()), vec![b.clone(), b.clone()], vec![]);
        assert_eq!(roots, vec![usual.clone(), other.clone()]);
        assert_eq!(build_dirs_in(&roots, vec![b.clone()], "RobloxPlayerBeta.exe"), vec![b.clone()]);
        assert_eq!(pick_versions_dir(roots.clone()), Some(other));
        // Once the usual folder has a build, it's preferred again.
        build(&usual, "version-0123456789abcdef");
        assert_eq!(pick_versions_dir(roots.clone()), Some(usual));
        assert_eq!(build_dirs_in(&roots, vec![b], "RobloxPlayerBeta.exe").len(), 2);
        let _ = std::fs::remove_dir_all(tmp);
    }

    #[test]
    fn finds_a_build_outside_any_versions_folder() {
        let tmp = std::env::temp_dir().join(format!("ruby-test-{}", uuid::Uuid::new_v4()));
        let b = build(&tmp, "ロブロックス");
        let roots = versions_dirs_from(None, vec![b.clone()], vec![]);
        assert!(roots.is_empty());
        assert_eq!(build_dirs_in(&roots, vec![b.clone()], "RobloxPlayerBeta.exe"), vec![b]);
        let _ = std::fs::remove_dir_all(tmp);
    }
}
