use std::path::Path;

use serde_json::{Map, Value};

use crate::core::ledger::{add_day_model, has_day_data, sync_file_source, FileSourceLedger};
use crate::core::time_util::{local_day, local_hour, parse_timestamp_str};
use crate::core::types::{DayModels, ProductStatus};
use crate::core::usage::collect::{collect_files, has_file_suffix};
use crate::core::usage::{
    first_non_null, json_non_empty_str, json_u64, publish_product, read_lossy_utf8,
    split_inclusive_input, ScanOptions, SourceScanResult,
};

pub const CODEX_PARSER_VERSION: u32 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CodexUsage {
    pub input: u64,
    pub cached: u64,
    pub cache_write: u64,
    pub output: u64,
}

pub fn normalize_codex(raw: Option<&Value>) -> Option<CodexUsage> {
    let obj: &Map<String, Value> = raw?.as_object()?;
    let input = json_u64(first_non_null(
        obj,
        &["input_tokens", "prompt_tokens", "input"],
    ));
    let cached = json_u64(first_non_null(
        obj,
        &[
            "cached_input_tokens",
            "cache_read_input_tokens",
            "cached_tokens",
        ],
    ))
    .min(input);
    let cache_write = json_u64(first_non_null(
        obj,
        &["cache_write_input_tokens", "cache_creation_input_tokens"],
    ))
    .min(input.saturating_sub(cached));
    let output = json_u64(first_non_null(
        obj,
        &["output_tokens", "completion_tokens", "output"],
    ));

    if input == 0 && output == 0 {
        return None;
    }

    Some(CodexUsage {
        input,
        cached,
        cache_write,
        output,
    })
}

fn is_monotonic_advance(previous: CodexUsage, current: CodexUsage) -> bool {
    current.input >= previous.input
        && current.cached >= previous.cached
        && current.cache_write >= previous.cache_write
        && current.output >= previous.output
}

fn subtract_usage(current: CodexUsage, previous: CodexUsage) -> CodexUsage {
    CodexUsage {
        input: current.input.saturating_sub(previous.input),
        cached: current.cached.saturating_sub(previous.cached),
        cache_write: current.cache_write.saturating_sub(previous.cache_write),
        output: current.output.saturating_sub(previous.output),
    }
}

pub fn parse_codex_lines<'a>(
    lines: impl IntoIterator<Item = &'a str>,
    range_end: &str,
) -> DayModels {
    let mut days = DayModels::new();
    let mut model = "unknown".to_string();
    let mut previous: Option<CodexUsage> = None;

    for line in lines {
        if !line.contains("turn_context") && !line.contains("token_count") {
            continue;
        }
        let Ok(record) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let Some(obj) = record.as_object() else {
            continue;
        };
        let record_type = obj.get("type").and_then(Value::as_str);

        if record_type == Some("turn_context") {
            if let Some(next_model) = obj
                .get("payload")
                .and_then(Value::as_object)
                .and_then(|p| json_non_empty_str(p.get("model")))
            {
                model = next_model.to_string();
            }
            continue;
        }

        if record_type != Some("event_msg") {
            continue;
        }
        let Some(payload) = obj.get("payload").and_then(Value::as_object) else {
            continue;
        };
        if payload.get("type").and_then(Value::as_str) != Some("token_count") {
            continue;
        }

        let info = payload.get("info").and_then(Value::as_object);
        let total_usage = normalize_codex(info.and_then(|m| m.get("total_token_usage")));
        let last_usage = normalize_codex(info.and_then(|m| m.get("last_token_usage")));

        let delta = if let Some(total) = total_usage {
            let computed = if let Some(prev) = previous {
                if prev == total {
                    None
                } else if is_monotonic_advance(prev, total) {
                    Some(subtract_usage(total, prev))
                } else {
                    last_usage.or(Some(total))
                }
            } else {
                last_usage.or(Some(total))
            };
            previous = Some(total);
            computed
        } else {
            last_usage
        };

        let ts_raw = obj.get("timestamp").and_then(Value::as_str).unwrap_or("");
        let Some(timestamp_ms) = parse_timestamp_str(ts_raw) else {
            continue;
        };
        let Some(day) = local_day(timestamp_ms) else {
            continue;
        };
        let Some(delta) = delta else {
            continue;
        };
        if day.as_str() > range_end {
            continue;
        }

        let (fresh_input, cache_read, cache_write) =
            split_inclusive_input(delta.input, delta.cached, delta.cache_write);
        add_day_model(
            &mut days,
            &day,
            &model,
            crate::core::types::TokenCounts::new(
                fresh_input,
                cache_read,
                cache_write,
                delta.output,
                1,
            ),
            local_hour(timestamp_ms),
        );
    }

    days
}

pub fn scan_codex(
    source_ledger: &mut FileSourceLedger,
    options: &ScanOptions,
    range_end: &str,
) -> SourceScanResult {
    let codex_root = options
        .codex_home
        .clone()
        .unwrap_or_else(|| options.home.join(".codex"));
    let root = codex_root.join("sessions");
    let collected = collect_files(&[root], |p| has_file_suffix(p, ".jsonl"), false);

    let synced = sync_file_source(
        source_ledger,
        CODEX_PARSER_VERSION,
        &collected.files,
        |full_path: &Path, _key: &str, _meta| {
            let content = read_lossy_utf8(full_path)?;
            Some(parse_codex_lines(content.split('\n'), range_end))
        },
    );

    let has_data = has_day_data(&synced.days);
    SourceScanResult {
        changed: synced.changed,
        product: publish_product(
            "codex",
            "Codex",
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
    use super::*;

    #[test]
    fn parse_codex_lines_handles_monotonic_deltas_duplicates_and_reset() {
        let lines = [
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
            // Duplicate snapshot should not double count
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
            // Monotonic advance where last_token_usage is smaller than real total delta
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
            // Session counter reset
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

        let days = parse_codex_lines(lines.iter().map(String::as_str), "2026-12-09");
        let ts1 = parse_timestamp_str("2026-05-13T10:00:00.000Z").expect("ts1");
        let day1 = local_day(ts1).expect("day1");
        let hour1 = local_hour(ts1).expect("hour1").to_string();
        let c1 = &days[&day1]["gpt-5.4"];
        assert_eq!(c1.fresh_input, 1100);
        assert_eq!(c1.cache_read, 1400);
        assert_eq!(c1.cache_write, 0);
        assert_eq!(c1.output, 350);
        assert_eq!(c1.requests, 2);
        assert_eq!(c1.hours.as_ref().expect("h1")[&hour1].fresh_input, 1100);

        let ts2 = parse_timestamp_str("2026-05-14T08:00:00.000Z").expect("ts2");
        let day2 = local_day(ts2).expect("day2");
        let hour2 = local_hour(ts2).expect("hour2").to_string();
        let c2 = &days[&day2]["gpt-5.4"];
        assert_eq!(c2.fresh_input, 400);
        assert_eq!(c2.cache_read, 200);
        assert_eq!(c2.cache_write, 0);
        assert_eq!(c2.output, 80);
        assert_eq!(c2.requests, 1);
        assert_eq!(c2.hours.as_ref().expect("h2")[&hour2].fresh_input, 400);
    }
}
