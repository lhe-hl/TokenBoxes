use std::path::Path;
use std::time::Duration;

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};

use crate::core::i18n::{zcode_read_error, Locale};
use crate::core::ledger::{add_day_model, has_day_data, sync_sqlite_source, SqliteSourceLedger};
use crate::core::time_util::{local_day, local_hour};
use crate::core::types::{DayModels, ProductStatus};
use crate::core::usage::{publish_product, split_inclusive_input, ScanOptions, SourceScanResult};

pub const ZCODE_PARSER_VERSION: u32 = 2;

fn sql_value_u64(val: ValueRef<'_>) -> u64 {
    match val {
        ValueRef::Integer(i) => {
            if i > 0 {
                i as u64
            } else {
                0
            }
        }
        ValueRef::Real(f) => {
            if f.is_finite() && f > 0.0 {
                f.floor() as u64
            } else {
                0
            }
        }
        ValueRef::Text(bytes) => std::str::from_utf8(bytes)
            .ok()
            .and_then(|s| s.trim().parse::<f64>().ok())
            .filter(|f| f.is_finite() && *f > 0.0)
            .map(|f| f.floor() as u64)
            .unwrap_or(0),
        _ => 0,
    }
}

fn sql_value_i64(val: ValueRef<'_>) -> Option<i64> {
    match val {
        ValueRef::Integer(i) => Some(i),
        ValueRef::Real(f) => f.is_finite().then_some(f as i64),
        ValueRef::Text(bytes) => {
            let trimmed = std::str::from_utf8(bytes).ok()?.trim();
            if let Ok(i) = trimmed.parse::<i64>() {
                return Some(i);
            }
            trimmed
                .parse::<f64>()
                .ok()
                .filter(|f| f.is_finite())
                .map(|f| f as i64)
        }
        _ => None,
    }
}

fn sql_value_model(val: ValueRef<'_>) -> String {
    match val {
        ValueRef::Text(bytes) => {
            let s = String::from_utf8_lossy(bytes);
            if s.is_empty() {
                "unknown".to_string()
            } else {
                s.into_owned()
            }
        }
        ValueRef::Integer(i) if i != 0 => i.to_string(),
        ValueRef::Real(f) if f.is_finite() && f != 0.0 => f.to_string(),
        _ => "unknown".to_string(),
    }
}

fn read_zcode_days(db_file: &Path, range_end_ms: i64) -> Result<DayModels, String> {
    let conn = Connection::open_with_flags(
        db_file,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| e.to_string())?;
    let _ = conn.busy_timeout(Duration::from_millis(2000));

    let mut stmt = conn
        .prepare(
            "SELECT model_id, started_at, input_tokens, output_tokens, \
                    cache_creation_input_tokens, cache_read_input_tokens \
             FROM model_usage \
             WHERE status = 'completed' AND started_at < ?1",
        )
        .map_err(|e| e.to_string())?;

    let mut rows = stmt.query([range_end_ms]).map_err(|e| e.to_string())?;
    let mut days = DayModels::new();

    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let model = row
            .get_ref(0)
            .map(sql_value_model)
            .unwrap_or_else(|_| "unknown".to_string());
        let started_at = row.get_ref(1).ok().and_then(sql_value_i64);
        let input = row.get_ref(2).map(sql_value_u64).unwrap_or(0);
        let output = row.get_ref(3).map(sql_value_u64).unwrap_or(0);
        let cache_write = row.get_ref(4).map(sql_value_u64).unwrap_or(0);
        let cache_read = row.get_ref(5).map(sql_value_u64).unwrap_or(0);

        let Some(ts_ms) = started_at else {
            continue;
        };
        let Some(day) = local_day(ts_ms) else {
            continue;
        };
        let (fresh_input, cr, cw) = split_inclusive_input(input, cache_read, cache_write);
        add_day_model(
            &mut days,
            &day,
            &model,
            crate::core::types::TokenCounts::new(fresh_input, cr, cw, output, 1),
            local_hour(ts_ms),
        );
    }

    Ok(days)
}

pub fn scan_zcode_with_locale(
    source_ledger: &mut SqliteSourceLedger,
    options: &ScanOptions,
    range_end_ms: i64,
    locale: Locale,
) -> SourceScanResult {
    let file = options
        .home
        .join(".zcode")
        .join("cli")
        .join("db")
        .join("db.sqlite");

    let synced = sync_sqlite_source(source_ledger, ZCODE_PARSER_VERSION, &file, |db_file| {
        read_zcode_days(db_file, range_end_ms)
    });

    let has_data = has_day_data(&synced.days);
    let status = if synced.error.is_some() && !has_data {
        ProductStatus::Error
    } else if synced.source_present || has_data {
        ProductStatus::Ready
    } else {
        ProductStatus::Missing
    };

    let error_message = synced.error.map(|_| zcode_read_error(locale).to_string());

    SourceScanResult {
        changed: synced.changed,
        product: publish_product(
            "zcode",
            "Zcode",
            status,
            synced.source_present,
            error_message,
            synced.days,
        ),
    }
}

pub fn scan_zcode(
    source_ledger: &mut SqliteSourceLedger,
    options: &ScanOptions,
    range_end_ms: i64,
) -> SourceScanResult {
    scan_zcode_with_locale(source_ledger, options, range_end_ms, Locale::Zh)
}
