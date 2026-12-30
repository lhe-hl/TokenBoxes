use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

use serde_json::Value;
use tokenboxes_lib::core::quota::cache::DEFAULT_QUOTA_CACHE_TTL_MS;
use tokenboxes_lib::core::quota::discover::QuotaEnv;
use tokenboxes_lib::core::quota::types::QuotaQueryOptions;
use tokenboxes_lib::core::quota::{fetch_quota_with, QuotaCoordinator, QuotaFetchConfig};

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("repo root")
        .to_path_buf()
}

/// Create a cross-platform executable mock CLI wrapper backed by a Node.js script.
/// On Unix, writes a `#!/usr/bin/env node` script with mode 0755.
/// On Windows, writes `<name>.mjs` plus a `<name>.cmd` wrapper invoking `node`.
fn write_mock_cli(dir: &Path, name: &str, js_body: &str) -> PathBuf {
    #[cfg(windows)]
    {
        let script = dir.join(format!("{name}.mjs"));
        let wrapper = dir.join(format!("{name}.cmd"));
        fs::write(&script, js_body).expect("write mock mjs");
        let cmd_content = format!("@echo off\r\nnode \"%~dp0{name}.mjs\" %*\r\n");
        fs::write(&wrapper, cmd_content).expect("write mock cmd");
        wrapper
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        let script = dir.join(name);
        let content = format!("#!/usr/bin/env node\n{js_body}");
        fs::write(&script, content).expect("write mock script");
        let mut perms = fs::metadata(&script).expect("meta").permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&script, perms).expect("chmod");
        script
    }
}

const MOCK_CODEX_LIVE_JS: &str = r#"
import readline from "node:readline";
const mode = process.env.MOCK_CODEX_MODE || "live";
if (mode === "hang") {
  setTimeout(() => {}, 60000);
} else if (mode === "crash") {
  process.stderr.write("fatal mock crash\n");
  process.exit(2);
} else {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    const msg = JSON.parse(line);
    if (msg.id === 1) {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }) + "\n");
    } else if (msg.id === 2) {
      if (mode === "apikey") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { rateLimits: null } }) + "\n");
      } else if (mode === "signedout") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 2, error: { message: "unauthorized" } }) + "\n");
      } else {
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: {
            rateLimits: {
              limitId: "codex",
              limitName: null,
              primary: { usedPercent: 18.4, windowDurationMins: 300, resetsAt: 1798204088 },
              secondary: { usedPercent: 62, windowDurationMins: 10080, resetsAt: 1798347716 },
              credits: { hasCredits: false, unlimited: false, balance: "0" },
              planType: "plus"
            },
            rateLimitResetCredits: { availableCount: 3 }
          }
        }) + "\n");
      }
    } else if (msg.id === 3) {
      if (mode === "apikey") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 3, result: { account: { type: "api_key" } } }) + "\n");
      } else if (mode === "signedout") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 3, result: { account: null } }) + "\n");
      } else {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 3, result: { account: { type: "chatgpt" } } }) + "\n");
      }
    }
  });
}
"#;

const MOCK_AGY_LIVE_JS: &str = r#"
const mode = process.env.MOCK_AGY_MODE || "live";
if (mode === "hang") {
  setTimeout(() => {}, 60000);
} else if (mode === "auth_err") {
  process.stdout.write(JSON.stringify({ status: "ERROR", error: "Unauthenticated: please login" }) + "\n");
  process.exit(1);
} else {
  process.stdout.write("[info] warming up agy...\n");
  process.stdout.write(JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            description: "Models within this group: Gemini Neon, Gemini Carbon",
            buckets: [
              { id: "gem-w", window: "weekly", remaining_fraction: 0.73697, reset_time: "2026-12-28T01:41:00Z" },
              { id: "gem-5h", window: "5h", remaining_fraction: 0.74324, reset_time: "2026-12-26T14:54:14Z" }
            ]
          },
          {
            name: "Claude and GPT models",
            description: "Models within this group: Claude Opus 5.6",
            buckets: [
              { id: "3p-5h", window: "5h", remaining_fraction: 1 }
            ]
          }
        ]
      }
    }
  }) + "\n");
}
"#;

fn resolve_node_bin() -> PathBuf {
    let exe_name = if cfg!(windows) { "node.exe" } else { "node" };
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(exe_name);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    PathBuf::from("node")
}

fn run_node_quota(
    home: &Path,
    data_dir: &Path,
    codex_bin: Option<&Path>,
    agy_bin: Option<&Path>,
    extra_env: &[(&str, &str)],
    args: &[&str],
) -> Value {
    let script = repo_root().join("scripts").join("scan-quota.mjs");
    let mut cmd = Command::new(resolve_node_bin());
    cmd.arg(&script)
        .args(args)
        .env("HOME", home)
        .env("USERPROFILE", home)
        .env("TOKENBOXES_DATA_DIR", data_dir)
        .env_remove("CODEX_BIN")
        .env_remove("AGY_BIN")
        .env_remove("CODEX_HOME");
    if let Some(p) = codex_bin {
        cmd.env("CODEX_BIN", p);
    }
    if let Some(p) = agy_bin {
        cmd.env("AGY_BIN", p);
    }
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    let output = cmd.output().expect("run node scripts/scan-quota.mjs");
    assert!(
        output.status.success(),
        "node scan-quota.mjs failed: stderr={}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).expect("parse node quota json")
}

/// Canonicalize wall-clock timestamps (`fetchedAt`, `updatedAt`) and whole-number floats (`80.0` -> `80`)
/// so Node and Rust live outputs can be compared field-for-field.
fn normalize_quota_json(mut value: Value) -> Value {
    fn visit(val: &mut Value) {
        match val {
            Value::Object(map) => {
                for (k, v) in map.iter_mut() {
                    if k == "fetchedAt" || k == "updatedAt" {
                        if v.is_string() {
                            *v = Value::String("<TIMESTAMP>".to_string());
                        }
                    } else {
                        visit(v);
                    }
                }
            }
            Value::Array(arr) => {
                for item in arr.iter_mut() {
                    visit(item);
                }
            }
            Value::Number(n) => {
                if let Some(f) = n.as_f64() {
                    if f.fract() == 0.0 && f >= 0.0 && f <= (u64::MAX as f64) {
                        *val = Value::from(f as u64);
                    }
                }
            }
            _ => {}
        }
    }
    visit(&mut value);
    value
}

fn build_rust_config(
    home: &Path,
    data_dir: &Path,
    codex_bin: Option<&Path>,
    agy_bin: Option<&Path>,
    extra_env: &[(&str, &str)],
) -> QuotaFetchConfig {
    let mut vars: BTreeMap<String, String> = std::env::vars().collect();
    vars.insert("HOME".to_string(), home.to_string_lossy().into_owned());
    vars.insert(
        "USERPROFILE".to_string(),
        home.to_string_lossy().into_owned(),
    );
    vars.insert(
        "TOKENBOXES_DATA_DIR".to_string(),
        data_dir.to_string_lossy().into_owned(),
    );
    vars.remove("CODEX_BIN");
    vars.remove("AGY_BIN");
    vars.remove("CODEX_HOME");
    if let Some(p) = codex_bin {
        vars.insert("CODEX_BIN".to_string(), p.to_string_lossy().into_owned());
    }
    if let Some(p) = agy_bin {
        vars.insert("AGY_BIN".to_string(), p.to_string_lossy().into_owned());
    }
    for (k, v) in extra_env {
        vars.insert((*k).to_string(), (*v).to_string());
    }

    QuotaFetchConfig {
        env: QuotaEnv::for_test(home.to_path_buf(), vars),
        cache_path: data_dir.join("quota-cache.json"),
        ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
        now_ms: None,
        codex_timeout_ms: 12_000,
        agy_timeout_ms: 28_000,
        locale: tokenboxes_lib::core::i18n::Locale::Zh,
    }
}

#[tokio::test]
async fn rust_and_node_quota_live_and_cache_interop_match_exactly() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let home = tmp.path().join("home");
    let bin_dir = tmp.path().join("bin");
    let node_data = tmp.path().join("data-node");
    let rust_data = tmp.path().join("data-rust");
    fs::create_dir_all(&home).expect("home");
    fs::create_dir_all(&bin_dir).expect("bin");

    let codex_bin = write_mock_cli(&bin_dir, "mock-codex", MOCK_CODEX_LIVE_JS);
    let agy_bin = write_mock_cli(&bin_dir, "mock-agy", MOCK_AGY_LIVE_JS);

    let node_live = normalize_quota_json(run_node_quota(
        &home,
        &node_data,
        Some(&codex_bin),
        Some(&agy_bin),
        &[],
        &["--source=all", "--force"],
    ));

    let rust_cfg = build_rust_config(&home, &rust_data, Some(&codex_bin), Some(&agy_bin), &[]);
    let rust_live_val = serde_json::to_value(
        fetch_quota_with(
            QuotaQueryOptions {
                source: Some("all".to_string()),
                force: true,
                cache_only: false,
                lang: None,
                locale: None,
            },
            &rust_cfg,
        )
        .await,
    )
    .expect("serialize");
    let rust_live = normalize_quota_json(rust_live_val);

    assert_eq!(rust_live, node_live);

    // Cross-language cache interop: Rust reads Node's quota-cache.json with cacheOnly=true
    let rust_reads_node_cache = normalize_quota_json(
        serde_json::to_value(
            fetch_quota_with(
                QuotaQueryOptions {
                    source: Some("all".to_string()),
                    force: false,
                    cache_only: true,
                    lang: None,
                    locale: None,
                },
                &build_rust_config(&home, &node_data, None, None, &[]),
            )
            .await,
        )
        .expect("serialize"),
    );

    // Node reads Rust's quota-cache.json with --cache-only
    let node_reads_rust_cache = normalize_quota_json(run_node_quota(
        &home,
        &rust_data,
        None,
        None,
        &[],
        &["--source=all", "--cache-only"],
    ));

    assert_eq!(rust_reads_node_cache, node_reads_rust_cache);
    assert_eq!(rust_reads_node_cache["sources"]["codex"]["cached"], true);
    assert_eq!(
        rust_reads_node_cache["sources"]["antigravity"]["cached"],
        true
    );
}

#[tokio::test]
async fn rust_and_node_quota_api_key_signed_out_and_auth_error_match() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let home = tmp.path().join("home");
    let bin_dir = tmp.path().join("bin");
    fs::create_dir_all(&home).expect("home");
    fs::create_dir_all(&bin_dir).expect("bin");

    let codex_bin = write_mock_cli(&bin_dir, "mock-codex", MOCK_CODEX_LIVE_JS);
    let agy_bin = write_mock_cli(&bin_dir, "mock-agy", MOCK_AGY_LIVE_JS);

    for (mode, source, env_key) in [
        ("apikey", "codex", "MOCK_CODEX_MODE"),
        ("signedout", "codex", "MOCK_CODEX_MODE"),
        ("auth_err", "antigravity", "MOCK_AGY_MODE"),
    ] {
        let node_data = tmp.path().join(format!("node-{mode}"));
        let rust_data = tmp.path().join(format!("rust-{mode}"));
        let extra = [(env_key, mode)];

        let node_val = normalize_quota_json(run_node_quota(
            &home,
            &node_data,
            Some(&codex_bin),
            Some(&agy_bin),
            &extra,
            &[&format!("--source={source}"), "--force"],
        ));
        let rust_cfg =
            build_rust_config(&home, &rust_data, Some(&codex_bin), Some(&agy_bin), &extra);
        let rust_val = normalize_quota_json(
            serde_json::to_value(
                fetch_quota_with(
                    QuotaQueryOptions {
                        source: Some(source.to_string()),
                        force: true,
                        cache_only: false,
                        lang: None,
                        locale: None,
                    },
                    &rust_cfg,
                )
                .await,
            )
            .expect("serialize"),
        );
        assert_eq!(rust_val, node_val, "parity mismatch for mode {mode}");
    }
}

#[tokio::test]
async fn hanging_cli_subprocesses_are_killed_promptly_on_timeout_and_deduped() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let home = tmp.path().join("home");
    let bin_dir = tmp.path().join("bin");
    let data_dir = tmp.path().join("data");
    fs::create_dir_all(&home).expect("home");
    fs::create_dir_all(&bin_dir).expect("bin");

    let codex_bin = write_mock_cli(&bin_dir, "mock-codex", MOCK_CODEX_LIVE_JS);
    let agy_bin = write_mock_cli(&bin_dir, "mock-agy", MOCK_AGY_LIVE_JS);

    let mut cfg = build_rust_config(
        &home,
        &data_dir,
        Some(&codex_bin),
        Some(&agy_bin),
        &[("MOCK_CODEX_MODE", "hang"), ("MOCK_AGY_MODE", "hang")],
    );
    cfg.codex_timeout_ms = 400;
    cfg.agy_timeout_ms = 400;

    let coordinator = QuotaCoordinator::new();
    let opts = QuotaQueryOptions {
        source: Some("all".to_string()),
        force: true,
        cache_only: false,
        lang: None,
        locale: None,
    };

    let started = Instant::now();
    let (res1, res2) = tokio::join!(
        coordinator.fetch(&opts, &cfg),
        coordinator.fetch(&opts, &cfg)
    );
    let elapsed = started.elapsed();

    assert_eq!(res1, res2, "in-flight dedup must share identical result");
    assert!(
        elapsed.as_secs() < 5,
        "hanging CLI must be killed quickly, took {:?}",
        elapsed
    );

    let json_val = serde_json::to_value(res1).expect("json");
    assert!(json_val["sources"]["antigravity"]["errorMessage"]
        .as_str()
        .unwrap_or("")
        .contains("超时"));
}

#[tokio::test]
async fn rust_and_node_quota_english_live_cache_and_errors_match_exactly() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let home = tmp.path().join("home");
    let bin_dir = tmp.path().join("bin");
    let node_zh_data = tmp.path().join("node-zh");
    let node_en_data = tmp.path().join("node-en");
    let rust_en_data = tmp.path().join("rust-en");
    fs::create_dir_all(&home).expect("home");
    fs::create_dir_all(&bin_dir).expect("bin");

    let codex_bin = write_mock_cli(&bin_dir, "mock-codex", MOCK_CODEX_LIVE_JS);
    let agy_bin = write_mock_cli(&bin_dir, "mock-agy", MOCK_AGY_LIVE_JS);

    // 1. Live English output parity (all sources)
    let node_live_en = normalize_quota_json(run_node_quota(
        &home,
        &node_en_data,
        Some(&codex_bin),
        Some(&agy_bin),
        &[],
        &["--source=all", "--force", "--lang=en"],
    ));
    let rust_cfg_en =
        build_rust_config(&home, &rust_en_data, Some(&codex_bin), Some(&agy_bin), &[]);
    let rust_live_en = normalize_quota_json(
        serde_json::to_value(
            fetch_quota_with(
                QuotaQueryOptions {
                    source: Some("all".to_string()),
                    force: true,
                    cache_only: false,
                    lang: Some("en".to_string()),
                    locale: None,
                },
                &rust_cfg_en,
            )
            .await,
        )
        .expect("serialize"),
    );
    assert_eq!(rust_live_en, node_live_en);

    // 2. Cross-language cache interop: Node writes zh-CN -> read both in en
    let _ = run_node_quota(
        &home,
        &node_zh_data,
        Some(&codex_bin),
        Some(&agy_bin),
        &[],
        &["--source=all", "--force"],
    );
    let node_reads_zh_as_en = normalize_quota_json(run_node_quota(
        &home,
        &node_zh_data,
        None,
        None,
        &[],
        &["--source=all", "--cache-only", "--lang=en"],
    ));
    let rust_reads_zh_as_en = normalize_quota_json(
        serde_json::to_value(
            fetch_quota_with(
                QuotaQueryOptions {
                    source: Some("all".to_string()),
                    force: false,
                    cache_only: true,
                    lang: Some("en".to_string()),
                    locale: None,
                },
                &build_rust_config(&home, &node_zh_data, None, None, &[]),
            )
            .await,
        )
        .expect("serialize"),
    );
    assert_eq!(rust_reads_zh_as_en, node_reads_zh_as_en);

    // 3. Cross-language cache interop: Rust writes en -> read both in zh-CN
    let node_reads_en_as_zh = normalize_quota_json(run_node_quota(
        &home,
        &rust_en_data,
        None,
        None,
        &[],
        &["--source=all", "--cache-only", "--lang=zh-CN"],
    ));
    let rust_reads_en_as_zh = normalize_quota_json(
        serde_json::to_value(
            fetch_quota_with(
                QuotaQueryOptions {
                    source: Some("all".to_string()),
                    force: false,
                    cache_only: true,
                    lang: Some("zh-CN".to_string()),
                    locale: None,
                },
                &build_rust_config(&home, &rust_en_data, None, None, &[]),
            )
            .await,
        )
        .expect("serialize"),
    );
    assert_eq!(rust_reads_en_as_zh, node_reads_en_as_zh);

    // 4. Error / auth states in English
    for (mode, source, env_key) in [
        ("apikey", "codex", "MOCK_CODEX_MODE"),
        ("signedout", "codex", "MOCK_CODEX_MODE"),
        ("auth_err", "antigravity", "MOCK_AGY_MODE"),
    ] {
        let node_data = tmp.path().join(format!("node-en-{mode}"));
        let rust_data = tmp.path().join(format!("rust-en-{mode}"));
        let extra = [(env_key, mode)];

        let node_val = normalize_quota_json(run_node_quota(
            &home,
            &node_data,
            Some(&codex_bin),
            Some(&agy_bin),
            &extra,
            &[&format!("--source={source}"), "--force", "--lang=en"],
        ));
        let rust_cfg =
            build_rust_config(&home, &rust_data, Some(&codex_bin), Some(&agy_bin), &extra);
        let rust_val = normalize_quota_json(
            serde_json::to_value(
                fetch_quota_with(
                    QuotaQueryOptions {
                        source: Some(source.to_string()),
                        force: true,
                        cache_only: false,
                        lang: Some("en".to_string()),
                        locale: None,
                    },
                    &rust_cfg,
                )
                .await,
            )
            .expect("serialize"),
        );
        assert_eq!(
            rust_val, node_val,
            "english parity mismatch for mode {mode}"
        );
    }

    // 5. Missing binaries + Codex local session snapshot fallback in English
    let snap_home = tmp.path().join("snap-home");
    let archived_dir = snap_home.join(".codex").join("archived_sessions");
    fs::create_dir_all(&archived_dir).expect("archived dir");
    fs::write(
        archived_dir.join("session.jsonl"),
        format!(
            "{}\n",
            serde_json::json!({
                "type": "event_msg",
                "timestamp": "2026-12-25T07:00:00.000Z",
                "payload": {
                    "type": "token_count",
                    "rate_limits": {
                        "limit_id": "codex",
                        "primary": { "used_percent": 30, "window_minutes": 300, "resets_at": 1798200000 },
                        "secondary": { "used_percent": 45, "window_minutes": 10080, "resets_at": 1798347716 },
                        "plan_type": "plus"
                    }
                }
            })
        ),
    )
    .expect("write snapshot");

    let snap_node_data = tmp.path().join("snap-node-en");
    let snap_rust_data = tmp.path().join("snap-rust-en");
    let empty_path_env = [("PATH", "")];
    let node_snap_en = normalize_quota_json(run_node_quota(
        &snap_home,
        &snap_node_data,
        None,
        None,
        &empty_path_env,
        &["--source=all", "--force", "--lang=en"],
    ));
    let rust_snap_cfg = build_rust_config(&snap_home, &snap_rust_data, None, None, &empty_path_env);
    let rust_snap_en = normalize_quota_json(
        serde_json::to_value(
            fetch_quota_with(
                QuotaQueryOptions {
                    source: Some("all".to_string()),
                    force: true,
                    cache_only: false,
                    lang: Some("en".to_string()),
                    locale: None,
                },
                &rust_snap_cfg,
            )
            .await,
        )
        .expect("serialize"),
    );
    assert_eq!(rust_snap_en, node_snap_en);
    assert!(rust_snap_en["sources"]["codex"]["errorMessage"]
        .as_str()
        .unwrap_or("")
        .contains("(fell back to local session snapshot)"));
}
