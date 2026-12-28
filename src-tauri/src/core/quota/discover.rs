use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
#[cfg(windows)]
use std::time::Duration;

use tokio::process::Command;
#[cfg(windows)]
use tokio::sync::OnceCell;

use crate::core::ledger::resolve_home_dir;
use crate::core::quota::cache::resolve_quota_cache_path_with;

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
const APPX_LOOKUP_TIMEOUT_MS: u64 = 5_000;

#[cfg(windows)]
static CACHED_CODEX_APPX_BIN: OnceCell<Option<PathBuf>> = OnceCell::const_new();

/// Runtime environment snapshot for quota discovery and subprocess execution.
#[derive(Debug, Clone)]
pub struct QuotaEnv {
    pub home: PathBuf,
    pub platform: String,
    pub arch: String,
    pub vars: BTreeMap<String, String>,
    pub inherit_process_env: bool,
}

impl QuotaEnv {
    pub fn from_process() -> Self {
        Self {
            home: resolve_home_dir(),
            platform: current_node_platform().to_string(),
            arch: current_node_arch().to_string(),
            vars: std::env::vars().collect(),
            inherit_process_env: true,
        }
    }

    pub fn for_test(home: PathBuf, vars: BTreeMap<String, String>) -> Self {
        Self {
            home,
            platform: current_node_platform().to_string(),
            arch: current_node_arch().to_string(),
            vars,
            inherit_process_env: false,
        }
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        if let Some(val) = self.vars.get(key) {
            return Some(val.as_str());
        }
        if is_win_platform(&self.platform) {
            return self
                .vars
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(key))
                .map(|(_, v)| v.as_str());
        }
        None
    }

    pub fn get_non_empty(&self, key: &str) -> Option<&str> {
        self.get(key).filter(|v| !v.is_empty())
    }

    pub fn resolve_cache_path(&self) -> PathBuf {
        resolve_quota_cache_path_with(
            |k| self.get(k).map(ToString::to_string),
            &self.platform,
            &self.home,
        )
    }
}

pub fn current_node_platform() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    }
}

pub fn current_node_arch() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "x86" => "ia32",
        other => other,
    }
}

pub fn is_win_platform(platform: &str) -> bool {
    platform == "win32" || platform == "windows"
}

#[cfg(windows)]
fn quote_cmd_arg(raw: &str) -> String {
    let escaped = raw.replace('"', "\"\"");
    if escaped.is_empty()
        || escaped.chars().any(|c| {
            c.is_whitespace() || matches!(c, '&' | '|' | '<' | '>' | '^' | '(' | ')' | '%' | '!')
        })
    {
        format!("\"{escaped}\"")
    } else {
        escaped
    }
}

/// Build a `tokio::process::Command` with Windows `CREATE_NO_WINDOW`, safe `.cmd`/`.bat` wrapping
/// (`cmd.exe /D /S /C`), and `kill_on_drop`.
pub fn build_cli_command(bin: &Path, args: &[&str], env: &QuotaEnv) -> Command {
    #[cfg(windows)]
    let mut cmd = {
        let is_batch = bin
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));

        if is_batch {
            let mut c = Command::new("cmd.exe");
            let mut line = format!("\"{}\"", bin.to_string_lossy().replace('"', "\"\""));
            for arg in args {
                line.push(' ');
                line.push_str(&quote_cmd_arg(arg));
            }
            // `/S` strips only the outer quote pair so inner quotes around paths with spaces stay intact.
            c.args(["/D", "/S", "/C"]).raw_arg(format!("\"{line}\""));
            c
        } else {
            let mut c = Command::new(bin);
            c.args(args);
            c
        }
    };

    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new(bin);
        c.args(args);
        c
    };

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    if !env.inherit_process_env {
        cmd.env_clear();
        cmd.envs(&env.vars);
    }

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd
}

/// Terminate a spawned CLI process and, on Windows, its entire descendant process tree
/// (critical for `.cmd` wrappers that spawn `node.exe` / native grandchildren holding stdio pipes).
pub async fn terminate_process_tree(
    child: &mut tokio::process::Child,
) -> Option<std::process::ExitStatus> {
    #[cfg(windows)]
    {
        if let Some(pid) = child.id() {
            let mut tk = Command::new("taskkill.exe");
            tk.args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .creation_flags(CREATE_NO_WINDOW);
            if let Ok(mut tk_child) = tk.spawn() {
                let _ = tokio::time::timeout(Duration::from_secs(3), tk_child.wait()).await;
            }
        }
    }
    let _ = child.kill().await;
    child.wait().await.ok()
}

pub fn find_executable_in_path(names: &[&str], env: &QuotaEnv) -> Option<PathBuf> {
    let path_env = env.get("PATH").or_else(|| env.get("Path")).unwrap_or("");
    let delimiter = if is_win_platform(&env.platform) {
        ';'
    } else {
        ':'
    };

    for dir in path_env.split(delimiter).filter(|s| !s.is_empty()) {
        for name in names {
            let candidate = Path::new(dir).join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

async fn resolve_codex_appx_binary(env: &QuotaEnv) -> Option<PathBuf> {
    if !is_win_platform(&env.platform) || !env.inherit_process_env {
        return None;
    }

    #[cfg(not(windows))]
    {
        None
    }

    #[cfg(windows)]
    {
        CACHED_CODEX_APPX_BIN
            .get_or_init(|| async {
                let mut cmd = Command::new("powershell.exe");
                cmd.args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "(Get-AppxPackage OpenAI.Codex -ErrorAction SilentlyContinue | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation",
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .creation_flags(CREATE_NO_WINDOW);

                let Ok(child) = cmd.spawn() else {
                    return None;
                };
                let Ok(Ok(output)) = tokio::time::timeout(
                    Duration::from_millis(APPX_LOOKUP_TIMEOUT_MS),
                    child.wait_with_output(),
                )
                .await
                else {
                    return None;
                };
                if !output.status.success() {
                    return None;
                }
                let install_dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if install_dir.is_empty() {
                    return None;
                }
                let candidate = PathBuf::from(install_dir)
                    .join("app")
                    .join("resources")
                    .join("codex.exe");
                candidate.is_file().then_some(candidate)
            })
            .await
            .clone()
    }
}

/// Natural numeric-aware case-insensitive descending comparator, matching JS
/// `right.localeCompare(left, undefined, { numeric: true, sensitivity: "base" })`.
pub fn compare_version_desc(left: &str, right: &str) -> Ordering {
    compare_natural_asc(right, left)
}

fn compare_natural_asc(a: &str, b: &str) -> Ordering {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let mut i = 0usize;
    let mut j = 0usize;

    while i < ab.len() && j < bb.len() {
        let a_digit = ab[i].is_ascii_digit();
        let b_digit = bb[j].is_ascii_digit();

        if a_digit && b_digit {
            let a_start = i;
            while i < ab.len() && ab[i].is_ascii_digit() {
                i += 1;
            }
            let b_start = j;
            while j < bb.len() && bb[j].is_ascii_digit() {
                j += 1;
            }
            let a_num = &ab[a_start..i];
            let b_num = &bb[b_start..j];
            let a_trimmed = trim_leading_zeros(a_num);
            let b_trimmed = trim_leading_zeros(b_num);
            match a_trimmed.len().cmp(&b_trimmed.len()) {
                Ordering::Equal => match a_trimmed.cmp(b_trimmed) {
                    Ordering::Equal => {}
                    ord => return ord,
                },
                ord => return ord,
            }
        } else {
            let ac = ab[i].to_ascii_lowercase();
            let bc = bb[j].to_ascii_lowercase();
            match ac.cmp(&bc) {
                Ordering::Equal => {
                    i += 1;
                    j += 1;
                }
                ord => return ord,
            }
        }
    }

    ab.len().cmp(&bb.len())
}

fn trim_leading_zeros(bytes: &[u8]) -> &[u8] {
    let first_non_zero = bytes.iter().position(|b| *b != b'0');
    match first_non_zero {
        Some(idx) => &bytes[idx..],
        None => b"0",
    }
}

pub fn find_codex_in_ide_extensions(home: &Path, platform: &str, arch: &str) -> Option<PathBuf> {
    let ext_roots = [
        home.join(".vscode").join("extensions"),
        home.join(".vscode-insiders").join("extensions"),
        home.join(".cursor").join("extensions"),
        home.join(".windsurf").join("extensions"),
    ];

    let rel_candidates: Vec<PathBuf> = if is_win_platform(platform) {
        if arch == "arm64" {
            vec![
                PathBuf::from("bin").join("windows-arm64").join("codex.exe"),
                PathBuf::from("bin").join("win32-arm64").join("codex.exe"),
                PathBuf::from("bin")
                    .join("windows-x86_64")
                    .join("codex.exe"),
                PathBuf::from("bin").join("win32-x64").join("codex.exe"),
                PathBuf::from("bin").join("codex.exe"),
            ]
        } else {
            vec![
                PathBuf::from("bin")
                    .join("windows-x86_64")
                    .join("codex.exe"),
                PathBuf::from("bin").join("win32-x64").join("codex.exe"),
                PathBuf::from("bin").join("windows-arm64").join("codex.exe"),
                PathBuf::from("bin").join("win32-arm64").join("codex.exe"),
                PathBuf::from("bin").join("codex.exe"),
            ]
        }
    } else {
        vec![
            PathBuf::from("bin")
                .join(format!("{platform}-{arch}"))
                .join("codex"),
            PathBuf::from("bin").join("codex"),
        ]
    };

    let mut extension_dirs: Vec<(String, PathBuf)> = Vec::new();
    for root in &ext_roots {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry_res in entries {
            let Ok(entry) = entry_res else {
                continue;
            };
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.to_ascii_lowercase().starts_with("openai.chatgpt-") {
                continue;
            }
            extension_dirs.push((name, entry.path()));
        }
    }

    extension_dirs.sort_by(|a, b| compare_version_desc(&a.0, &b.0));

    for (_, ext_path) in extension_dirs {
        for rel in &rel_candidates {
            let candidate = ext_path.join(rel);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

pub async fn find_codex_binary(env: &QuotaEnv) -> Option<PathBuf> {
    if let Some(explicit) = env.get_non_empty("CODEX_BIN") {
        let path = PathBuf::from(explicit);
        if path.exists() {
            return Some(path);
        }
    }

    let is_win = is_win_platform(&env.platform);
    let path_names: &[&str] = if is_win {
        &["codex.exe", "codex.cmd"]
    } else {
        &["codex"]
    };
    if let Some(on_path) = find_executable_in_path(path_names, env) {
        return Some(on_path);
    }

    let common: Vec<PathBuf> = if is_win {
        let mut list = Vec::new();
        if let Some(appdata) = env.get_non_empty("APPDATA") {
            list.push(Path::new(appdata).join("npm").join("codex.cmd"));
            list.push(Path::new(appdata).join("npm").join("codex.exe"));
        }
        if let Some(local) = env.get_non_empty("LOCALAPPDATA") {
            list.push(
                Path::new(local)
                    .join("Programs")
                    .join("codex")
                    .join("codex.exe"),
            );
        }
        list.push(env.home.join(".cargo").join("bin").join("codex.exe"));
        list.push(env.home.join(".local").join("bin").join("codex.exe"));
        list
    } else {
        vec![
            env.home.join(".cargo").join("bin").join("codex"),
            env.home.join(".local").join("bin").join("codex"),
            PathBuf::from("/usr/local/bin/codex"),
        ]
    };

    for candidate in common {
        if candidate.exists() {
            return Some(candidate);
        }
    }

    if let Some(appx_bin) = resolve_codex_appx_binary(env).await {
        return Some(appx_bin);
    }

    find_codex_in_ide_extensions(&env.home, &env.platform, &env.arch)
}

pub fn find_agy_binary(env: &QuotaEnv) -> Option<PathBuf> {
    if let Some(explicit) = env.get_non_empty("AGY_BIN") {
        let path = PathBuf::from(explicit);
        if path.exists() {
            return Some(path);
        }
    }

    let is_win = is_win_platform(&env.platform);
    let path_names: &[&str] = if is_win {
        &["agy.exe", "agy.cmd"]
    } else {
        &["agy"]
    };
    if let Some(on_path) = find_executable_in_path(path_names, env) {
        return Some(on_path);
    }

    let common: Vec<PathBuf> = if is_win {
        let mut list = Vec::new();
        if let Some(local) = env.get_non_empty("LOCALAPPDATA") {
            list.push(Path::new(local).join("agy").join("bin").join("agy.exe"));
        }
        list.push(env.home.join(".gemini").join("bin").join("agy.exe"));
        list.push(
            env.home
                .join(".gemini")
                .join("antigravity")
                .join("bin")
                .join("agy.exe"),
        );
        list.push(
            env.home
                .join(".gemini")
                .join("antigravity-cli")
                .join("bin")
                .join("agy.exe"),
        );
        list
    } else {
        vec![
            env.home.join(".local").join("bin").join("agy"),
            env.home.join(".gemini").join("bin").join("agy"),
            PathBuf::from("/usr/local/bin/agy"),
        ]
    };

    common.into_iter().find(|candidate| candidate.exists())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn find_codex_in_ide_extensions_picks_highest_versioned_binary() {
        let dir = tempfile::tempdir().expect("tempdir");
        let old_bin = dir
            .path()
            .join(".vscode")
            .join("extensions")
            .join("openai.chatgpt-0.4.2-win32-x64")
            .join("bin")
            .join("windows-x86_64")
            .join("codex.exe");
        let mid_bin = dir
            .path()
            .join(".vscode")
            .join("extensions")
            .join("openai.chatgpt-0.5.9-win32-x64")
            .join("bin")
            .join("windows-x86_64")
            .join("codex.exe");
        let new_bin = dir
            .path()
            .join(".cursor")
            .join("extensions")
            .join("openai.chatgpt-0.5.10-win32-x64")
            .join("bin")
            .join("windows-x86_64")
            .join("codex.exe");

        for p in [&old_bin, &mid_bin, &new_bin] {
            fs::create_dir_all(p.parent().expect("parent")).expect("mkdir");
            fs::write(p, b"").expect("write");
        }

        let found = find_codex_in_ide_extensions(dir.path(), "win32", "x64");
        assert_eq!(found, Some(new_bin));
    }
}
