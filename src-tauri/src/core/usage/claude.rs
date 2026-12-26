use std::collections::BTreeMap;
use std::path::Path;

use serde_json::Value;

use crate::core::ledger::{add_day_model, has_day_data, sync_file_source, FileSourceLedger};
use crate::core::time_util::{local_day, local_hour, parse_timestamp_str};
use crate::core::types::{DayModels, ProductStatus, TokenCounts};
use crate::core::usage::collect::{collect_files, has_file_suffix};
use crate::core::usage::{
    json_non_empty_str, json_truthy_id, json_u64, publish_product, read_lossy_utf8, ScanOptions,
    SourceScanResult,
};

pub const CLAUDE_PARSER_VERSION: u32 = 2;

struct ClaudeCandidate {
    day: String,
    hour: Option<u8>,
    model: String,
    counts: TokenCounts,
    side: bool,
}

pub fn parse_claude_lines<'a>(
    lines: impl IntoIterator<Item = &'a str>,
    file_key: &str,
    range_end: &str,
) -> DayModels {
    let mut seen: BTreeMap<String, ClaudeCandidate> = BTreeMap::new();

    for line in lines {
        if !line.contains("\"usage\"") {
            continue;
        }
        let Ok(record) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let Some(obj) = record.as_object() else {
            continue;
        };
        if obj.get("type").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        let Some(message) = obj.get("message").and_then(Value::as_object) else {
            continue;
        };
        let Some(usage) = message.get("usage").and_then(Value::as_object) else {
            continue;
        };

        let ts_raw = obj.get("timestamp").and_then(Value::as_str).unwrap_or("");
        let Some(timestamp_ms) = parse_timestamp_str(ts_raw) else {
            continue;
        };
        let Some(day) = local_day(timestamp_ms) else {
            continue;
        };
        if day.as_str() > range_end {
            continue;
        }

        let counts = TokenCounts::new(
            json_u64(usage.get("input_tokens")),
            json_u64(usage.get("cache_read_input_tokens")),
            json_u64(usage.get("cache_creation_input_tokens")),
            json_u64(usage.get("output_tokens")),
            1,
        );
        if counts.total_tokens() == 0 {
            continue;
        }

        let msg_id = json_truthy_id(message.get("id")).unwrap_or_else(|| ts_raw.to_string());
        let session_id =
            json_truthy_id(obj.get("sessionId")).unwrap_or_else(|| file_key.to_string());
        let key = format!("{msg_id}|{session_id}");
        let side = obj.get("isSidechain").and_then(Value::as_bool) == Some(true);
        let model = json_non_empty_str(message.get("model"))
            .unwrap_or("unknown")
            .to_string();

        let candidate = ClaudeCandidate {
            day,
            hour: local_hour(timestamp_ms),
            model,
            counts,
            side,
        };

        match seen.get(&key) {
            None => {
                seen.insert(key, candidate);
            }
            Some(existing) => {
                let same_side = existing.side == candidate.side;
                if (existing.side && !candidate.side)
                    || (same_side
                        && candidate.counts.total_tokens() > existing.counts.total_tokens())
                {
                    seen.insert(key, candidate);
                }
            }
        }
    }

    let mut days = DayModels::new();
    for item in seen.into_values() {
        add_day_model(&mut days, &item.day, &item.model, item.counts, item.hour);
    }
    days
}

pub fn scan_claude(
    source_ledger: &mut FileSourceLedger,
    options: &ScanOptions,
    range_end: &str,
) -> SourceScanResult {
    let claude_root = options
        .claude_config_dir
        .clone()
        .unwrap_or_else(|| options.home.join(".claude"));
    let root = claude_root.join("projects");
    let collected = collect_files(&[root], |p| has_file_suffix(p, ".jsonl"), false);

    let synced = sync_file_source(
        source_ledger,
        CLAUDE_PARSER_VERSION,
        &collected.files,
        |full_path: &Path, key: &str, _meta| {
            let content = read_lossy_utf8(full_path)?;
            Some(parse_claude_lines(content.split('\n'), key, range_end))
        },
    );

    let has_data = has_day_data(&synced.days);
    SourceScanResult {
        changed: synced.changed,
        product: publish_product(
            "claude",
            "Claude Code",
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
    use crate::core::time_util::local_hour;

    #[test]
    fn parse_claude_lines_deduplicates_streaming_chunks_and_keeps_full_history() {
        let lines = [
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
        ];

        let days = parse_claude_lines(lines.iter().map(String::as_str), "0:s1.jsonl", "2026-12-09");
        let ts = parse_timestamp_str("2026-06-01T12:00:00.000Z").expect("ts");
        let day = local_day(ts).expect("day");
        let hour = local_hour(ts).expect("hour").to_string();

        let counts = &days[&day]["claude-sonnet-4-6"];
        assert_eq!(counts.fresh_input, 100);
        assert_eq!(counts.cache_read, 500);
        assert_eq!(counts.cache_write, 50);
        assert_eq!(counts.output, 90);
        assert_eq!(counts.requests, 1);
        let hours = counts.hours.as_ref().expect("hours");
        assert_eq!(hours[&hour].fresh_input, 100);
        assert_eq!(hours[&hour].output, 90);
    }

    #[test]
    fn parse_claude_lines_prefers_non_sidechain_over_sidechain() {
        let lines = [
            serde_json::json!({
                "type": "assistant",
                "timestamp": "2026-06-01T12:00:00.000Z",
                "sessionId": "s1",
                "isSidechain": true,
                "message": {
                    "id": "m1",
                    "model": "claude-sonnet-4-6",
                    "usage": { "input_tokens": 900, "output_tokens": 900 }
                }
            })
            .to_string(),
            serde_json::json!({
                "type": "assistant",
                "timestamp": "2026-06-01T12:00:00.000Z",
                "sessionId": "s1",
                "isSidechain": false,
                "message": {
                    "id": "m1",
                    "model": "claude-sonnet-4-6",
                    "usage": { "input_tokens": 100, "output_tokens": 50 }
                }
            })
            .to_string(),
        ];

        let days = parse_claude_lines(lines.iter().map(String::as_str), "0:s1.jsonl", "2026-12-09");
        let ts = parse_timestamp_str("2026-06-01T12:00:00.000Z").expect("ts");
        let day = local_day(ts).expect("day");
        let counts = &days[&day]["claude-sonnet-4-6"];
        assert_eq!(counts.fresh_input, 100);
        assert_eq!(counts.output, 50);
    }

    #[test]
    fn scan_claude_tolerates_truncated_utf8_tail_bytes() {
        let dir = tempfile::tempdir().expect("tempdir");
        let projects = dir.path().join(".claude").join("projects").join("p1");
        std::fs::create_dir_all(&projects).expect("mkdir");
        let valid_line = serde_json::json!({
            "type": "assistant",
            "timestamp": "2026-06-01T12:00:00.000Z",
            "sessionId": "s1",
            "message": {
                "id": "m1",
                "model": "claude-sonnet-4-6",
                "usage": { "input_tokens": 120, "output_tokens": 30 }
            }
        })
        .to_string();
        let mut raw = valid_line.into_bytes();
        // Append a newline + mid-write truncated 3-byte Chinese UTF-8 sequence.
        raw.extend_from_slice(b"\n{\"partial\":\"");
        raw.extend_from_slice(&[0xE4, 0xB8]);
        std::fs::write(projects.join("live.jsonl"), &raw).expect("write");

        let mut source_ledger = FileSourceLedger::default();
        let options = ScanOptions::for_home(
            dir.path().to_path_buf(),
            dir.path().join("usage-ledger.json"),
        );
        let result = scan_claude(&mut source_ledger, &options, "2026-12-09");
        let ts = parse_timestamp_str("2026-06-01T12:00:00.000Z").expect("ts");
        let day = local_day(ts).expect("day");
        let models = &result.product.days[&day];
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].counts.fresh_input, 120);
        assert_eq!(models[0].counts.output, 30);
    }
}
