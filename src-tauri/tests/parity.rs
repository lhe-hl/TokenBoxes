use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use chrono::{Local, TimeZone};
use rusqlite::Connection;
use serde_json::Value;
use tokenboxes_lib::core::i18n::Locale;
use tokenboxes_lib::core::usage::{run_scan_with, run_scan_with_locale, ScanOptions};

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("repo root")
        .to_path_buf()
}

fn encode_varint(mut value: u64) -> Vec<u8> {
    let mut bytes = Vec::new();
    loop {
        let mut byte = (value & 0x7f) as u8;
        value >>= 7;
        if value > 0 {
            byte |= 0x80;
        }
        bytes.push(byte);
        if value == 0 {
            break;
        }
    }
    bytes
}

fn encode_varint_field(field_number: u64, value: u64) -> Vec<u8> {
    let mut out = encode_varint(field_number << 3);
    out.extend_from_slice(&encode_varint(value));
    out
}

fn encode_bytes_field(field_number: u64, payload: &[u8]) -> Vec<u8> {
    let mut out = encode_varint((field_number << 3) | 2);
    out.extend_from_slice(&encode_varint(payload.len() as u64));
    out.extend_from_slice(payload);
    out
}

fn build_timestamp_blob(secs: u64, nanos: u64) -> Vec<u8> {
    let mut out = encode_varint_field(1, secs);
    out.extend_from_slice(&encode_varint_field(2, nanos));
    out
}

fn build_all_six_sources_fixture(home: &Path) {
    let dsh_stamp = Local
        .with_ymd_and_hms(2026, 6, 15, 14, 30, 0)
        .earliest()
        .expect("local ts")
        .timestamp_millis();
    let wb_stamp = Local
        .with_ymd_and_hms(2026, 6, 16, 16, 10, 0)
        .earliest()
        .expect("local ts")
        .timestamp_millis();
    let zcode_stamp = Local
        .with_ymd_and_hms(2026, 6, 14, 9, 20, 0)
        .earliest()
        .expect("local ts")
        .timestamp_millis();
    let future_stamp = Local
        .with_ymd_and_hms(2099, 1, 5, 12, 0, 0)
        .earliest()
        .expect("future ts")
        .timestamp_millis();

    // 1. Claude Code
    let claude_dir = home.join(".claude").join("projects").join("demo");
    fs::create_dir_all(&claude_dir).expect("claude dir");
    let claude_lines = [
        serde_json::json!({
            "type": "assistant",
            "timestamp": "2026-06-01T12:00:00.000Z",
            "sessionId": "s1",
            "message": {
                "id": "m1",
                "model": "claude-sonnet-4-6",
                "usage": {
                    "input_tokens": 100,
                    "cache_read_input_tokens": 500,
                    "cache_creation_input_tokens": 50,
                    "output_tokens": 20
                }
            }
        })
        .to_string(),
        serde_json::json!({
            "type": "assistant",
            "timestamp": "2026-06-01T12:00:01.000Z",
            "sessionId": "s1",
            "message": {
                "id": "m1",
                "model": "claude-sonnet-4-6",
                "usage": {
                    "input_tokens": 100,
                    "cache_read_input_tokens": 500,
                    "cache_creation_input_tokens": 50,
                    "output_tokens": 90
                }
            }
        })
        .to_string(),
        serde_json::json!({
            "type": "assistant",
            "timestamp": "2026-06-02T08:15:00.000Z",
            "sessionId": "s2",
            "isSidechain": true,
            "message": {
                "id": "m2",
                "model": "claude-opus-5-6",
                "usage": { "input_tokens": 999, "output_tokens": 999 }
            }
        })
        .to_string(),
        serde_json::json!({
            "type": "assistant",
            "timestamp": "2026-06-02T08:15:02.000Z",
            "sessionId": "s2",
            "isSidechain": false,
            "message": {
                "id": "m2",
                "model": "claude-opus-5-6",
                "usage": { "input_tokens": 200, "output_tokens": 80 }
            }
        })
        .to_string(),
        // Future entry should be excluded
        serde_json::json!({
            "type": "assistant",
            "timestamp": "2099-01-01T00:00:00.000Z",
            "sessionId": "s3",
            "message": {
                "id": "m3",
                "model": "claude-opus-5-6",
                "usage": { "input_tokens": 500, "output_tokens": 500 }
            }
        })
        .to_string(),
        "{broken json line with \"usage\"".to_string(),
    ];
    fs::write(claude_dir.join("session1.jsonl"), claude_lines.join("\n")).expect("write claude");

    // 2. Codex
    let codex_dir = home.join(".codex").join("sessions").join("2026");
    fs::create_dir_all(&codex_dir).expect("codex dir");
    let codex_lines = [
        serde_json::json!({ "type": "turn_context", "payload": { "model": "gpt-5.4" } })
            .to_string(),
        serde_json::json!({
            "type": "event_msg",
            "timestamp": "2026-05-13T10:00:00.000Z",
            "payload": {
                "type": "token_count",
                "info": {
                    "total_token_usage": { "input_tokens": 1000, "cached_input_tokens": 400, "output_tokens": 100 },
                    "last_token_usage": { "input_tokens": 1000, "cached_input_tokens": 400, "output_tokens": 100 }
                }
            }
        })
        .to_string(),
        // Duplicate snapshot
        serde_json::json!({
            "type": "event_msg",
            "timestamp": "2026-05-13T10:00:01.000Z",
            "payload": {
                "type": "token_count",
                "info": {
                    "total_token_usage": { "input_tokens": 1000, "cached_input_tokens": 400, "output_tokens": 100 },
                    "last_token_usage": { "input_tokens": 1000, "cached_input_tokens": 400, "output_tokens": 100 }
                }
            }
        })
        .to_string(),
        // Monotonic advance
        serde_json::json!({
            "type": "event_msg",
            "timestamp": "2026-05-13T10:05:00.000Z",
            "payload": {
                "type": "token_count",
                "info": {
                    "total_token_usage": { "input_tokens": 2500, "cached_input_tokens": 1400, "output_tokens": 350 },
                    "last_token_usage": { "input_tokens": 500, "cached_input_tokens": 400, "output_tokens": 50 }
                }
            }
        })
        .to_string(),
        serde_json::json!({ "type": "turn_context", "payload": { "model": "gpt-5.2-high" } })
            .to_string(),
        // Counter reset
        serde_json::json!({
            "type": "event_msg",
            "timestamp": "2026-05-14T08:00:00.000Z",
            "payload": {
                "type": "token_count",
                "info": {
                    "total_token_usage": { "input_tokens": 600, "cached_input_tokens": 200, "output_tokens": 80 },
                    "last_token_usage": { "input_tokens": 600, "cached_input_tokens": 200, "output_tokens": 80 }
                }
            }
        })
        .to_string(),
    ];
    fs::write(codex_dir.join("rollout.jsonl"), codex_lines.join("\n")).expect("write codex");

    // 3. Antigravity (two conversation DBs across two roots, verifying cross-DB modelNames)
    let ag_dir1 = home
        .join(".gemini")
        .join("antigravity")
        .join("conversations");
    let ag_dir2 = home
        .join(".gemini")
        .join("antigravity-ide")
        .join("conversations");
    fs::create_dir_all(&ag_dir1).expect("ag dir1");
    fs::create_dir_all(&ag_dir2).expect("ag dir2");

    {
        let conn = Connection::open(ag_dir1.join("conv1.db")).expect("open conv1");
        conn.execute_batch(
            "CREATE TABLE gen_metadata (data BLOB);
             CREATE TABLE steps (metadata BLOB);",
        )
        .expect("create ag tables");

        let mut chat = Vec::new();
        chat.extend_from_slice(&encode_varint_field(3, 42));
        chat.extend_from_slice(&encode_bytes_field(19, b"Gemini 4 Hydrogen (High)"));
        let gen_blob = encode_bytes_field(1, &chat);
        conn.execute("INSERT INTO gen_metadata (data) VALUES (?1)", [&gen_blob])
            .expect("insert gen_metadata");

        let step_ts = build_timestamp_blob(1_781_000_000, 123_000_000);

        // Step 1: resolves model from gen_metadata[42]
        let mut usage1 = Vec::new();
        usage1.extend_from_slice(&encode_varint_field(1, 42));
        usage1.extend_from_slice(&encode_varint_field(2, 2790));
        usage1.extend_from_slice(&encode_varint_field(3, 4542));
        usage1.extend_from_slice(&encode_varint_field(4, 120));
        usage1.extend_from_slice(&encode_varint_field(5, 44875));
        usage1.extend_from_slice(&encode_varint_field(9, 4405));
        usage1.extend_from_slice(&encode_varint_field(10, 137));
        let mut step1 = Vec::new();
        step1.extend_from_slice(&encode_bytes_field(8, &step_ts));
        step1.extend_from_slice(&encode_bytes_field(9, &usage1));
        conn.execute("INSERT INTO steps (metadata) VALUES (?1)", [&step1])
            .expect("insert step1");

        // Step 2: resolves model from field 24.12 and uses visible + reasoning > totalOutput
        let mut usage2 = Vec::new();
        usage2.extend_from_slice(&encode_varint_field(1, 99));
        usage2.extend_from_slice(&encode_varint_field(2, 100));
        usage2.extend_from_slice(&encode_varint_field(3, 50));
        usage2.extend_from_slice(&encode_varint_field(9, 300));
        usage2.extend_from_slice(&encode_varint_field(10, 120));
        let model_info = encode_bytes_field(12, b"Claude Opus 4.6 (Thinking)");
        let mut step2 = Vec::new();
        step2.extend_from_slice(&encode_bytes_field(1, &step_ts));
        step2.extend_from_slice(&encode_bytes_field(9, &usage2));
        step2.extend_from_slice(&encode_bytes_field(24, &model_info));
        conn.execute("INSERT INTO steps (metadata) VALUES (?1)", [&step2])
            .expect("insert step2");

        // Step 3: unknown model id falls back to model-123
        let mut usage3 = Vec::new();
        usage3.extend_from_slice(&encode_varint_field(1, 123));
        usage3.extend_from_slice(&encode_varint_field(2, 50));
        usage3.extend_from_slice(&encode_varint_field(3, 25));
        let mut step3 = Vec::new();
        step3.extend_from_slice(&encode_bytes_field(8, &step_ts));
        step3.extend_from_slice(&encode_bytes_field(9, &usage3));
        conn.execute("INSERT INTO steps (metadata) VALUES (?1)", [&step3])
            .expect("insert step3");
    }

    {
        let conn = Connection::open(ag_dir2.join("conv2.db")).expect("open conv2");
        conn.execute_batch("CREATE TABLE steps (metadata BLOB);")
            .expect("create steps");
        let step_ts = build_timestamp_blob(1_781_086_400, 0);
        let mut usage = Vec::new();
        usage.extend_from_slice(&encode_varint_field(1, 42));
        usage.extend_from_slice(&encode_varint_field(2, 300));
        usage.extend_from_slice(&encode_varint_field(3, 150));
        let mut step = Vec::new();
        step.extend_from_slice(&encode_bytes_field(8, &step_ts));
        step.extend_from_slice(&encode_bytes_field(9, &usage));
        conn.execute("INSERT INTO steps (metadata) VALUES (?1)", [&step])
            .expect("insert conv2 step");
    }

    // 4. Zcode
    let zcode_dir = home.join(".zcode").join("cli").join("db");
    fs::create_dir_all(&zcode_dir).expect("zcode dir");
    {
        let conn = Connection::open(zcode_dir.join("db.sqlite")).expect("open zcode db");
        conn.execute_batch(
            "CREATE TABLE model_usage (
                model_id TEXT,
                status TEXT,
                started_at INTEGER,
                input_tokens INTEGER,
                output_tokens INTEGER,
                cache_creation_input_tokens INTEGER,
                cache_read_input_tokens INTEGER
            );",
        )
        .expect("create zcode table");
        conn.execute(
            "INSERT INTO model_usage VALUES (?1, 'completed', ?2, 1000, 80, 50, 700)",
            rusqlite::params!["glm-4.6", zcode_stamp],
        )
        .expect("insert zcode row 1");
        conn.execute(
            "INSERT INTO model_usage VALUES (?1, 'completed', ?2, 200, 20, 0, 0)",
            rusqlite::params!["", zcode_stamp],
        )
        .expect("insert zcode row 2");
        conn.execute(
            "INSERT INTO model_usage VALUES ('glm-4.6', 'failed', ?1, 9999, 9999, 0, 0)",
            rusqlite::params![zcode_stamp],
        )
        .expect("insert zcode failed row");
        conn.execute(
            "INSERT INTO model_usage VALUES ('glm-4.6', 'completed', ?1, 500, 50, 0, 0)",
            rusqlite::params![future_stamp],
        )
        .expect("insert zcode future row");
    }

    // 5. DSH (older v1 jsonl ignored + newer v3 multi-frame zstd with torn tail)
    let dsh_dir = home.join(".dsh").join("sessions").join("sess-a");
    fs::create_dir_all(&dsh_dir).expect("dsh dir");
    let ignored_v1 = serde_json::json!({
        "type": "assistant/message",
        "time": dsh_stamp,
        "data": {
            "message": { "id": "old", "source": { "model": "deepseek-old" } },
            "usage": { "inputTokens": 9999, "outputTokens": 9999 }
        }
    })
    .to_string();
    fs::write(dsh_dir.join("session.v1.jsonl"), ignored_v1).expect("write v1");

    let frame1_text = format!(
        "{}\n{}\n",
        serde_json::json!({
            "type": "assistant/message",
            "time": dsh_stamp,
            "data": {
                "message": { "id": "m1", "source": { "model": "deepseek-flash" } },
                "usage": { "inputTokens": 10, "outputTokens": 4, "cacheReadTokens": 100, "cacheWriteTokens": 0 }
            }
        }),
        serde_json::json!({
            "type": "assistant/message",
            "time": dsh_stamp,
            "data": {
                "message": { "id": "m1", "source": { "model": "deepseek-flash" } },
                "usage": { "inputTokens": 30, "outputTokens": 8, "cacheReadTokens": 200, "cacheWriteTokens": 5 }
            }
        })
    );
    let frame2_text = format!(
        "{}\n{}\n",
        serde_json::json!({
            "type": "compaction/summary",
            "time": dsh_stamp,
            "data": {
                "compactionId": "compact-1",
                "model": "deepseek-flash",
                "usage": { "inputTokens": 40, "outputTokens": 6, "cacheReadTokens": 10, "cacheWriteTokens": 0 }
            }
        }),
        serde_json::json!({
            "type": "user/message",
            "time": dsh_stamp,
            "data": { "usage": { "inputTokens": 999 } }
        })
    );
    let mut zstd_bytes = zstd::stream::encode_all(frame1_text.as_bytes(), 3).expect("frame1");
    zstd_bytes
        .extend_from_slice(&zstd::stream::encode_all(frame2_text.as_bytes(), 3).expect("frame2"));
    // Append torn zstd tail
    zstd_bytes.extend_from_slice(&[0x28, 0xb5, 0x2f, 0xfd, 0x01, 0x02]);
    fs::write(dsh_dir.join("session.v3.jsonl.zstd"), &zstd_bytes).expect("write dsh zstd");

    // 6. WorkBuddy (both ~/.workbuddy and ~/.workbuddy-ai)
    let wb_dir1 = home.join(".workbuddy").join("projects").join("p1");
    let wb_dir2 = home.join(".workbuddy-ai").join("projects").join("p2");
    fs::create_dir_all(&wb_dir1).expect("wb dir1");
    fs::create_dir_all(&wb_dir2).expect("wb dir2");

    let wb_lines1 = [
        serde_json::json!({
            "id": "u1",
            "timestamp": wb_stamp,
            "type": "message",
            "role": "user",
            "providerData": { "rawUsage": { "prompt_tokens": 999, "completion_tokens": 1 } }
        })
        .to_string(),
        serde_json::json!({
            "id": "a1",
            "timestamp": wb_stamp,
            "type": "message",
            "role": "assistant",
            "providerData": {
                "model": "glm-test",
                "rawUsage": {
                    "prompt_tokens": 1200,
                    "completion_tokens": 34,
                    "prompt_cache_hit_tokens": 1000,
                    "cached_tokens": 1000,
                    "prompt_tokens_details": { "cached_tokens": 1000 },
                    "credit": 0.5
                }
            }
        })
        .to_string(),
        serde_json::json!({
            "id": "c1",
            "timestamp": wb_stamp,
            "type": "function_call",
            "providerData": {
                "model": "custom-local:deepseek-v4",
                "rawUsage": {
                    "prompt_tokens": 1000,
                    "completion_tokens": 20,
                    "prompt_cache_hit_tokens": 900,
                    "cache_creation_input_tokens": 50
                }
            }
        })
        .to_string(),
    ];
    fs::write(wb_dir1.join("chat.jsonl"), wb_lines1.join("\n")).expect("write wb1");

    let wb_lines2 = [serde_json::json!({
        "id": "m_fallback",
        "timestamp": wb_stamp,
        "type": "message",
        "role": "assistant",
        "providerData": {
            "requestModelId": "gemini-helium",
            "usage": {
                "inputTokens": 500,
                "outputTokens": 75,
                "inputTokensDetails": [{ "cached_tokens": 200 }, { "cached_tokens": 100 }]
            }
        }
    })
    .to_string()];
    fs::write(wb_dir2.join("chat2.jsonl"), wb_lines2.join("\n")).expect("write wb2");
}

fn run_node_scan_with_args(home: &Path, data_dir: &Path, args: &[&str]) -> Value {
    let script = repo_root().join("scripts").join("scan-usage.mjs");
    let output = Command::new("node")
        .arg(&script)
        .args(args)
        .env("HOME", home)
        .env("USERPROFILE", home)
        .env("TOKENBOXES_DATA_DIR", data_dir)
        .env_remove("CLAUDE_CONFIG_DIR")
        .env_remove("CODEX_HOME")
        .env_remove("DSH_HOME")
        .env_remove("WORKBUDDY_CONFIG_DIR")
        .output()
        .expect("run node scripts/scan-usage.mjs");

    assert!(
        output.status.success(),
        "node scan-usage.mjs failed: stderr={}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).expect("parse node report json")
}

fn run_node_scan(home: &Path, data_dir: &Path) -> Value {
    run_node_scan_with_args(home, data_dir, &[])
}

/// Normalize order of `ModelUsage` entries inside each day array (JS uses insertion order; Rust
/// uses BTreeMap order) and canonicalize whole-number `f64` values inside `pricing` (`4.0` -> `4`)
/// since JSON does not distinguish integer and float representations of equal numbers.
fn normalize_report(mut value: Value) -> Value {
    if let Some(products) = value.get_mut("products").and_then(Value::as_array_mut) {
        for product in products {
            if let Some(days) = product.get_mut("days").and_then(Value::as_object_mut) {
                for models_val in days.values_mut() {
                    if let Some(models) = models_val.as_array_mut() {
                        models.sort_by(|a, b| {
                            let a_id = a.get("id").and_then(Value::as_str).unwrap_or("");
                            let b_id = b.get("id").and_then(Value::as_str).unwrap_or("");
                            a_id.cmp(b_id)
                        });
                    }
                }
            }
        }
    }
    if let Some(pricing) = value.get_mut("pricing").and_then(Value::as_object_mut) {
        for price_obj in pricing.values_mut() {
            if let Some(fields) = price_obj.as_object_mut() {
                for num in fields.values_mut() {
                    if let Some(f) = num.as_f64() {
                        if f.fract() == 0.0 && f >= 0.0 && f <= (u64::MAX as f64) {
                            *num = Value::from(f as u64);
                        }
                    }
                }
            }
        }
    }
    value
}

#[test]
fn rust_and_node_reports_are_byte_for_byte_equivalent_across_all_six_sources() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let home = tmp.path().join("home");
    let node_data = tmp.path().join("data-node");
    let rust_data = tmp.path().join("data-rust");
    fs::create_dir_all(&home).expect("home");

    build_all_six_sources_fixture(&home);

    let node_report = normalize_report(run_node_scan(&home, &node_data));
    let rust_raw = serde_json::to_value(run_scan_with(&ScanOptions::for_home(
        home.clone(),
        rust_data.join("usage-ledger.json"),
    )))
    .expect("serialize rust report");
    let rust_report = normalize_report(rust_raw);

    assert_eq!(rust_report["rangeStart"], node_report["rangeStart"]);
    assert_eq!(rust_report["rangeEnd"], node_report["rangeEnd"]);
    assert_eq!(rust_report["pricing"], node_report["pricing"]);

    let rust_products = rust_report["products"].as_array().expect("rust products");
    let node_products = node_report["products"].as_array().expect("node products");
    assert_eq!(rust_products.len(), 6);
    assert_eq!(node_products.len(), 6);

    for (rp, np) in rust_products.iter().zip(node_products.iter()) {
        assert_eq!(rp, np, "mismatch in product {}", rp["id"]);
    }
    assert_eq!(rust_report, node_report);
}

#[test]
fn ledger_interop_node_to_rust_and_rust_to_node_preserves_archived_history() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let home = tmp.path().join("home");
    let shared_data = tmp.path().join("shared-data");
    fs::create_dir_all(&home).expect("home");

    build_all_six_sources_fixture(&home);

    // Step 1: Node populates usage-ledger.json
    let baseline = normalize_report(run_node_scan(&home, &shared_data));
    let ledger_path = shared_data.join("usage-ledger.json");
    assert!(ledger_path.exists());

    // Step 2: Delete Claude log and Zcode DB; Rust reads Node's ledger and must archive them without losing data
    fs::remove_file(
        home.join(".claude")
            .join("projects")
            .join("demo")
            .join("session1.jsonl"),
    )
    .expect("remove claude log");
    fs::remove_file(home.join(".zcode").join("cli").join("db").join("db.sqlite"))
        .expect("remove zcode db");

    let after_rust = normalize_report(
        serde_json::to_value(run_scan_with(&ScanOptions::for_home(
            home.clone(),
            ledger_path.clone(),
        )))
        .expect("serialize rust report"),
    );

    assert_eq!(
        after_rust["products"][0]["days"], baseline["products"][0]["days"],
        "claude archived history must survive Node -> Rust handoff"
    );
    assert_eq!(
        after_rust["products"][3]["days"], baseline["products"][3]["days"],
        "zcode archived history must survive Node -> Rust handoff"
    );
    assert_eq!(
        after_rust["products"][3]["sourcePresent"],
        Value::Bool(false)
    );
    assert_eq!(
        after_rust["products"][3]["status"],
        Value::String("ready".to_string())
    );

    // Step 3: Delete Codex log; Node reads Rust's updated ledger and must preserve all history
    fs::remove_file(
        home.join(".codex")
            .join("sessions")
            .join("2026")
            .join("rollout.jsonl"),
    )
    .expect("remove codex log");

    let after_node = normalize_report(run_node_scan(&home, &shared_data));
    for idx in 0..6 {
        assert_eq!(
            after_node["products"][idx]["days"], baseline["products"][idx]["days"],
            "product idx {idx} days must survive Rust -> Node handoff"
        );
    }
}

#[test]
fn corrupt_zcode_db_produces_identical_error_report_in_rust_and_node() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let home = tmp.path().join("home");
    let node_data = tmp.path().join("data-node");
    let rust_data = tmp.path().join("data-rust");
    let zcode_dir = home.join(".zcode").join("cli").join("db");
    fs::create_dir_all(&zcode_dir).expect("zcode dir");
    fs::write(zcode_dir.join("db.sqlite"), b"not a valid sqlite database").expect("corrupt db");

    let node_report = normalize_report(run_node_scan(&home, &node_data));
    let rust_report = normalize_report(
        serde_json::to_value(run_scan_with(&ScanOptions::for_home(
            home,
            rust_data.join("usage-ledger.json"),
        )))
        .expect("serialize rust report"),
    );

    assert_eq!(rust_report, node_report);
    assert_eq!(rust_report["products"][3]["status"], "error");
    assert_eq!(rust_report["products"][3]["sourcePresent"], true);
    assert_eq!(
        rust_report["products"][3]["errorMessage"],
        "Zcode 本地数据库读取失败"
    );
}

#[test]
fn corrupt_zcode_db_matches_node_in_english() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let home = tmp.path().join("home");
    let node_data = tmp.path().join("data-node");
    let rust_data = tmp.path().join("data-rust");
    let zcode_dir = home.join(".zcode").join("cli").join("db");
    fs::create_dir_all(&zcode_dir).expect("zcode dir");
    fs::write(zcode_dir.join("db.sqlite"), b"not a valid sqlite database").expect("corrupt db");

    let node_report = normalize_report(run_node_scan_with_args(&home, &node_data, &["--lang=en"]));
    let rust_report = normalize_report(
        serde_json::to_value(run_scan_with_locale(
            &ScanOptions::for_home(home, rust_data.join("usage-ledger.json")),
            Locale::En,
        ))
        .expect("serialize rust report"),
    );

    assert_eq!(rust_report, node_report);
    assert_eq!(rust_report["products"][3]["status"], "error");
    assert_eq!(
        rust_report["products"][3]["errorMessage"],
        "Failed to read local Zcode database"
    );
}
