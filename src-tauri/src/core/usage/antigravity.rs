use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use rayon::prelude::*;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};

use crate::core::ledger::{
    add_day_model, has_day_data, sync_file_source, FileMeta, FileSourceLedger,
};
use crate::core::protobuf::{
    decode_fields, field_bytes, field_text, timestamp_message, varint, ProtoField, ProtobufError,
};
use crate::core::time_util::{local_day, local_hour};
use crate::core::types::{DayModels, ProductStatus, TokenCounts};
use crate::core::usage::collect::{collect_files, has_file_suffix};
use crate::core::usage::{publish_product, ScanOptions, SourceScanResult};

pub const ANTIGRAVITY_PARSER_VERSION: u32 = 3;
const MAX_BLOB_LEN: usize = 8_000_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AntigravityUsage {
    pub model_id: u64,
    pub counts: TokenCounts,
}

fn open_readonly_sqlite(db_file: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        db_file,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    let _ = conn.busy_timeout(Duration::from_millis(2000));
    Ok(conn)
}

fn table_exists(conn: &Connection, table_name: &str) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?1")?;
    let mut rows = stmt.query([table_name])?;
    Ok(rows.next()?.is_some())
}

fn model_label(fields: &[ProtoField<'_>], field_number: u64) -> String {
    let text = field_text(fields, field_number);
    if text.is_empty() || text.encode_utf16().count() > 80 || text.contains(['\r', '\n']) {
        return String::new();
    }
    text
}

pub fn model_name_from_generator(data: &[u8]) -> Option<(u64, String)> {
    if data.is_empty() || data.len() > MAX_BLOB_LEN {
        return None;
    }
    let outer = decode_fields(data).ok()?;
    let chat = field_bytes(&outer, 1)?;
    let fields = decode_fields(chat).ok()?;
    let id = varint(&fields, 3);
    if id == 0 {
        return None;
    }
    let label = {
        let primary = model_label(&fields, 19);
        if !primary.is_empty() {
            primary
        } else {
            model_label(&fields, 21)
        }
    };
    if label.is_empty() {
        return None;
    }
    Some((id, label))
}

pub fn parse_antigravity_usage(blob: &[u8]) -> Result<AntigravityUsage, ProtobufError> {
    let fields = decode_fields(blob)?;
    let input = varint(&fields, 2);
    let total_output = varint(&fields, 3);
    let reasoning = varint(&fields, 9);
    let visible = varint(&fields, 10);
    let output = total_output.max(visible.saturating_add(reasoning));
    Ok(AntigravityUsage {
        model_id: varint(&fields, 1),
        counts: TokenCounts::new(input, varint(&fields, 5), varint(&fields, 4), output, 1),
    })
}

pub fn read_antigravity_step(
    days: &mut DayModels,
    data: &[u8],
    model_names: &BTreeMap<String, String>,
    range_end: &str,
) {
    if data.is_empty() || data.len() > MAX_BLOB_LEN {
        return;
    }
    let Ok(fields) = decode_fields(data) else {
        return;
    };
    let Some(usage_blob) = field_bytes(&fields, 9) else {
        return;
    };
    let Ok(usage) = parse_antigravity_usage(usage_blob) else {
        return;
    };
    let Some(stamp) = field_bytes(&fields, 8).or_else(|| field_bytes(&fields, 1)) else {
        return;
    };
    let Some(time_ms) = timestamp_message(stamp) else {
        return;
    };
    let Some(day) = local_day(time_ms) else {
        return;
    };
    if day.as_str() > range_end {
        return;
    }

    let mut model = String::new();
    if let Some(model_info) = field_bytes(&fields, 24) {
        if let Ok(info) = decode_fields(model_info) {
            let primary = field_text(&info, 12);
            model = if !primary.is_empty() {
                primary
            } else {
                field_text(&info, 8)
            };
        }
    }

    let named = if !model.is_empty() {
        model
    } else if let Some(mapped) = model_names
        .get(&usage.model_id.to_string())
        .filter(|s| !s.is_empty())
    {
        mapped.clone()
    } else if usage.model_id > 0 {
        format!("model-{}", usage.model_id)
    } else {
        "unknown".to_string()
    };

    add_day_model(days, &day, &named, usage.counts, local_hour(time_ms));
}

fn read_generator_model_names(db_file: &Path) -> Vec<(u64, String)> {
    let Ok(conn) = open_readonly_sqlite(db_file) else {
        return Vec::new();
    };
    if !table_exists(&conn, "gen_metadata").unwrap_or(false) {
        return Vec::new();
    }
    let Ok(mut stmt) = conn.prepare("SELECT data FROM gen_metadata") else {
        return Vec::new();
    };
    let Ok(mut rows) = stmt.query([]) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    while let Ok(Some(row)) = rows.next() {
        let blob_opt = match row.get_ref(0) {
            Ok(ValueRef::Blob(b)) => Some(b),
            Ok(ValueRef::Text(b)) => Some(b),
            _ => None,
        };
        if let Some(blob) = blob_opt {
            if let Some(pair) = model_name_from_generator(blob) {
                found.push(pair);
            }
        }
    }
    found
}

fn parse_antigravity_db(
    db_file: &Path,
    model_names: &BTreeMap<String, String>,
    range_end: &str,
) -> Option<DayModels> {
    let conn = open_readonly_sqlite(db_file).ok()?;
    if !table_exists(&conn, "steps").ok()? {
        return Some(DayModels::new());
    }
    let mut stmt = conn
        .prepare("SELECT metadata FROM steps WHERE metadata IS NOT NULL")
        .ok()?;
    let mut rows = stmt.query([]).ok()?;
    let mut days = DayModels::new();

    while let Some(row) = rows.next().ok()? {
        let blob_opt = match row.get_ref(0) {
            Ok(ValueRef::Blob(b)) => Some(b),
            Ok(ValueRef::Text(b)) => Some(b),
            _ => None,
        };
        if let Some(blob) = blob_opt {
            read_antigravity_step(&mut days, blob, model_names, range_end);
        }
    }

    Some(days)
}

pub fn scan_antigravity(
    source_ledger: &mut FileSourceLedger,
    options: &ScanOptions,
    range_end: &str,
) -> SourceScanResult {
    let gemini_dir = options.home.join(".gemini");
    let roots = [
        gemini_dir.join("antigravity").join("conversations"),
        gemini_dir.join("antigravity-cli").join("conversations"),
        gemini_dir.join("antigravity-ide").join("conversations"),
    ];
    let collected = collect_files(&roots, |p| has_file_suffix(p, ".db"), true);

    let model_names = source_ledger.model_names.get_or_insert_with(BTreeMap::new);
    let needs_reset = source_ledger.parser_version != ANTIGRAVITY_PARSER_VERSION;

    // Pass 1: Refresh modelNames from new or modified conversation DBs before parsing steps.
    let dbs_to_refresh: Vec<&FileMeta> = collected
        .files
        .iter()
        .filter(|(key, meta)| {
            if needs_reset {
                return true;
            }
            match source_ledger.files.get(*key) {
                Some(cached) => cached.mtime_ms != meta.mtime_ms || cached.size != meta.size,
                None => true,
            }
        })
        .map(|(_, meta)| meta)
        .collect();

    let extracted_lists: Vec<Vec<(u64, String)>> = if dbs_to_refresh.len() > 1 {
        dbs_to_refresh
            .par_iter()
            .map(|meta| read_generator_model_names(&meta.full_path))
            .collect()
    } else {
        dbs_to_refresh
            .iter()
            .map(|meta| read_generator_model_names(&meta.full_path))
            .collect()
    };

    let mut model_names_changed = false;
    for pairs in extracted_lists {
        for (id, label) in pairs {
            let key = id.to_string();
            if model_names.get(&key).map(String::as_str) != Some(label.as_str()) {
                model_names.insert(key, label);
                model_names_changed = true;
            }
        }
    }

    // Pass 2: Parse step usage blobs in parallel using the refreshed modelNames map.
    let model_names_snapshot = model_names.clone();
    let synced = sync_file_source(
        source_ledger,
        ANTIGRAVITY_PARSER_VERSION,
        &collected.files,
        |full_path: &Path, _key: &str, _meta| {
            parse_antigravity_db(full_path, &model_names_snapshot, range_end)
        },
    );

    let has_data = has_day_data(&synced.days);
    SourceScanResult {
        changed: synced.changed || model_names_changed,
        product: publish_product(
            "antigravity",
            "Antigravity",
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
    use crate::core::protobuf::test_helpers::{encode_bytes_field, encode_varint_field};

    #[test]
    fn parse_antigravity_usage_includes_reasoning_tokens_in_output() {
        let mut blob = Vec::new();
        blob.extend_from_slice(&encode_varint_field(1, 42));
        blob.extend_from_slice(&encode_varint_field(2, 2790));
        blob.extend_from_slice(&encode_varint_field(3, 4542));
        blob.extend_from_slice(&encode_varint_field(4, 120));
        blob.extend_from_slice(&encode_varint_field(5, 44875));
        blob.extend_from_slice(&encode_varint_field(9, 4405));
        blob.extend_from_slice(&encode_varint_field(10, 137));

        let parsed = parse_antigravity_usage(&blob).expect("usage");
        assert_eq!(parsed.model_id, 42);
        assert_eq!(parsed.counts.fresh_input, 2790);
        assert_eq!(parsed.counts.cache_read, 44875);
        assert_eq!(parsed.counts.cache_write, 120);
        assert_eq!(parsed.counts.output, 4542);
    }

    #[test]
    fn parse_antigravity_usage_sums_visible_plus_reasoning_when_total_output_smaller() {
        let mut blob = Vec::new();
        blob.extend_from_slice(&encode_varint_field(2, 100));
        blob.extend_from_slice(&encode_varint_field(3, 50));
        blob.extend_from_slice(&encode_varint_field(9, 300));
        blob.extend_from_slice(&encode_varint_field(10, 120));

        let parsed = parse_antigravity_usage(&blob).expect("usage");
        assert_eq!(parsed.counts.output, 420);
    }

    #[test]
    fn model_name_from_generator_extracts_id_and_label() {
        let mut chat = Vec::new();
        chat.extend_from_slice(&encode_varint_field(3, 77));
        chat.extend_from_slice(&encode_bytes_field(19, b"Gemini 4 Hydrogen (High)"));
        let outer = encode_bytes_field(1, &chat);
        assert_eq!(
            model_name_from_generator(&outer),
            Some((77, "Gemini 4 Hydrogen (High)".to_string()))
        );
    }
}
