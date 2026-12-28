use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::core::ledger::{
    add_day_model, has_day_data, sync_file_source, FileMeta, FileSourceLedger,
};
use crate::core::time_util::{local_day, local_hour, parse_epoch_ms_value};
use crate::core::types::{DayModels, ProductStatus, TokenCounts};
use crate::core::usage::collect::collect_files;
use crate::core::usage::{
    json_non_empty_str, json_truthy_id, json_u64, publish_product, ScanOptions, SourceScanResult,
};

pub const DSH_PARSER_VERSION: u32 = 1;
const ZSTD_MAGIC: [u8; 4] = [0x28, 0xb5, 0x2f, 0xfd];

/// Parse `session.v<N>.jsonl` or `session.v<N>.jsonl.zstd`, returning `(version, is_compressed)`.
pub fn parse_dsh_session_name(base: &str) -> Option<(u64, bool)> {
    let rest = base.strip_prefix("session.v")?;
    let (digits, compressed) = if let Some(prefix) = rest.strip_suffix(".jsonl.zstd") {
        (prefix, true)
    } else {
        let prefix = rest.strip_suffix(".jsonl")?;
        (prefix, false)
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let version = digits.parse::<u64>().ok()?;
    Some((version, compressed))
}

const MAX_DSH_DECOMPRESSED_BYTES: usize = 256 * 1024 * 1024;
const MAX_MAGIC_PROBES_PER_FRAME: usize = 64;

fn find_subslice(haystack: &[u8], needle: &[u8], start: usize) -> Option<usize> {
    if start >= haystack.len() || needle.is_empty() || haystack.len() - start < needle.len() {
        return None;
    }
    haystack[start..]
        .windows(needle.len())
        .position(|window| window == needle)
        .map(|pos| start + pos)
}

fn decode_zstd_bounded(slice: &[u8], max_bytes: usize) -> Option<Vec<u8>> {
    use std::io::Read;

    let decoder = zstd::stream::read::Decoder::new(slice).ok()?;
    let limit = u64::try_from(max_bytes)
        .unwrap_or(u64::MAX)
        .saturating_add(1);
    let mut out = Vec::new();
    decoder.take(limit).read_to_end(&mut out).ok()?;
    if out.len() > max_bytes {
        return None;
    }
    Some(out)
}

/// Decompress concatenated Zstd frames from a DSH log file, tolerating a torn tail frame
/// while bounding total decompressed memory and magic-probe attempts.
pub fn decompress_dsh_log(buffer: &[u8]) -> Option<String> {
    if buffer.is_empty() {
        return Some(String::new());
    }

    let mut chunks: Vec<Vec<u8>> = Vec::new();
    let mut total_decoded: usize = 0;
    let mut offset = 0usize;

    while offset + ZSTD_MAGIC.len() <= buffer.len() {
        if buffer[offset..offset + ZSTD_MAGIC.len()] != ZSTD_MAGIC {
            break;
        }
        let remaining_budget = MAX_DSH_DECOMPRESSED_BYTES.saturating_sub(total_decoded);
        let mut search_from = offset + ZSTD_MAGIC.len();
        let mut decoded: Option<Vec<u8>> = None;
        let mut end: Option<usize> = None;
        let mut probes = 0usize;

        while search_from <= buffer.len() && probes < MAX_MAGIC_PROBES_PER_FRAME {
            probes += 1;
            let found = find_subslice(buffer, &ZSTD_MAGIC, search_from);
            let candidate_end = found.unwrap_or(buffer.len());
            if let Some(bytes) =
                decode_zstd_bounded(&buffer[offset..candidate_end], remaining_budget)
            {
                decoded = Some(bytes);
                end = Some(candidate_end);
                break;
            }
            let Some(found_idx) = found else {
                break;
            };
            search_from = found_idx + ZSTD_MAGIC.len();
        }

        let (Some(bytes), Some(next_end)) = (decoded, end) else {
            break;
        };
        total_decoded = total_decoded.saturating_add(bytes.len());
        chunks.push(bytes);
        offset = next_end;
    }

    if chunks.is_empty() {
        return None;
    }

    let mut combined = Vec::with_capacity(total_decoded);
    for chunk in chunks {
        combined.extend_from_slice(&chunk);
    }
    Some(String::from_utf8_lossy(&combined).into_owned())
}

struct ChosenDshFile {
    key: String,
    meta: FileMeta,
    version: u64,
    size: u64,
    compressed: bool,
}

/// Keep only the highest-version session log per directory (tie-break: larger size, then `.zstd`).
pub fn choose_dsh_session_files(files: &BTreeMap<String, FileMeta>) -> BTreeMap<String, FileMeta> {
    let mut best_by_dir: BTreeMap<PathBuf, ChosenDshFile> = BTreeMap::new();

    for (key, meta) in files {
        let Some(base) = meta.full_path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some((version, compressed)) = parse_dsh_session_name(base) else {
            continue;
        };
        let dir = meta
            .full_path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default();

        let is_newer = match best_by_dir.get(&dir) {
            None => true,
            Some(current) => {
                version > current.version
                    || (version == current.version && meta.size > current.size)
                    || (version == current.version
                        && meta.size == current.size
                        && compressed
                        && !current.compressed)
            }
        };

        if is_newer {
            best_by_dir.insert(
                dir,
                ChosenDshFile {
                    key: key.clone(),
                    meta: meta.clone(),
                    version,
                    size: meta.size,
                    compressed,
                },
            );
        }
    }

    let mut selected = BTreeMap::new();
    for item in best_by_dir.into_values() {
        selected.insert(item.key, item.meta);
    }
    selected
}

struct DshCandidate {
    day: String,
    hour: Option<u8>,
    model: String,
    counts: TokenCounts,
}

pub fn parse_dsh_lines<'a>(lines: impl IntoIterator<Item = &'a str>, range_end: &str) -> DayModels {
    let mut seen: BTreeMap<String, DshCandidate> = BTreeMap::new();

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
        let Some(data) = obj.get("data").and_then(Value::as_object) else {
            continue;
        };
        let Some(usage) = data.get("usage").and_then(Value::as_object) else {
            continue;
        };

        let counts = TokenCounts::new(
            json_u64(usage.get("inputTokens")),
            json_u64(usage.get("cacheReadTokens")),
            json_u64(usage.get("cacheWriteTokens")),
            json_u64(usage.get("outputTokens")),
            1,
        );
        if counts.total_tokens() == 0 {
            continue;
        }

        let Some(timestamp_ms) = parse_epoch_ms_value(obj.get("time")) else {
            continue;
        };
        let Some(day) = local_day(timestamp_ms) else {
            continue;
        };
        if day.as_str() > range_end {
            continue;
        }

        let (model, key) = match obj.get("type").and_then(Value::as_str) {
            Some("assistant/message") => {
                let message = data.get("message").and_then(Value::as_object);
                let model = message
                    .and_then(|m| m.get("source"))
                    .and_then(Value::as_object)
                    .and_then(|s| json_non_empty_str(s.get("model")))
                    .unwrap_or("unknown")
                    .to_string();
                let key = match message.and_then(|m| json_truthy_id(m.get("id"))) {
                    Some(msg_id) => format!("m:{msg_id}"),
                    None => format!("m:{line}"),
                };
                (model, key)
            }
            Some("compaction/summary") => {
                let Some(compaction_id) = json_truthy_id(data.get("compactionId")) else {
                    continue;
                };
                let model = json_non_empty_str(data.get("model"))
                    .unwrap_or("unknown")
                    .to_string();
                (model, format!("c:{compaction_id}"))
            }
            _ => continue,
        };

        let candidate = DshCandidate {
            day,
            hour: local_hour(timestamp_ms),
            model,
            counts,
        };

        let replace = match seen.get(&key) {
            None => true,
            Some(existing) => candidate.counts.total_tokens() > existing.counts.total_tokens(),
        };
        if replace {
            seen.insert(key, candidate);
        }
    }

    let mut days = DayModels::new();
    for item in seen.into_values() {
        add_day_model(&mut days, &item.day, &item.model, item.counts, item.hour);
    }
    days
}

fn read_dsh_log(full_path: &Path) -> Option<String> {
    let bytes = fs::read(full_path).ok()?;
    let is_zstd = full_path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.ends_with(".zstd"));
    if is_zstd {
        decompress_dsh_log(&bytes)
    } else {
        Some(String::from_utf8_lossy(&bytes).into_owned())
    }
}

pub fn scan_dsh(
    source_ledger: &mut FileSourceLedger,
    options: &ScanOptions,
    range_end: &str,
) -> SourceScanResult {
    let dsh_root = options
        .dsh_home
        .clone()
        .unwrap_or_else(|| options.home.join(".dsh"));
    let root = dsh_root.join("sessions");

    let collected = collect_files(
        &[root],
        |p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| parse_dsh_session_name(n).is_some())
        },
        false,
    );
    let files = choose_dsh_session_files(&collected.files);

    let synced = sync_file_source(
        source_ledger,
        DSH_PARSER_VERSION,
        &files,
        |full_path: &Path, _key: &str, _meta| {
            let text = read_dsh_log(full_path)?;
            Some(parse_dsh_lines(text.split('\n'), range_end))
        },
    );

    let has_data = has_day_data(&synced.days);
    SourceScanResult {
        changed: synced.changed,
        product: publish_product(
            "dsh",
            "DeepSeek Harness",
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

    fn dsh_stamp() -> i64 {
        Local
            .with_ymd_and_hms(2026, 12, 9, 15, 4, 0)
            .earliest()
            .expect("local ts")
            .timestamp_millis()
    }

    fn dsh_message(id: &str, input: u64, output: u64, cache_read: u64, cache_write: u64) -> String {
        serde_json::json!({
            "type": "assistant/message",
            "time": dsh_stamp(),
            "data": {
                "message": {
                    "id": id,
                    "source": { "kind": "model", "provider": "deepseek-account", "model": "deepseek-flash" }
                },
                "usage": {
                    "inputTokens": input,
                    "outputTokens": output,
                    "cacheReadTokens": cache_read,
                    "cacheWriteTokens": cache_write
                }
            }
        })
        .to_string()
    }

    #[test]
    fn parse_dsh_lines_counts_assistant_messages_and_compaction_once_per_id() {
        let stamp = dsh_stamp();
        let lines = [
            dsh_message("m1", 10, 4, 100, 0),
            dsh_message("m1", 30, 8, 200, 5),
            serde_json::json!({
                "type": "assistant/message",
                "time": stamp,
                "data": { "message": { "id": "empty" }, "usage": { "inputTokens": 0, "outputTokens": 0 } }
            })
            .to_string(),
            serde_json::json!({
                "type": "compaction/summary",
                "time": stamp,
                "data": {
                    "compactionId": "compact-1",
                    "model": "deepseek-flash",
                    "usage": { "inputTokens": 40, "outputTokens": 6, "cacheReadTokens": 10, "cacheWriteTokens": 0 }
                }
            })
            .to_string(),
            serde_json::json!({
                "type": "user/message",
                "time": stamp,
                "data": { "usage": { "inputTokens": 999 } }
            })
            .to_string(),
        ];

        let days = parse_dsh_lines(lines.iter().map(String::as_str), "2026-12-09");
        let counts = &days["2026-12-09"]["deepseek-flash"];
        assert_eq!(counts.fresh_input, 70);
        assert_eq!(counts.cache_read, 210);
        assert_eq!(counts.cache_write, 5);
        assert_eq!(counts.output, 14);
        assert_eq!(counts.requests, 2);
        let hour = local_hour(stamp).expect("hour").to_string();
        assert_eq!(counts.hours.as_ref().expect("hours")[&hour].fresh_input, 70);
    }

    #[test]
    fn decompress_dsh_log_joins_complete_zstd_frames_and_leaves_torn_tail() {
        let line = format!("{}\n", dsh_message("m2", 3, 1, 2, 0));
        let frame = zstd::stream::encode_all(line.as_bytes(), 3).expect("compress");

        let mut two_frames = Vec::new();
        two_frames.extend_from_slice(&frame);
        two_frames.extend_from_slice(&frame);
        let joined = decompress_dsh_log(&two_frames).expect("joined");
        assert_eq!(joined, format!("{line}{line}"));

        let mut with_torn_tail = Vec::new();
        with_torn_tail.extend_from_slice(&frame);
        with_torn_tail.extend_from_slice(&[0x28, 0xb5, 0x2f, 0xfd, 1, 2]);
        let torn = decompress_dsh_log(&with_torn_tail).expect("torn");
        assert_eq!(torn, line);

        let days = parse_dsh_lines(joined.split('\n'), "2026-12-09");
        assert_eq!(days["2026-12-09"]["deepseek-flash"].fresh_input, 3);
    }

    #[test]
    fn choose_dsh_session_files_keeps_highest_version_per_dir() {
        let mut files = BTreeMap::new();
        files.insert(
            "low".to_string(),
            FileMeta {
                full_path: PathBuf::from("sess").join("session.v1.jsonl"),
                mtime_ms: 1,
                size: 10,
            },
        );
        files.insert(
            "mid".to_string(),
            FileMeta {
                full_path: PathBuf::from("sess").join("session.v2.jsonl"),
                mtime_ms: 1,
                size: 40,
            },
        );
        files.insert(
            "high".to_string(),
            FileMeta {
                full_path: PathBuf::from("sess").join("session.v4.jsonl.zstd"),
                mtime_ms: 1,
                size: 20,
            },
        );
        files.insert(
            "other".to_string(),
            FileMeta {
                full_path: PathBuf::from("other").join("session.v1.jsonl"),
                mtime_ms: 1,
                size: 5,
            },
        );

        let keys: Vec<String> = choose_dsh_session_files(&files).into_keys().collect();
        assert_eq!(keys, vec!["high".to_string(), "other".to_string()]);
    }

    #[test]
    fn decompress_dsh_log_handles_repeated_fake_magic_bytes_cleanly() {
        let mut corrupt = Vec::new();
        for _ in 0..200 {
            corrupt.extend_from_slice(&ZSTD_MAGIC);
            corrupt.extend_from_slice(&[0xff, 0xfe, 0x01, 0x02]);
        }
        assert!(decompress_dsh_log(&corrupt).is_none());
    }
}
