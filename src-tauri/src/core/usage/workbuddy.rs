use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::core::ledger::{add_day_model, has_day_data, sync_file_source, FileSourceLedger};
use crate::core::time_util::{local_day, local_hour, parse_epoch_ms_value};
use crate::core::types::{DayModels, ProductStatus, TokenCounts};
use crate::core::usage::collect::{collect_files, has_file_suffix};
use crate::core::usage::{
    json_truthy_id, json_u64, publish_product, read_lossy_utf8, split_inclusive_input, ScanOptions,
    SourceScanResult,
};

pub const WORKBUDDY_PARSER_VERSION: u32 = 1;

fn workbuddy_model(provider: &Map<String, Value>) -> String {
    let raw_str = json_truthy_id(provider.get("model"))
        .or_else(|| json_truthy_id(provider.get("requestModelId")))
        .unwrap_or_default();
    let raw = raw_str.trim();
    if raw.is_empty() {
        return "unknown".to_string();
    }
    if let Some(colon) = raw.find(':') {
        if colon > 0 && raw[..colon].starts_with("custom-") {
            let id = raw[colon + 1..].trim();
            if !id.is_empty() {
                return id.to_string();
            }
        }
    }
    raw.to_string()
}

fn workbuddy_counts(record: &Map<String, Value>) -> Option<(&Map<String, Value>, TokenCounts)> {
    if record.get("role").and_then(Value::as_str) == Some("user") {
        return None;
    }
    let provider = record.get("providerData").and_then(Value::as_object)?;

    if let Some(raw) = provider.get("rawUsage").and_then(Value::as_object) {
        let prompt_details_cached = raw
            .get("prompt_tokens_details")
            .and_then(Value::as_object)
            .and_then(|d| d.get("cached_tokens"));
        let cache_read = json_u64(raw.get("prompt_cache_hit_tokens"))
            .max(json_u64(raw.get("cache_read_input_tokens")))
            .max(json_u64(raw.get("cached_tokens")))
            .max(json_u64(prompt_details_cached));
        let cache_write = json_u64(raw.get("cache_creation_input_tokens"))
            .max(json_u64(raw.get("prompt_cache_write_tokens")));
        let (fresh_input, cr, cw) =
            split_inclusive_input(json_u64(raw.get("prompt_tokens")), cache_read, cache_write);
        return Some((
            provider,
            TokenCounts::new(
                fresh_input,
                cr,
                cw,
                json_u64(raw.get("completion_tokens")),
                1,
            ),
        ));
    }

    if record.get("type").and_then(Value::as_str) != Some("message")
        || record.get("role").and_then(Value::as_str) != Some("assistant")
    {
        return None;
    }
    let usage = provider.get("usage").and_then(Value::as_object)?;
    let cache_read = usage
        .get("inputTokensDetails")
        .and_then(Value::as_array)
        .map(|items| {
            items.iter().fold(0u64, |sum, item| {
                let cached = item.as_object().and_then(|m| m.get("cached_tokens"));
                sum.saturating_add(json_u64(cached))
            })
        })
        .unwrap_or(0);
    let (fresh_input, cr, cw) =
        split_inclusive_input(json_u64(usage.get("inputTokens")), cache_read, 0);
    Some((
        provider,
        TokenCounts::new(fresh_input, cr, cw, json_u64(usage.get("outputTokens")), 1),
    ))
}

struct WorkbuddyCandidate {
    day: String,
    hour: Option<u8>,
    model: String,
    counts: TokenCounts,
}

pub fn parse_workbuddy_lines<'a>(
    lines: impl IntoIterator<Item = &'a str>,
    range_end: &str,
) -> DayModels {
    let mut seen: BTreeMap<String, WorkbuddyCandidate> = BTreeMap::new();

    for line in lines {
        if !line.contains("\"providerData\"") {
            continue;
        }
        let Ok(record) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let Some(obj) = record.as_object() else {
            continue;
        };
        let Some((provider, counts)) = workbuddy_counts(obj) else {
            continue;
        };
        if counts.total_tokens() == 0 {
            continue;
        }
        let Some(id) = json_truthy_id(obj.get("id")) else {
            continue;
        };
        let Some(timestamp_ms) = parse_epoch_ms_value(obj.get("timestamp")) else {
            continue;
        };
        let Some(day) = local_day(timestamp_ms) else {
            continue;
        };
        if day.as_str() > range_end {
            continue;
        }

        let candidate = WorkbuddyCandidate {
            day,
            hour: local_hour(timestamp_ms),
            model: workbuddy_model(provider),
            counts,
        };

        let replace = match seen.get(&id) {
            None => true,
            Some(existing) => candidate.counts.total_tokens() > existing.counts.total_tokens(),
        };
        if replace {
            seen.insert(id, candidate);
        }
    }

    let mut days = DayModels::new();
    for item in seen.into_values() {
        add_day_model(&mut days, &item.day, &item.model, item.counts, item.hour);
    }
    days
}

fn workbuddy_project_roots(options: &ScanOptions) -> Vec<PathBuf> {
    if let Some(override_dir) = options.workbuddy_config_dir.as_ref() {
        let trimmed = override_dir.to_string_lossy().trim().to_string();
        if !trimmed.is_empty() {
            return vec![PathBuf::from(trimmed).join("projects")];
        }
    }
    vec![
        options.home.join(".workbuddy").join("projects"),
        options.home.join(".workbuddy-ai").join("projects"),
    ]
}

pub fn scan_workbuddy(
    source_ledger: &mut FileSourceLedger,
    options: &ScanOptions,
    range_end: &str,
) -> SourceScanResult {
    let roots = workbuddy_project_roots(options);
    let collected = collect_files(&roots, |p| has_file_suffix(p, ".jsonl"), false);

    let synced = sync_file_source(
        source_ledger,
        WORKBUDDY_PARSER_VERSION,
        &collected.files,
        |full_path: &Path, _key: &str, _meta| {
            let content = read_lossy_utf8(full_path)?;
            Some(parse_workbuddy_lines(content.split('\n'), range_end))
        },
    );

    let has_data = has_day_data(&synced.days);
    SourceScanResult {
        changed: synced.changed,
        product: publish_product(
            "workbuddy",
            "WorkBuddy",
            if collected.any_root_exists || has_data {
                ProductStatus::Ready
            } else {
                ProductStatus::Missing
            },
            collected.any_root_exists,
            None,
            synced.days,
        ),
    }
}

#[cfg(test)]
mod tests {
    use chrono::{Local, TimeZone};

    use super::*;

    #[test]
    fn parse_workbuddy_lines_counts_messages_and_function_calls_and_ignores_credit() {
        let stamp = Local
            .with_ymd_and_hms(2026, 12, 9, 16, 8, 0)
            .earliest()
            .expect("local ts")
            .timestamp_millis();

        let lines = [
            serde_json::json!({
                "id": "u1",
                "timestamp": stamp,
                "type": "message",
                "role": "user",
                "providerData": { "rawUsage": { "prompt_tokens": 999, "completion_tokens": 1 } }
            })
            .to_string(),
            serde_json::json!({
                "id": "c0",
                "timestamp": stamp,
                "type": "function_call",
                "providerData": { "model": "glm-test" }
            })
            .to_string(),
            serde_json::json!({
                "id": "a1",
                "timestamp": stamp,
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
                "timestamp": stamp,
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

        let days = parse_workbuddy_lines(lines.iter().map(String::as_str), "2026-12-09");
        let hour = local_hour(stamp).expect("hour").to_string();

        let glm = &days["2026-12-09"]["glm-test"];
        assert_eq!(glm.fresh_input, 200);
        assert_eq!(glm.cache_read, 1000);
        assert_eq!(glm.cache_write, 0);
        assert_eq!(glm.output, 34);
        assert_eq!(glm.requests, 1);
        assert_eq!(glm.hours.as_ref().expect("h")[&hour].fresh_input, 200);

        let ds = &days["2026-12-09"]["deepseek-v4"];
        assert_eq!(ds.fresh_input, 50);
        assert_eq!(ds.cache_read, 900);
        assert_eq!(ds.cache_write, 50);
        assert_eq!(ds.output, 20);
        assert_eq!(ds.requests, 1);
        assert!(!days["2026-12-09"].contains_key("u1"));
    }
}
