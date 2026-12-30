use std::future::Future;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use tokio::io::AsyncReadExt;

use crate::core::i18n::{
    agy_cli_not_found, agy_cli_not_found_hint, agy_default_group_name, agy_invalid_format,
    agy_no_buckets, agy_no_data, agy_not_logged_in, agy_query_failed,
    agy_query_failed_check_network, agy_session_expired, agy_timeout, agy_window_label,
    localize_source_quota, quota_window_generic_label, Locale,
};
use crate::core::quota::cache::{
    fallback_with_cache_locale, is_cache_fresh, load_quota_cache, persist_source_to_cache,
};
use crate::core::quota::discover::{
    build_cli_command, find_agy_binary, terminate_process_tree, QuotaEnv,
};
use crate::core::quota::types::{
    json_f64, round_percent, QuotaBucket, QuotaGroup, QuotaOrigin, QuotaStatus, QuotaWindow,
    SourceQuota,
};
use crate::core::time_util::{epoch_ms_to_iso_utc, parse_timestamp_str};

pub const AGY_TIMEOUT_MS: u64 = 28_000;
const MAX_AGY_STDOUT_BYTES: usize = 2 * 1024 * 1024;
const MAX_AGY_STDERR_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone)]
pub struct AgyLiveOutcome {
    pub ok: bool,
    pub stdout: Option<String>,
    pub error_message: Option<String>,
}

fn is_auth_error_detail(detail: &str) -> bool {
    let lower = detail.to_ascii_lowercase();
    lower.contains("login")
        || lower.contains("sign in")
        || lower.contains("auth")
        || lower.contains("unauthenticated")
        || lower.contains("credential")
}

fn clean_agy_group_subtitle(description: Option<&str>) -> Option<String> {
    let trimmed = description?.trim();
    if trimmed.is_empty() {
        return None;
    }
    const PREFIX: &str = "models within this group:";
    let cleaned = if trimmed
        .get(..PREFIX.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(PREFIX))
    {
        trimmed.get(PREFIX.len()..).unwrap_or("").trim()
    } else {
        trimmed
    };
    (!cleaned.is_empty()).then(|| cleaned.to_string())
}

fn first_non_empty_text<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> &'a str {
    let extract = |v: Option<&'a Value>| {
        v.and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    extract(a).or_else(|| extract(b)).unwrap_or("")
}

fn normalize_agy_window(window_name: Option<&str>) -> QuotaWindow {
    match window_name {
        Some("5h") => QuotaWindow::FiveHour,
        Some("weekly") => QuotaWindow::Weekly,
        _ => QuotaWindow::Other,
    }
}

fn normalize_agy_bucket_label(bucket: &serde_json::Map<String, Value>, locale: Locale) -> String {
    if let Some(lbl) = bucket
        .get("window")
        .and_then(Value::as_str)
        .and_then(|w| agy_window_label(w, locale))
    {
        return lbl.to_string();
    }
    if let Some(name) = bucket
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return name.to_string();
    }
    bucket
        .get("id")
        .and_then(|v| match v {
            Value::String(s) if !s.is_empty() => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
        .unwrap_or_else(|| quota_window_generic_label(locale).to_string())
}

fn slugify_group_id(name: &str) -> String {
    let mut out = String::new();
    let mut in_space = false;
    for ch in name.chars() {
        if ch.is_whitespace() {
            if !in_space {
                out.push('-');
                in_space = true;
            }
        } else {
            in_space = false;
            for lower in ch.to_lowercase() {
                out.push(lower);
            }
        }
    }
    out
}

pub fn parse_json_from_mixed_output(raw_text: &str) -> Option<Value> {
    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        return Some(v);
    }
    let start = trimmed.find('{')?;
    let end = trimmed.rfind('}')?;
    if end > start {
        serde_json::from_str::<Value>(&trimmed[start..=end]).ok()
    } else {
        None
    }
}

/// Parse the JSON output from `agy usage --json` in the given `Locale`.
pub fn parse_antigravity_usage_json_with_locale(
    raw_text: &str,
    fetched_at: &str,
    locale: Locale,
) -> Result<SourceQuota, String> {
    let Some(parsed) = parse_json_from_mixed_output(raw_text) else {
        return Err(agy_invalid_format(locale).to_string());
    };
    let Some(obj) = parsed.as_object() else {
        return Err(agy_invalid_format(locale).to_string());
    };

    if let Some(status) = obj
        .get("status")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        if status != "SUCCESS" {
            let detail = first_non_empty_text(obj.get("error"), obj.get("response"));
            if is_auth_error_detail(detail) {
                return Err(agy_not_logged_in(locale).to_string());
            }
            return Err(if detail.is_empty() {
                agy_query_failed(locale).to_string()
            } else {
                detail.to_string()
            });
        }
    }

    let data = obj
        .get("command")
        .and_then(Value::as_object)
        .and_then(|c| c.get("data"))
        .and_then(Value::as_object);
    let raw_groups = data
        .and_then(|d| d.get("groups"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut groups = Vec::new();
    for group_val in raw_groups {
        let Some(group) = group_val.as_object() else {
            continue;
        };
        let group_name_opt = group
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty());
        let raw_buckets = group
            .get("buckets")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let mut buckets = Vec::new();

        for bucket_val in raw_buckets {
            let Some(bucket) = bucket_val.as_object() else {
                continue;
            };
            let Some(frac_val) = bucket.get("remaining_fraction") else {
                continue;
            };
            let frac = if frac_val.is_null() {
                0.0
            } else if let Some(n) = json_f64(Some(frac_val)) {
                n
            } else {
                continue;
            };
            let remaining_percent = round_percent(frac * 100.0);
            let used_percent = round_percent(100.0 - remaining_percent);

            let resets_at = bucket
                .get("reset_time")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .and_then(parse_timestamp_str)
                .and_then(epoch_ms_to_iso_utc);

            let window_str = bucket.get("window").and_then(Value::as_str);
            let window = normalize_agy_window(window_str);
            let window_minutes = match window_str {
                Some("5h") => Some(300),
                Some("weekly") => Some(10_080),
                _ => None,
            };

            let bucket_id = bucket
                .get("id")
                .and_then(|v| match v {
                    Value::String(s) if !s.is_empty() => Some(s.clone()),
                    Value::Number(n) => Some(n.to_string()),
                    _ => None,
                })
                .unwrap_or_else(|| {
                    format!("{}-{}", group_name_opt.unwrap_or("group"), buckets.len())
                });

            buckets.push(QuotaBucket {
                id: bucket_id,
                label: normalize_agy_bucket_label(bucket, locale),
                window,
                window_minutes,
                remaining_percent,
                used_percent,
                resets_at,
                description: bucket
                    .get("description")
                    .and_then(Value::as_str)
                    .map(ToString::to_string),
            });
        }

        // Stable sort: 5h before weekly before other.
        buckets.sort_by_key(|b| b.window.sort_rank());

        if !buckets.is_empty() {
            let fallback_id_source = format!("group-{}", groups.len());
            let id_source = group_name_opt.unwrap_or(&fallback_id_source);
            groups.push(QuotaGroup {
                id: slugify_group_id(id_source),
                name: group_name_opt
                    .unwrap_or_else(|| agy_default_group_name(locale))
                    .to_string(),
                subtitle: clean_agy_group_subtitle(
                    group.get("description").and_then(Value::as_str),
                ),
                buckets,
            });
        }
    }

    if groups.is_empty() {
        let summary_text =
            first_non_empty_text(data.and_then(|d| d.get("description")), obj.get("response"));
        return Err(if summary_text.is_empty() {
            agy_no_buckets(locale).to_string()
        } else {
            summary_text.to_string()
        });
    }

    Ok(SourceQuota {
        id: "antigravity".to_string(),
        name: "Antigravity".to_string(),
        status: QuotaStatus::Ready,
        origin: QuotaOrigin::Live,
        plan_type: None,
        fetched_at: fetched_at.to_string(),
        snapshot_at: None,
        groups,
        extra: None,
        error_message: None,
        cached: false,
    })
}

/// Parse the JSON output from `agy usage --json` (defaults to Chinese).
pub fn parse_antigravity_usage_json(
    raw_text: &str,
    fetched_at: &str,
) -> Result<SourceQuota, String> {
    parse_antigravity_usage_json_with_locale(raw_text, fetched_at, Locale::Zh)
}

async fn read_pipe_bounded<R: tokio::io::AsyncRead + Unpin>(
    pipe: Option<R>,
    max_bytes: usize,
) -> (Vec<u8>, bool) {
    let Some(mut reader) = pipe else {
        return (Vec::new(), false);
    };
    let mut out = Vec::new();
    let mut overflow = false;
    let mut buf = [0u8; 4096];
    while let Ok(n) = reader.read(&mut buf).await {
        if n == 0 {
            break;
        }
        if out.len() < max_bytes {
            let take = n.min(max_bytes - out.len());
            out.extend_from_slice(&buf[..take]);
            if take < n {
                overflow = true;
            }
        } else {
            overflow = true;
        }
    }
    (out, overflow)
}

pub async fn query_agy_cli_with_locale(
    agy_bin: &Path,
    env: &QuotaEnv,
    timeout_ms: u64,
    locale: Locale,
) -> AgyLiveOutcome {
    let mut cmd = build_cli_command(agy_bin, &["usage", "--json"], env);
    cmd.stdin(Stdio::null());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            let detail = err.to_string();
            return AgyLiveOutcome {
                ok: false,
                stdout: None,
                error_message: Some(if is_auth_error_detail(&detail) {
                    agy_session_expired(locale).to_string()
                } else {
                    agy_query_failed_check_network(locale).to_string()
                }),
            };
        }
    };

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let wait_future = async {
        let ((stdout_bytes, _), (stderr_bytes, _), status_res) = tokio::join!(
            read_pipe_bounded(stdout_pipe, MAX_AGY_STDOUT_BYTES),
            read_pipe_bounded(stderr_pipe, MAX_AGY_STDERR_BYTES),
            child.wait()
        );
        (stdout_bytes, stderr_bytes, status_res)
    };

    match tokio::time::timeout(Duration::from_millis(timeout_ms), wait_future).await {
        Err(_) => {
            let _ = terminate_process_tree(&mut child).await;
            AgyLiveOutcome {
                ok: false,
                stdout: None,
                error_message: Some(agy_timeout(locale).to_string()),
            }
        }
        Ok((stdout_bytes, stderr_bytes, status_res)) => {
            let out = String::from_utf8_lossy(&stdout_bytes).trim().to_string();
            if !out.is_empty() {
                return AgyLiveOutcome {
                    ok: true,
                    stdout: Some(out),
                    error_message: None,
                };
            }
            let failed = match status_res {
                Ok(status) => !status.success(),
                Err(_) => true,
            };
            if failed {
                let detail = String::from_utf8_lossy(&stderr_bytes).trim().to_string();
                return AgyLiveOutcome {
                    ok: false,
                    stdout: None,
                    error_message: Some(if is_auth_error_detail(&detail) {
                        agy_session_expired(locale).to_string()
                    } else {
                        agy_query_failed_check_network(locale).to_string()
                    }),
                };
            }
            AgyLiveOutcome {
                ok: false,
                stdout: None,
                error_message: Some(agy_no_data(locale).to_string()),
            }
        }
    }
}

pub async fn query_agy_cli(agy_bin: &Path, env: &QuotaEnv, timeout_ms: u64) -> AgyLiveOutcome {
    query_agy_cli_with_locale(agy_bin, env, timeout_ms, Locale::Zh).await
}

pub struct AgyFetchParams<'a> {
    pub force: bool,
    pub env: &'a QuotaEnv,
    pub cache_path: &'a Path,
    pub ttl_ms: i64,
    pub now_ms: i64,
    pub timeout_ms: u64,
    pub locale: Locale,
}

pub async fn fetch_antigravity_quota_with_live<F, Fut>(
    params: &AgyFetchParams<'_>,
    query_live: Option<F>,
) -> SourceQuota
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = AgyLiveOutcome>,
{
    let cache = load_quota_cache(params.cache_path);
    let cached_entry = cache.sources.get("antigravity");

    if !params.force && is_cache_fresh(cached_entry, params.ttl_ms, params.now_ms) {
        if let Some(mut hit) = cached_entry.cloned() {
            localize_source_quota(&mut hit, params.locale);
            hit.cached = true;
            return hit;
        }
    }

    let fetched_at =
        epoch_ms_to_iso_utc(params.now_ms).unwrap_or_else(crate::core::time_util::now_iso_utc);

    let outcome = if let Some(custom_fn) = query_live {
        custom_fn().await
    } else if let Some(agy_bin) = find_agy_binary(params.env) {
        query_agy_cli_with_locale(&agy_bin, params.env, params.timeout_ms, params.locale).await
    } else {
        if let Some(fb) = fallback_with_cache_locale(
            cached_entry,
            Some(agy_cli_not_found(params.locale)),
            params.locale,
        ) {
            return fb;
        }
        return SourceQuota {
            id: "antigravity".to_string(),
            name: "Antigravity".to_string(),
            status: QuotaStatus::Missing,
            origin: QuotaOrigin::None,
            plan_type: None,
            fetched_at,
            snapshot_at: None,
            groups: Vec::new(),
            extra: None,
            error_message: Some(agy_cli_not_found_hint(params.locale).to_string()),
            cached: false,
        };
    };

    if outcome.ok {
        match parse_antigravity_usage_json_with_locale(
            outcome.stdout.as_deref().unwrap_or(""),
            &fetched_at,
            params.locale,
        ) {
            Ok(quota) => {
                persist_source_to_cache(params.cache_path, "antigravity", &quota).await;
                return quota;
            }
            Err(err_msg) => {
                if let Some(fb) =
                    fallback_with_cache_locale(cached_entry, Some(&err_msg), params.locale)
                {
                    return fb;
                }
                return SourceQuota {
                    id: "antigravity".to_string(),
                    name: "Antigravity".to_string(),
                    status: QuotaStatus::Error,
                    origin: QuotaOrigin::None,
                    plan_type: None,
                    fetched_at,
                    snapshot_at: None,
                    groups: Vec::new(),
                    extra: None,
                    error_message: Some(err_msg),
                    cached: false,
                };
            }
        }
    }

    let error_message = outcome
        .error_message
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| agy_query_failed(params.locale).to_string());
    if let Some(fb) = fallback_with_cache_locale(cached_entry, Some(&error_message), params.locale)
    {
        return fb;
    }

    SourceQuota {
        id: "antigravity".to_string(),
        name: "Antigravity".to_string(),
        status: QuotaStatus::Error,
        origin: QuotaOrigin::None,
        plan_type: None,
        fetched_at,
        snapshot_at: None,
        groups: Vec::new(),
        extra: None,
        error_message: Some(error_message),
        cached: false,
    }
}

pub async fn fetch_antigravity_quota(params: &AgyFetchParams<'_>) -> SourceQuota {
    fetch_antigravity_quota_with_live(params, None::<fn() -> std::future::Ready<AgyLiveOutcome>>)
        .await
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::json;

    use super::*;
    use crate::core::quota::cache::{
        load_quota_cache, read_cached_quotas_at, save_quota_cache_atomic,
        DEFAULT_QUOTA_CACHE_TTL_MS,
    };

    #[test]
    fn parse_antigravity_usage_json_parses_groups_and_sorts_5h_before_weekly() {
        let payload = json!({
            "status": "SUCCESS",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "description": "Models within this group: Gemini Neon, Gemini Carbon",
                            "buckets": [
                                {
                                    "id": "gemini-weekly",
                                    "name": "Weekly Limit Remaining",
                                    "window": "weekly",
                                    "remaining_fraction": 0.73697,
                                    "reset_time": "2026-12-28T01:41:00Z"
                                },
                                {
                                    "id": "gemini-5h",
                                    "name": "Five Hour Limit Remaining",
                                    "window": "5h",
                                    "remaining_fraction": 0.74324,
                                    "reset_time": "2026-12-25T10:54:14Z"
                                }
                            ]
                        },
                        {
                            "name": "Claude and GPT models",
                            "description": "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
                            "buckets": [
                                {
                                    "id": "3p-5h",
                                    "name": "Five Hour Limit Remaining",
                                    "window": "5h",
                                    "remaining_fraction": 1
                                }
                            ]
                        }
                    ]
                }
            }
        })
        .to_string();

        let parsed = parse_antigravity_usage_json(
            &format!("[info] checking usage...\n{payload}\n"),
            "2026-12-26T08:00:00.000Z",
        )
        .expect("parsed ok");
        assert_eq!(parsed.groups.len(), 2);
        assert_eq!(
            parsed.groups[0].subtitle.as_deref(),
            Some("Gemini Neon, Gemini Carbon")
        );
        assert_eq!(parsed.groups[0].buckets[0].window, QuotaWindow::FiveHour);
        assert_eq!(parsed.groups[0].buckets[0].remaining_percent, 74.3);
        assert_eq!(parsed.groups[0].buckets[1].window, QuotaWindow::Weekly);
        assert_eq!(parsed.groups[0].buckets[1].remaining_percent, 73.7);
        assert_eq!(parsed.groups[1].buckets[0].resets_at, None);

        let auth_err = parse_antigravity_usage_json(
            &json!({ "status": "ERROR", "error": "Unauthenticated: please sign in" }).to_string(),
            "2026-12-26T08:00:00.000Z",
        )
        .expect_err("auth err");
        assert!(auth_err.contains("agy login"));
    }

    #[tokio::test]
    async fn fetch_antigravity_quota_caches_and_serves_stale_on_transient_failure() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cache_path = dir.path().join("quota-cache.json");
        let env = QuotaEnv::for_test(dir.path().join("home"), BTreeMap::new());
        let t0 = parse_timestamp_str("2026-12-26T08:00:00.000Z").expect("t0");

        let first = fetch_antigravity_quota_with_live(
            &AgyFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: AGY_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(|| async {
                AgyLiveOutcome {
                    ok: true,
                    stdout: Some(
                        json!({
                            "status": "SUCCESS",
                            "command": {
                                "name": "usage",
                                "data": {
                                    "groups": [{
                                        "name": "Gemini Models",
                                        "buckets": [{ "id": "g-5h", "window": "5h", "remaining_fraction": 0.85 }]
                                    }]
                                }
                            }
                        })
                        .to_string(),
                    ),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(first.status, QuotaStatus::Ready);
        assert_eq!(first.groups[0].buckets[0].remaining_percent, 85.0);

        let cached_snapshot = read_cached_quotas_at(&cache_path);
        assert_eq!(
            cached_snapshot.sources["antigravity"].groups[0].buckets[0].remaining_percent,
            85.0
        );

        let on_error = fetch_antigravity_quota_with_live(
            &AgyFetchParams {
                force: true,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0 + 10_000,
                timeout_ms: AGY_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(|| async {
                AgyLiveOutcome {
                    ok: false,
                    stdout: None,
                    error_message: Some("超时".to_string()),
                }
            }),
        )
        .await;
        assert_eq!(on_error.status, QuotaStatus::Ready);
        assert!(on_error.cached);
        assert!(on_error
            .error_message
            .as_deref()
            .unwrap_or("")
            .contains("超时"));

        let mut loaded = load_quota_cache(&cache_path);
        save_quota_cache_atomic(&cache_path, &mut loaded).expect("save");
        assert_eq!(
            load_quota_cache(&cache_path).sources["antigravity"].status,
            QuotaStatus::Ready
        );
    }

    #[test]
    fn clean_agy_group_subtitle_handles_multibyte_utf8_without_panic() {
        let zh = "本模型组包含以下模型：Gemini Neon, Gemini Carbon";
        assert_eq!(clean_agy_group_subtitle(Some(zh)), Some(zh.to_string()));
        assert_eq!(
            clean_agy_group_subtitle(Some("MODELS WITHIN THIS GROUP: 智谱与深求")),
            Some("智谱与深求".to_string())
        );
    }

    fn has_han(s: &str) -> bool {
        s.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
    }

    #[tokio::test]
    async fn antigravity_english_locale_emits_english_without_han() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cache_path = dir.path().join("quota-cache.json");
        let env = QuotaEnv::for_test(dir.path().join("home"), BTreeMap::new());
        let t0 = parse_timestamp_str("2026-12-26T08:00:00.000Z").expect("t0");

        let parsed = parse_antigravity_usage_json_with_locale(
            &json!({
                "status": "SUCCESS",
                "command": {
                    "data": {
                        "groups": [{
                            "buckets": [
                                { "id": "b1", "window": "5h", "remaining_fraction": 0.5 },
                                { "id": "b2", "window": "weekly", "remaining_fraction": 0.8 }
                            ]
                        }]
                    }
                }
            })
            .to_string(),
            "2026-12-26T08:00:00.000Z",
            Locale::En,
        )
        .expect("en parse");
        assert_eq!(parsed.groups[0].name, "Model Group");
        assert_eq!(parsed.groups[0].buckets[0].label, "5-hour window");
        assert_eq!(parsed.groups[0].buckets[1].label, "Weekly window");

        let auth_err = parse_antigravity_usage_json_with_locale(
            &json!({ "status": "ERROR", "error": "Unauthenticated: please sign in" }).to_string(),
            "2026-12-26T08:00:00.000Z",
            Locale::En,
        )
        .expect_err("auth err");
        assert!(auth_err.contains("agy login"));
        assert!(!has_han(&auth_err));

        // Seed Chinese cache entry, then read fresh cache hit in English.
        let zh_entry = fetch_antigravity_quota_with_live(
            &AgyFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: AGY_TIMEOUT_MS,
                locale: Locale::Zh,
            },
            Some(|| async {
                AgyLiveOutcome {
                    ok: true,
                    stdout: Some(
                        json!({
                            "status": "SUCCESS",
                            "command": {
                                "data": {
                                    "groups": [{
                                        "buckets": [{ "id": "g-5h", "window": "5h", "remaining_fraction": 0.7 }]
                                    }]
                                }
                            }
                        })
                        .to_string(),
                    ),
                    error_message: None,
                }
            }),
        )
        .await;
        assert_eq!(zh_entry.groups[0].name, "模型组");

        let en_hit = fetch_antigravity_quota_with_live(
            &AgyFetchParams {
                force: false,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0 + 1_000,
                timeout_ms: AGY_TIMEOUT_MS,
                locale: Locale::En,
            },
            None::<fn() -> std::future::Ready<AgyLiveOutcome>>,
        )
        .await;
        assert!(en_hit.cached);
        assert_eq!(en_hit.groups[0].name, "Model Group");
        assert_eq!(en_hit.groups[0].buckets[0].label, "5-hour window");

        let en_err_fallback = fetch_antigravity_quota_with_live(
            &AgyFetchParams {
                force: true,
                env: &env,
                cache_path: &cache_path,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0 + 2_000,
                timeout_ms: AGY_TIMEOUT_MS,
                locale: Locale::En,
            },
            Some(|| async {
                AgyLiveOutcome {
                    ok: false,
                    stdout: None,
                    error_message: None,
                }
            }),
        )
        .await;
        let msg = en_err_fallback.error_message.as_deref().unwrap_or("");
        assert!(msg.contains("Showing cached data") || msg.contains("showing cached data"));
        assert!(!has_han(msg));

        let missing_cache = dir.path().join("empty-cache.json");
        let missing_env = QuotaEnv::for_test(
            dir.path().join("empty-home"),
            BTreeMap::from([("PATH".to_string(), String::new())]),
        );
        let missing = fetch_antigravity_quota_with_live(
            &AgyFetchParams {
                force: false,
                env: &missing_env,
                cache_path: &missing_cache,
                ttl_ms: DEFAULT_QUOTA_CACHE_TTL_MS,
                now_ms: t0,
                timeout_ms: AGY_TIMEOUT_MS,
                locale: Locale::En,
            },
            None::<fn() -> std::future::Ready<AgyLiveOutcome>>,
        )
        .await;
        assert_eq!(missing.status, QuotaStatus::Missing);
        assert!(!has_han(missing.error_message.as_deref().unwrap_or("")));
    }
}
