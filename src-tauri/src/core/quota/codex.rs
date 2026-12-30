use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

use crate::core::i18n::{
    append_snapshot_suffix, codex_api_key_mode, codex_binary_not_found, codex_channel_closed,
    codex_days_label, codex_default_group_name, codex_exit_failed, codex_fallback_window_label,
    codex_five_hour_label, codex_hours_label, codex_init_failed, codex_init_send_failed,
    codex_live_query_failed, codex_minutes_label_f64, codex_minutes_label_int,
    codex_missing_client_and_logs, codex_no_quota_returned, codex_no_subscription_quota,
    codex_process_error, codex_quota_unreadable, codex_read_failed, codex_signed_out_hint,
    codex_signed_out_short, codex_spawn_failed, codex_timeout, codex_weekly_label,
    localize_source_quota, Locale,
};
use crate::core::ledger::stat_signature;
use crate::core::quota::cache::{
    fallback_with_cache_locale, is_cache_fresh, load_quota_cache, persist_source_to_cache,
};
use crate::core::quota::discover::{
    build_cli_command, find_codex_binary, terminate_process_tree, QuotaEnv,
};
use crate::core::quota::types::{
    json_f64, round_percent, QuotaBucket, QuotaExtraInfo, QuotaGroup, QuotaOrigin, QuotaStatus,
    QuotaWindow, SourceQuota,
};
use crate::core::time_util::{epoch_ms_to_iso_utc, epoch_secs_to_iso_utc, parse_timestamp_str};
use crate::core::usage::read_lossy_utf8;

pub const CODEX_TIMEOUT_MS: u64 = 12_000;
const MAX_STDERR_BYTES: usize = 600;
const MAX_RPC_LINE_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct CodexSnapshot {
    pub timestamp: String,
    pub timestamp_ms: i64,
    pub rate_limits: Value,
}

#[derive(Debug, Clone)]
pub struct CodexLiveOutcome {
    pub ok: bool,
    pub result: Option<Value>,
    pub auth_mode: String,
    pub error_message: Option<String>,
}

fn value_as_non_empty_string(val: Option<&Value>) -> Option<String> {
    let v = val?;
    match v {
        Value::String(s) => (!s.is_empty()).then(|| s.clone()),
        Value::Number(n) => n
            .as_f64()
            .is_some_and(|f| f.is_finite() && f != 0.0)
            .then(|| n.to_string()),
        Value::Bool(true) => Some("true".to_string()),
        _ => None,
    }
}

fn value_is_truthy(val: Option<&Value>) -> bool {
    let Some(v) = val else {
        return false;
    };
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f.is_finite() && f != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn format_window_info(
    window_minutes: Option<f64>,
    fallback_kind: &str,
    locale: Locale,
) -> (QuotaWindow, String, Option<u64>) {
    if let Some(mins) = window_minutes.filter(|m| m.is_finite() && *m > 0.0) {
        if mins.fract() == 0.0 && mins <= (u64::MAX as f64) {
            let m = mins as u64;
            if m == 300 {
                return (
                    QuotaWindow::FiveHour,
                    codex_five_hour_label(locale).to_string(),
                    Some(300),
                );
            }
            if m == 10_080 {
                return (
                    QuotaWindow::Weekly,
                    codex_weekly_label(locale).to_string(),
                    Some(10_080),
                );
            }
            if m.is_multiple_of(1440) {
                let days = m / 1440;
                let window = if days >= 7 {
                    QuotaWindow::Weekly
                } else {
                    QuotaWindow::Other
                };
                return (window, codex_days_label(days, locale), Some(m));
            }
            if m.is_multiple_of(60) {
                let hours = m / 60;
                let window = if hours <= 6 {
                    QuotaWindow::FiveHour
                } else {
                    QuotaWindow::Other
                };
                return (window, codex_hours_label(hours, locale), Some(m));
            }
            return (
                QuotaWindow::Other,
                codex_minutes_label_int(m, locale),
                Some(m),
            );
        }
        return (
            QuotaWindow::Other,
            codex_minutes_label_f64(mins, locale),
            Some(mins.trunc() as u64),
        );
    }

    let window = match fallback_kind {
        "primary" => QuotaWindow::FiveHour,
        "secondary" => QuotaWindow::Weekly,
        _ => QuotaWindow::Other,
    };
    (
        window,
        codex_fallback_window_label(fallback_kind, locale).to_string(),
        None,
    )
}

fn build_codex_window_bucket(
    id: String,
    raw_window: Option<&Value>,
    fallback_kind: &str,
    locale: Locale,
) -> Option<QuotaBucket> {
    let obj = raw_window?.as_object()?;
    let used_val = obj
        .get("usedPercent")
        .filter(|v| !v.is_null())
        .or_else(|| obj.get("used_percent").filter(|v| !v.is_null()))?;
    let used_raw = json_f64(Some(used_val))?;
    let used_percent = round_percent(used_raw);
    let remaining_percent = round_percent(100.0 - used_percent);

    let mins = json_f64(
        obj.get("windowDurationMins")
            .filter(|v| !v.is_null())
            .or_else(|| obj.get("window_minutes").filter(|v| !v.is_null())),
    );
    let (window, label, window_minutes) = format_window_info(mins, fallback_kind, locale);
    let resets_at = json_f64(
        obj.get("resetsAt")
            .filter(|v| !v.is_null())
            .or_else(|| obj.get("resets_at").filter(|v| !v.is_null())),
    )
    .and_then(epoch_secs_to_iso_utc);

    Some(QuotaBucket {
        id,
        label,
        window,
        window_minutes,
        remaining_percent,
        used_percent,
        resets_at,
        description: None,
    })
}

fn normalize_codex_group_name(
    limit_id: Option<&str>,
    limit_name: Option<&str>,
    locale: Locale,
) -> String {
    if let Some(name) = limit_name.map(str::trim).filter(|s| !s.is_empty()) {
        return name.to_string();
    }
    match limit_id {
        None | Some("") | Some("codex") => codex_default_group_name(locale).to_string(),
        Some(other) => other.to_string(),
    }
}

fn build_codex_group_from_limit(key: &str, rl: &Value, locale: Locale) -> Option<QuotaGroup> {
    let obj = rl.as_object()?;
    let mut buckets = Vec::new();
    if let Some(primary) = build_codex_window_bucket(
        format!("{key}-primary"),
        obj.get("primary"),
        "primary",
        locale,
    ) {
        buckets.push(primary);
    }
    if let Some(secondary) = build_codex_window_bucket(
        format!("{key}-secondary"),
        obj.get("secondary"),
        "secondary",
        locale,
    ) {
        buckets.push(secondary);
    }
    if buckets.is_empty() {
        return None;
    }

    let limit_id = value_as_non_empty_string(
        obj.get("limitId")
            .filter(|v| !v.is_null())
            .or_else(|| obj.get("limit_id").filter(|v| !v.is_null())),
    )
    .unwrap_or_else(|| key.to_string());
    let limit_name = value_as_non_empty_string(
        obj.get("limitName")
            .filter(|v| !v.is_null())
            .or_else(|| obj.get("limit_name").filter(|v| !v.is_null())),
    );
    let subtitle = value_as_non_empty_string(obj.get("normalModelSlug"));

    Some(QuotaGroup {
        id: limit_id.clone(),
        name: normalize_codex_group_name(Some(&limit_id), limit_name.as_deref(), locale),
        subtitle,
        buckets,
    })
}

fn extract_codex_extra(
    primary_limit: Option<&Value>,
    reset_credits: Option<&Value>,
) -> Option<QuotaExtraInfo> {
    let credits = primary_limit
        .and_then(Value::as_object)
        .and_then(|o| o.get("credits"))
        .and_then(Value::as_object);

    let available_count = reset_credits
        .and_then(Value::as_object)
        .and_then(|o| o.get("availableCount"))
        .and_then(|v| {
            if v.is_null() {
                Some(0i64)
            } else {
                json_f64(Some(v)).map(|f| f as i64)
            }
        });

    let has_credits = value_is_truthy(credits.and_then(|c| {
        c.get("hasCredits")
            .filter(|v| !v.is_null())
            .or_else(|| c.get("has_credits"))
    }));
    let unlimited = value_is_truthy(credits.and_then(|c| c.get("unlimited")));

    let credits_balance = credits
        .and_then(|c| c.get("balance"))
        .filter(|v| !v.is_null())
        .and_then(|v| match v {
            Value::String(s) => {
                let t = s.trim();
                (!t.is_empty()).then(|| t.to_string())
            }
            Value::Number(n) => Some(n.to_string()),
            Value::Bool(b) => Some(b.to_string()),
            _ => None,
        });

    if !has_credits
        && !unlimited
        && (credits_balance.is_none() || credits_balance.as_deref() == Some("0"))
        && available_count.unwrap_or(0) == 0
    {
        return None;
    }

    Some(QuotaExtraInfo {
        has_credits,
        unlimited,
        credits_balance,
        reset_credits_available: available_count,
    })
}

/// Parse the JSON-RPC result from `codex app-server` `account/rateLimits/read` in the given `Locale`.
pub fn parse_codex_rate_limits_result_with_locale(
    result: &Value,
    fetched_at: &str,
    locale: Locale,
) -> Option<SourceQuota> {
    let obj = result.as_object()?;
    let mut groups = Vec::new();

    let by_id = obj.get("rateLimitsByLimitId").and_then(Value::as_object);
    if let Some(map) = by_id {
        for (key, limit) in map {
            if let Some(group) = build_codex_group_from_limit(key, limit, locale) {
                groups.push(group);
            }
        }
    }

    if groups.is_empty() {
        if let Some(rl) = obj.get("rateLimits").filter(|v| !v.is_null()) {
            if let Some(group) = build_codex_group_from_limit("codex", rl, locale) {
                groups.push(group);
            }
        }
    }

    if groups.is_empty() {
        return None;
    }

    let primary_limit = obj
        .get("rateLimits")
        .filter(|v| !v.is_null())
        .or_else(|| by_id.and_then(|m| m.values().next()));

    let plan_type = primary_limit
        .and_then(Value::as_object)
        .and_then(|o| value_as_non_empty_string(o.get("planType")));

    Some(SourceQuota {
        id: "codex".to_string(),
        name: "Codex".to_string(),
        status: QuotaStatus::Ready,
        origin: QuotaOrigin::Live,
        plan_type,
        fetched_at: fetched_at.to_string(),
        snapshot_at: None,
        groups,
        extra: extract_codex_extra(primary_limit, obj.get("rateLimitResetCredits")),
        error_message: None,
        cached: false,
    })
}

/// Parse the JSON-RPC result from `codex app-server` `account/rateLimits/read` (defaults to Chinese).
pub fn parse_codex_rate_limits_result(result: &Value, fetched_at: &str) -> Option<SourceQuota> {
    parse_codex_rate_limits_result_with_locale(result, fetched_at, Locale::Zh)
}

/// Extract the latest non-empty `rate_limits` snapshot from a Codex session JSONL file's lines.
pub fn parse_codex_snapshot_lines(lines: &[&str]) -> Option<CodexSnapshot> {
    for &line in lines.iter().rev() {
        if line.is_empty() || !line.contains("token_count") || !line.contains("rate_limits") {
            continue;
        }
        let Ok(record) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let Some(obj) = record.as_object() else {
            continue;
        };
        if obj.get("type").and_then(Value::as_str) != Some("event_msg") {
            continue;
        }
        let Some(payload) = obj.get("payload").and_then(Value::as_object) else {
            continue;
        };
        if payload.get("type").and_then(Value::as_str) != Some("token_count") {
            continue;
        }
        let Some(rl) = payload.get("rate_limits").filter(|v| v.is_object()) else {
            continue;
        };
        let rl_obj = rl.as_object()?;
        let has_primary = rl_obj.get("primary").is_some_and(|v| !v.is_null());
        let has_secondary = rl_obj.get("secondary").is_some_and(|v| !v.is_null());
        if !has_primary && !has_secondary {
            continue;
        }
        let ts_raw = obj.get("timestamp").and_then(Value::as_str).unwrap_or("");
        let Some(ms) = parse_timestamp_str(ts_raw) else {
            continue;
        };
        let Some(timestamp) = epoch_ms_to_iso_utc(ms) else {
            continue;
        };
        return Some(CodexSnapshot {
            timestamp,
            timestamp_ms: ms,
            rate_limits: rl.clone(),
        });
    }
    None
}

pub fn build_codex_snapshot_quota_with_locale(
    snapshot: &CodexSnapshot,
    fetched_at: &str,
    locale: Locale,
) -> Option<SourceQuota> {
    let rl_obj = snapshot.rate_limits.as_object()?;
    let limit_id =
        value_as_non_empty_string(rl_obj.get("limit_id")).unwrap_or_else(|| "codex".to_string());
    let group = build_codex_group_from_limit(&limit_id, &snapshot.rate_limits, locale)?;
    let plan_type = value_as_non_empty_string(rl_obj.get("plan_type"));

    Some(SourceQuota {
        id: "codex".to_string(),
        name: "Codex".to_string(),
        status: QuotaStatus::Ready,
        origin: QuotaOrigin::Snapshot,
        plan_type,
        fetched_at: fetched_at.to_string(),
        snapshot_at: Some(snapshot.timestamp.clone()),
        groups: vec![group],
        extra: extract_codex_extra(Some(&snapshot.rate_limits), None),
        error_message: None,
        cached: false,
    })
}

pub fn build_codex_snapshot_quota(
    snapshot: &CodexSnapshot,
    fetched_at: &str,
) -> Option<SourceQuota> {
    build_codex_snapshot_quota_with_locale(snapshot, fetched_at, Locale::Zh)
}

fn collect_jsonl_files_sorted_by_mtime(roots: &[PathBuf]) -> Vec<(PathBuf, i64)> {
    let mut files = Vec::new();
    for root in roots {
        if !root.exists() {
            continue;
        }
        let mut stack = vec![root.clone()];
        while let Some(current) = stack.pop() {
            let Ok(entries) = fs::read_dir(&current) else {
                continue;
            };
            for entry_res in entries {
                let Ok(entry) = entry_res else {
                    continue;
                };
                let full = entry.path();
                let Ok(ft) = entry.file_type() else {
                    continue;
                };
                if ft.is_dir() {
                    stack.push(full);
                    continue;
                }
                let is_jsonl = entry
                    .file_name()
                    .to_str()
                    .is_some_and(|n| n.ends_with(".jsonl"));
                if !is_jsonl {
                    continue;
                }
                if let Some((mtime_ms, _)) = stat_signature(&full) {
                    files.push((full, mtime_ms));
                }
            }
        }
    }
    files.sort_by_key(|a| std::cmp::Reverse(a.1));
    files
}

pub fn read_codex_snapshot_quota_with_locale(
    env: &QuotaEnv,
    fetched_at: &str,
    locale: Locale,
) -> Option<SourceQuota> {
    let codex_root = env
        .get_non_empty("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| env.home.join(".codex"));
    let files = collect_jsonl_files_sorted_by_mtime(&[
        codex_root.join("sessions"),
        codex_root.join("archived_sessions"),
    ]);

    let mut best: Option<CodexSnapshot> = None;
    for (full_path, mtime_ms) in files {
        if let Some(ref b) = best {
            if mtime_ms < b.timestamp_ms.saturating_sub(86_400_000) {
                break;
            }
        }
        let Some(content) = read_lossy_utf8(&full_path) else {
            continue;
        };
        let lines: Vec<&str> = content.split('\n').collect();
        if let Some(found) = parse_codex_snapshot_lines(&lines) {
            if best
                .as_ref()
                .is_none_or(|cur| found.timestamp_ms > cur.timestamp_ms)
            {
                best = Some(found);
            }
        }
    }

    best.as_ref()
        .and_then(|snap| build_codex_snapshot_quota_with_locale(snap, fetched_at, locale))
}

pub fn read_codex_snapshot_quota(env: &QuotaEnv, fetched_at: &str) -> Option<SourceQuota> {
    read_codex_snapshot_quota_with_locale(env, fetched_at, Locale::Zh)
}

pub fn normalize_codex_auth_mode(account_result: Option<&Value>) -> String {
    let Some(obj) = account_result.and_then(Value::as_object) else {
        return "unknown".to_string();
    };
    let Some(account_val) = obj.get("account") else {
        return "unknown".to_string();
    };
    if account_val.is_null() {
        return "signedOut".to_string();
    }
    let raw_type = account_val
        .as_object()
        .and_then(|a| value_as_non_empty_string(a.get("type")))
        .unwrap_or_default();
    let lowered = raw_type.trim().to_ascii_lowercase();
    if lowered.is_empty() {
        return "unknown".to_string();
    }
    match lowered.as_str() {
        "apikey" | "api_key" | "api-key" => "apiKey".to_string(),
        "chatgpt" => "chatgpt".to_string(),
        _ => lowered,
    }
}

async fn read_bounded_line<R: tokio::io::AsyncBufRead + Unpin>(
    reader: &mut R,
    buf: &mut Vec<u8>,
    max_len: usize,
) -> std::io::Result<usize> {
    buf.clear();
    let mut total = 0usize;
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            return Ok(total);
        }
        if let Some(pos) = available.iter().position(|b| *b == b'\n') {
            let to_take = pos + 1;
            let remaining = max_len.saturating_sub(buf.len());
            if remaining > 0 {
                buf.extend_from_slice(&available[..to_take.min(remaining)]);
            }
            reader.consume(to_take);
            total = total.saturating_add(to_take);
            return Ok(total);
        }
        let len = available.len();
        let remaining = max_len.saturating_sub(buf.len());
        if remaining > 0 {
            buf.extend_from_slice(&available[..len.min(remaining)]);
        }
        reader.consume(len);
        total = total.saturating_add(len);
    }
}

pub async fn query_codex_app_server_with_locale(
    codex_bin: &Path,
    env: &QuotaEnv,
    timeout_ms: u64,
    locale: Locale,
) -> CodexLiveOutcome {
    let mut cmd = build_cli_command(codex_bin, &["app-server"], env);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            return CodexLiveOutcome {
                ok: false,
                result: None,
                auth_mode: "unknown".to_string(),
                error_message: Some(codex_spawn_failed(locale, &err)),
            };
        }
    };

    let Some(mut stdin) = child.stdin.take() else {
        let _ = terminate_process_tree(&mut child).await;
        return CodexLiveOutcome {
            ok: false,
            result: None,
            auth_mode: "unknown".to_string(),
            error_message: Some(codex_init_send_failed(locale).to_string()),
        };
    };
    let Some(stdout) = child.stdout.take() else {
        let _ = terminate_process_tree(&mut child).await;
        return CodexLiveOutcome {
            ok: false,
            result: None,
            auth_mode: "unknown".to_string(),
            error_message: Some(codex_no_quota_returned(locale).to_string()),
        };
    };
    let stderr = child.stderr.take();

    let mut stderr_task = tokio::spawn(async move {
        let mut collected = Vec::new();
        if let Some(mut err_pipe) = stderr {
            let mut chunk = [0u8; 512];
            while let Ok(n) = err_pipe.read(&mut chunk).await {
                if n == 0 {
                    break;
                }
                if collected.len() < MAX_STDERR_BYTES {
                    let take = n.min(MAX_STDERR_BYTES - collected.len());
                    collected.extend_from_slice(&chunk[..take]);
                }
            }
        }
        String::from_utf8_lossy(&collected).into_owned()
    });

    let init_req = format!(
        "{}\n",
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "clientInfo": {
                    "name": "tokenboxes",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }
        })
    );
    if stdin.write_all(init_req.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
        drop(stdin);
        let _ = terminate_process_tree(&mut child).await;
        stderr_task.abort();
        return CodexLiveOutcome {
            ok: false,
            result: None,
            auth_mode: "unknown".to_string(),
            error_message: Some(codex_init_send_failed(locale).to_string()),
        };
    }

    let mut reader = BufReader::new(stdout);
    let mut rate_limits_done = false;
    let mut account_done = false;
    let mut account_result: Option<Value> = None;
    let mut rate_limits_ok = false;
    let mut rate_limits_result: Option<Value> = None;
    let mut rate_limits_err: Option<String> = None;
    let mut early_error: Option<String> = None;

    let rpc_loop = async {
        let mut line_buf = Vec::new();
        loop {
            match read_bounded_line(&mut reader, &mut line_buf, MAX_RPC_LINE_BYTES).await {
                Ok(0) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&line_buf);
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                        continue;
                    };
                    let Some(obj) = msg.as_object() else {
                        continue;
                    };
                    match obj.get("id").and_then(Value::as_i64) {
                        Some(1) => {
                            if let Some(err) = obj.get("error").filter(|v| !v.is_null()) {
                                let msg = err
                                    .as_object()
                                    .and_then(|e| e.get("message"))
                                    .and_then(Value::as_str)
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or_else(|| codex_init_failed(locale));
                                early_error = Some(msg.to_string());
                                break;
                            }
                            let followup = format!(
                                "{}\n{}\n{}\n",
                                json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }),
                                json!({ "jsonrpc": "2.0", "id": 2, "method": "account/rateLimits/read", "params": {} }),
                                json!({ "jsonrpc": "2.0", "id": 3, "method": "account/read", "params": {} }),
                            );
                            if stdin.write_all(followup.as_bytes()).await.is_err()
                                || stdin.flush().await.is_err()
                            {
                                early_error = Some(codex_channel_closed(locale).to_string());
                                break;
                            }
                        }
                        Some(2) => {
                            rate_limits_done = true;
                            if let Some(err) = obj.get("error").filter(|v| !v.is_null()) {
                                rate_limits_ok = false;
                                let msg = err
                                    .as_object()
                                    .and_then(|e| e.get("message"))
                                    .and_then(Value::as_str)
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or_else(|| codex_read_failed(locale));
                                rate_limits_err = Some(msg.to_string());
                            } else {
                                rate_limits_ok = true;
                                rate_limits_result = obj.get("result").cloned();
                            }
                            if rate_limits_done && account_done {
                                break;
                            }
                        }
                        Some(3) => {
                            account_done = true;
                            if obj.get("error").is_none_or(Value::is_null) {
                                account_result = obj.get("result").cloned();
                            } else {
                                account_result = None;
                            }
                            if rate_limits_done && account_done {
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                Err(err) => {
                    early_error = Some(codex_process_error(locale, &err));
                    break;
                }
            }
        }
    };

    let timed_out = tokio::time::timeout(Duration::from_millis(timeout_ms), rpc_loop)
        .await
        .is_err();

    drop(stdin);
    let exit_status = terminate_process_tree(&mut child).await;
    let stderr_text = match tokio::time::timeout(Duration::from_millis(150), &mut stderr_task).await
    {
        Ok(Ok(text)) => text,
        _ => {
            stderr_task.abort();
            String::new()
        }
    };

    if rate_limits_done {
        let auth_mode = normalize_codex_auth_mode(account_result.as_ref());
        if rate_limits_ok {
            return CodexLiveOutcome {
                ok: true,
                result: rate_limits_result,
                auth_mode,
                error_message: None,
            };
        }
        return CodexLiveOutcome {
            ok: false,
            result: None,
            auth_mode,
            error_message: Some(
                rate_limits_err.unwrap_or_else(|| codex_read_failed(locale).to_string()),
            ),
        };
    }

    if let Some(err) = early_error {
        return CodexLiveOutcome {
            ok: false,
            result: None,
            auth_mode: "unknown".to_string(),
            error_message: Some(err),
        };
    }

    if timed_out {
        return CodexLiveOutcome {
            ok: false,
            result: None,
            auth_mode: "unknown".to_string(),
            error_message: Some(codex_timeout(locale).to_string()),
        };
    }

    let err_msg = if !stderr_text.trim().is_empty() {
        let code_str = exit_status
            .and_then(|s| s.code())
            .map(|c| c.to_string())
            .unwrap_or_else(|| "unknown".to_string());
        codex_exit_failed(locale, &code_str)
    } else {
        codex_no_quota_returned(locale).to_string()
    };

    CodexLiveOutcome {
        ok: false,
        result: None,
        auth_mode: "unknown".to_string(),
        error_message: Some(err_msg),
    }
}

pub async fn query_codex_app_server(
    codex_bin: &Path,
    env: &QuotaEnv,
    timeout_ms: u64,
) -> CodexLiveOutcome {
    query_codex_app_server_with_locale(codex_bin, env, timeout_ms, Locale::Zh).await
}

pub struct CodexFetchParams<'a> {
    pub force: bool,
    pub env: &'a QuotaEnv,
    pub cache_path: &'a Path,
    pub ttl_ms: i64,
    pub now_ms: i64,
    pub timeout_ms: u64,
    pub locale: Locale,
}

pub async fn fetch_codex_quota_with_live<F, Fut>(
    params: &CodexFetchParams<'_>,
    query_live: Option<F>,
) -> SourceQuota
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = CodexLiveOutcome>,
{
    let cache = load_quota_cache(params.cache_path);
    let cached_entry = cache.sources.get("codex");

    if !params.force && is_cache_fresh(cached_entry, params.ttl_ms, params.now_ms) {
        if let Some(mut hit) = cached_entry.cloned() {
            localize_source_quota(&mut hit, params.locale);
            hit.cached = true;
            return hit;
        }
    }

    let fetched_at =
        epoch_ms_to_iso_utc(params.now_ms).unwrap_or_else(crate::core::time_util::now_iso_utc);
    let mut live_error: Option<String> = None;
    let mut auth_mode = "unknown".to_string();

    let live_outcome = if let Some(custom_fn) = query_live {
        Some(custom_fn().await)
    } else if let Some(codex_bin) = find_codex_binary(params.env).await {
        Some(
            query_codex_app_server_with_locale(
                &codex_bin,
                params.env,
                params.timeout_ms,
                params.locale,
            )
            .await,
        )
    } else {
        live_error = Some(codex_binary_not_found(params.locale).to_string());
        None
    };

    if let Some(outcome) = live_outcome {
        if !outcome.auth_mode.is_empty() {
            auth_mode = outcome.auth_mode;
        }
        if outcome.ok {
            if let Some(parsed) = outcome.result.as_ref().and_then(|res| {
                parse_codex_rate_limits_result_with_locale(res, &fetched_at, params.locale)
            }) {
                persist_source_to_cache(params.cache_path, "codex", &parsed).await;
                return parsed;
            }
            live_error = Some(codex_no_subscription_quota(params.locale).to_string());
        } else {
            live_error = Some(
                outcome
                    .error_message
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| codex_live_query_failed(params.locale).to_string()),
            );
        }
    }

    // API Key mode has no ChatGPT subscription window quota: show a clear neutral state.
    if auth_mode == "apiKey" {
        return SourceQuota {
            id: "codex".to_string(),
            name: "Codex".to_string(),
            status: QuotaStatus::Unsupported,
            origin: QuotaOrigin::None,
            plan_type: Some("API Key".to_string()),
            fetched_at,
            snapshot_at: None,
            groups: Vec::new(),
            extra: None,
            error_message: Some(codex_api_key_mode(params.locale).to_string()),
            cached: false,
        };
    }

    if auth_mode == "signedOut" {
        live_error = Some(codex_signed_out_short(params.locale).to_string());
    }

    let env_clone = params.env.clone();
    let fetched_clone = fetched_at.clone();
    let locale = params.locale;
    let snapshot = tokio::task::spawn_blocking(move || {
        read_codex_snapshot_quota_with_locale(&env_clone, &fetched_clone, locale)
    })
    .await
    .ok()
    .flatten();

    if let Some(entry) = cached_entry {
        if entry.status == QuotaStatus::Ready && entry.origin == QuotaOrigin::Live {
            if let Some(cached_ms) = parse_timestamp_str(&entry.fetched_at) {
                let snap_ms = snapshot
                    .as_ref()
                    .and_then(|s| s.snapshot_at.as_deref())
                    .and_then(parse_timestamp_str)
                    .unwrap_or(-1);
                if cached_ms >= snap_ms {
                    if let Some(fb) =
                        fallback_with_cache_locale(Some(entry), live_error.as_deref(), locale)
                    {
                        return fb;
                    }
                }
            }
        }
    }

    if let Some(mut snap) = snapshot {
        snap.error_message = live_error
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(|msg| append_snapshot_suffix(msg, locale));
        persist_source_to_cache(params.cache_path, "codex", &snap).await;
        return snap;
    }

    if let Some(fb) = fallback_with_cache_locale(cached_entry, live_error.as_deref(), locale) {
        return fb;
    }

    if auth_mode == "signedOut" {
        return SourceQuota {
            id: "codex".to_string(),
            name: "Codex".to_string(),
            status: QuotaStatus::Missing,
            origin: QuotaOrigin::None,
            plan_type: None,
            fetched_at,
            snapshot_at: None,
            groups: Vec::new(),
            extra: None,
            error_message: Some(codex_signed_out_hint(locale).to_string()),
            cached: false,
        };
    }

    let codex_root = params
        .env
        .get_non_empty("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| params.env.home.join(".codex"));
    let has_codex_dir = codex_root.exists();
    SourceQuota {
        id: "codex".to_string(),
        name: "Codex".to_string(),
        status: if has_codex_dir {
            QuotaStatus::Error
        } else {
            QuotaStatus::Missing
        },
        origin: QuotaOrigin::None,
        plan_type: None,
        fetched_at,
        snapshot_at: None,
        groups: Vec::new(),
        extra: None,
        error_message: Some(if has_codex_dir {
            live_error.unwrap_or_else(|| codex_quota_unreadable(locale).to_string())
        } else {
            codex_missing_client_and_logs(locale).to_string()
        }),
        cached: false,
    }
}

pub async fn fetch_codex_quota(params: &CodexFetchParams<'_>) -> SourceQuota {
    fetch_codex_quota_with_live(params, None::<fn() -> std::future::Ready<CodexLiveOutcome>>).await
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use super::*;
    use crate::core::quota::cache::DEFAULT_QUOTA_CACHE_TTL_MS;

    #[test]
    fn parse_codex_rate_limits_result_normalizes_live_payload() {
        let result = json!({
            "ordinaryUsageAllowed": true,
            "rateLimits": {
                "limitId": "codex",
                "limitName": null,
                "primary": { "usedPercent": 12, "windowDurationMins": 300, "resetsAt": 1798204088 },
                "secondary": { "usedPercent": 100, "windowDurationMins": 10080, "resetsAt": 1798347716 },
                "credits": { "hasCredits": false, "unlimited": false, "balance": "0" },
                "planType": "plus"
            },
            "rateLimitsByLimitId": {
                "codex": {
                    "limitId": "codex",
                    "limitName": null,
                    "primary": { "usedPercent": 12, "windowDurationMins": 300, "resetsAt": 1798204088 },
                    "secondary": { "usedPercent": 100, "windowDurationMins": 10080, "resetsAt": 1798347716 },
                    "credits": { "hasCredits": false, "unlimited": false, "balance": "0" },
                    "planType": "plus"
                }
            },
            "rateLimitResetCredits": { "availableCount": 2, "credits": [] }
        });

        let quota = parse_codex_rate_limits_result(&result, "2026-12-26T08:00:00.000Z")
            .expect("parsed quota");
        assert_eq!(quota.id, "codex");
        assert_eq!(quota.status, QuotaStatus::Ready);
        assert_eq!(quota.origin, QuotaOrigin::Live);
        assert_eq!(quota.plan_type.as_deref(), Some("plus"));
        assert_eq!(quota.groups.len(), 1);
        assert_eq!(quota.groups[0].buckets.len(), 2);
        assert_eq!(
            quota.groups[0].buckets[0],
            QuotaBucket {
                id: "codex-primary".to_string(),
                label: "5 小时窗口".to_string(),
                window: QuotaWindow::FiveHour,
                window_minutes: Some(300),
                remaining_percent: 88.0,
                used_percent: 12.0,
                resets_at: epoch_secs_to_iso_utc(1_798_204_088.0),
                description: None,
            }
        );
        assert_eq!(quota.groups[0].buckets[1].remaining_percent, 0.0);
        assert_eq!(quota.groups[0].buckets[1].used_percent, 100.0);
        assert_eq!(
            quota.extra.as_ref().and_then(|e| e.reset_credits_available),
            Some(2)
        );
    }

    #[test]
    fn parse_codex_snapshot_lines_finds_latest_non_null_and_ignores_null_relays() {
        let lines = [
            json!({
                "type": "event_msg",
                "timestamp": "2026-12-23T07:05:54.720Z",
                "payload": {
                    "type": "token_count",
                    "rate_limits": {
                        "limit_id": "codex",
                        "primary": { "used_percent": 9, "window_minutes": 300, "resets_at": 1798027476 },
                        "secondary": { "used_percent": 65, "window_minutes": 10080, "resets_at": 1798347716 },
                        "plan_type": "plus"
                    }
                }
            })
            .to_string(),
            json!({
                "type": "event_msg",
                "timestamp": "2026-12-23T07:46:46.706Z",
                "payload": {
                    "type": "token_count",
                    "rate_limits": {
                        "limit_id": "codex",
                        "primary": { "used_percent": 91, "window_minutes": 300, "resets_at": 1798027476 },
                        "secondary": { "used_percent": 78, "window_minutes": 10080, "resets_at": 1798347716 },
                        "plan_type": "plus"
                    }
                }
            })
            .to_string(),
            json!({
                "type": "event_msg",
                "timestamp": "2026-12-23T07:46:47.179Z",
                "payload": {
                    "type": "token_count",
                    "rate_limits": { "limit_id": "codex", "primary": null, "secondary": null, "plan_type": null }
                }
            })
            .to_string(),
        ];

        let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
        let snapshot = parse_codex_snapshot_lines(&refs).expect("snapshot");
        assert_eq!(snapshot.timestamp, "2026-12-23T07:46:46.706Z");
        assert_eq!(snapshot.rate_limits["primary"]["used_percent"], 91);
        assert_eq!(snapshot.rate_limits["secondary"]["used_percent"], 78);
    }

    #[tokio::test]
    async fn fetch_codex_quota_respects_ttl_force_and_snapshot_fallback() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cache_path = dir.path().join("quota-cache.json");
        let fake_home = dir.path().join("home");
        let archived_dir = fake_home.join(".codex").join("archived_sessions");
        fs::create_dir_all(&archived_dir).expect("mkdir");
        fs::write(
            archived_dir.join("session-1.jsonl"),
            format!(
                "{}\n",
                json!({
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
        .expect("write snap");

        let env = QuotaEnv::for_test(fake_home, BTreeMap::new());
        let calls = Arc::new(AtomicUsize::new(0));
        let t0 = parse_timestamp_str("2026-12-26T08:00:00.000Z").expect("t0");

        let c1 = Arc::clone(&calls);
        let first = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(move || async move {
                c1.fetch_add(1, Ordering::SeqCst);
                CodexLiveOutcome {
                    ok: true,
                    result: Some(json!({
                        "rateLimits": {
                            "limitId": "codex",
                            "primary": { "usedPercent": 20, "windowDurationMins": 300, "resetsAt": 1798280000 },
                            "secondary": { "usedPercent": 55, "windowDurationMins": 10080, "resetsAt": 1798347716 },
                            "planType": "plus"
                        }
                    })),
                    auth_mode: "chatgpt".to_string(),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(first.origin, QuotaOrigin::Live);
        assert!(!first.cached);

        // Within TTL: served from cache without calling live query.
        let c2 = Arc::clone(&calls);
        let second = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0 + 60_000,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(move || async move {
                c2.fetch_add(1, Ordering::SeqCst);
                CodexLiveOutcome {
                    ok: false,
                    result: None,
                    auth_mode: "unknown".to_string(),
                    error_message: Some("should not run".to_string()),
                }
            }),
        )
        .await;
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert!(second.cached);
        assert_eq!(second.groups[0].buckets[0].remaining_percent, 80.0);

        // Forced refresh fails -> falls back to newer cached live result with warning.
        let c3 = Arc::clone(&calls);
        let third = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: true,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0 + DEFAULT_QUOTA_CACHE_TTL_MS + 10_000,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(move || async move {
                c3.fetch_add(1, Ordering::SeqCst);
                CodexLiveOutcome {
                    ok: false,
                    result: None,
                    auth_mode: "unknown".to_string(),
                    error_message: Some("网络不可用".to_string()),
                }
            }),
        )
        .await;
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        assert_eq!(third.origin, QuotaOrigin::Live);
        assert!(third.cached);
        assert!(third
            .error_message
            .as_deref()
            .unwrap_or("")
            .contains("网络不可用"));

        // Fresh cache with live error -> falls back to local archived_sessions snapshot.
        let fresh_cache = dir.path().join("quota-cache-2.json");
        let snap_fallback = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &env,
                cache_path: &fresh_cache,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(|| async {
                CodexLiveOutcome {
                    ok: false,
                    result: None,
                    auth_mode: "unknown".to_string(),
                    error_message: Some("未检测到 Codex".to_string()),
                }
            }),
        )
        .await;
        assert_eq!(snap_fallback.status, QuotaStatus::Ready);
        assert_eq!(snap_fallback.origin, QuotaOrigin::Snapshot);
        assert_eq!(snap_fallback.groups[0].buckets[0].remaining_percent, 70.0);
        assert_eq!(snap_fallback.groups[0].buckets[1].remaining_percent, 55.0);

        let direct_snap =
            read_codex_snapshot_quota(&env, "2026-12-26T08:00:00.000Z").expect("direct snap");
        assert_eq!(
            direct_snap.snapshot_at.as_deref(),
            Some("2026-12-25T07:00:00.000Z")
        );
    }

    #[tokio::test]
    async fn fetch_codex_quota_handles_api_key_and_signed_out_states() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cache_path = dir.path().join("quota-cache.json");
        let env = QuotaEnv::for_test(dir.path().join("home"), BTreeMap::new());
        let t0 = parse_timestamp_str("2026-12-26T08:00:00.000Z").expect("t0");

        let api_key = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(|| async {
                CodexLiveOutcome {
                    ok: true,
                    result: Some(json!({ "rateLimits": null })),
                    auth_mode: "apiKey".to_string(),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(api_key.status, QuotaStatus::Unsupported);
        assert_eq!(api_key.plan_type.as_deref(), Some("API Key"));
        assert!(api_key
            .error_message
            .as_deref()
            .unwrap_or("")
            .contains("API Key"));

        let signed_out = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(|| async {
                CodexLiveOutcome {
                    ok: false,
                    result: None,
                    auth_mode: "signedOut".to_string(),
                    error_message: Some("unauthorized".to_string()),
                }
            }),
        )
        .await;
        assert_eq!(signed_out.status, QuotaStatus::Missing);
        assert!(signed_out
            .error_message
            .as_deref()
            .unwrap_or("")
            .contains("尚未登录"));
    }

    fn has_han(s: &str) -> bool {
        s.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
    }

    #[tokio::test]
    async fn codex_english_locale_emits_english_without_han() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cache_path = dir.path().join("quota-cache.json");
        let fake_home = dir.path().join("home");
        let archived_dir = fake_home.join(".codex").join("archived_sessions");
        fs::create_dir_all(&archived_dir).expect("mkdir");
        fs::write(
            archived_dir.join("session-1.jsonl"),
            format!(
                "{}\n",
                json!({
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
        .expect("write snap");

        let env = QuotaEnv::for_test(fake_home, BTreeMap::new());
        let t0 = parse_timestamp_str("2026-12-26T08:00:00.000Z").expect("t0");

        let parsed = parse_codex_rate_limits_result_with_locale(
            &json!({
                "rateLimits": {
                    "limitId": "codex",
                    "primary": { "usedPercent": 12, "windowDurationMins": 300, "resetsAt": 1798204088 },
                    "secondary": { "usedPercent": 40, "windowDurationMins": 10080, "resetsAt": 1798347716 }
                }
            }),
            "2026-12-26T08:00:00.000Z",
            Locale::En,
        )
        .expect("en parse");
        assert_eq!(parsed.groups[0].name, "Codex Quota");
        assert_eq!(parsed.groups[0].buckets[0].label, "5-Hour Window");
        assert_eq!(parsed.groups[0].buckets[1].label, "7-Day Window");

        // Seed cache in Chinese, read fresh cache hit in English.
        let zh_live = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(|| async {
                CodexLiveOutcome {
                    ok: true,
                    result: Some(json!({
                        "rateLimits": {
                            "limitId": "codex",
                            "primary": { "usedPercent": 10, "windowDurationMins": 300 }
                        }
                    })),
                    auth_mode: "chatgpt".to_string(),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(zh_live.groups[0].name, "Codex 配额");

        let en_hit = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0 + 1_000,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::En,
            },
            None::<fn() -> std::future::Ready<CodexLiveOutcome>>,
        )
        .await;
        assert!(en_hit.cached);
        assert_eq!(en_hit.groups[0].name, "Codex Quota");
        assert_eq!(en_hit.groups[0].buckets[0].label, "5-Hour Window");

        // Snapshot fallback in English.
        let snap_cache = dir.path().join("snap-cache.json");
        let snap_en = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &env,
                cache_path: &snap_cache,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::En,
            },
            Some(|| async {
                CodexLiveOutcome {
                    ok: false,
                    result: None,
                    auth_mode: "unknown".to_string(),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(snap_en.origin, QuotaOrigin::Snapshot);
        assert_eq!(snap_en.groups[0].name, "Codex Quota");
        assert_eq!(snap_en.groups[0].buckets[0].label, "5-Hour Window");
        assert_eq!(snap_en.groups[0].buckets[1].label, "7-Day Window");
        let snap_msg = snap_en.error_message.as_deref().unwrap_or("");
        assert!(snap_msg.contains("(fell back to local session snapshot)"));
        assert!(!has_han(snap_msg));

        // API Key mode in English.
        let empty_home = dir.path().join("empty-home");
        let empty_env = QuotaEnv::for_test(empty_home, BTreeMap::new());
        let empty_cache = dir.path().join("empty-cache.json");
        let api_key = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &empty_env,
                cache_path: &empty_cache,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::En,
            },
            Some(|| async {
                CodexLiveOutcome {
                    ok: true,
                    result: Some(json!({ "rateLimits": null })),
                    auth_mode: "apiKey".to_string(),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(api_key.status, QuotaStatus::Unsupported);
        assert!(!has_han(api_key.error_message.as_deref().unwrap_or("")));

        // Signed out mode in English.
        let signed_out = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &empty_env,
                cache_path: &empty_cache,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::En,
            },
            Some(|| async {
                CodexLiveOutcome {
                    ok: false,
                    result: None,
                    auth_mode: "signedOut".to_string(),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(signed_out.status, QuotaStatus::Missing);
        assert!(!has_han(signed_out.error_message.as_deref().unwrap_or("")));

        // Missing client and logs in English.
        let missing = fetch_codex_quota_with_live(
            &CodexFetchParams {
                force: false,
                env: &empty_env,
                cache_path: &empty_cache,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: CODEX_TIMEOUT_MS,
                locale: Locale::En,
            },
            Some(|| async {
                CodexLiveOutcome {
                    ok: false,
                    result: None,
                    auth_mode: "unknown".to_string(),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(missing.status, QuotaStatus::Missing);
        assert!(!has_han(missing.error_message.as_deref().unwrap_or("")));
    }
}
