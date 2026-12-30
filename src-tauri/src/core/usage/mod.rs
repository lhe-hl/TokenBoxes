pub mod antigravity;
pub mod claude;
pub mod codex;
pub mod collect;
pub mod dsh;
pub mod workbuddy;
pub mod zcode;

use std::collections::BTreeMap;
use std::path::PathBuf;

use serde_json::{Map, Value};

use crate::core::i18n::Locale;
use crate::core::ledger::{
    load_ledger, resolve_home_dir, resolve_ledger_path, save_ledger_atomic,
    store_file_source_ledger, store_sqlite_source_ledger, take_file_source_ledger,
    take_sqlite_source_ledger,
};
use crate::core::pricing::load_model_pricing;
use crate::core::time_util::today_range_end;
use crate::core::types::{DayModels, ModelUsage, ProductReport, ProductStatus, UsageReport};

#[derive(Debug, Clone)]
pub struct ScanOptions {
    pub home: PathBuf,
    pub ledger_path: PathBuf,
    pub claude_config_dir: Option<PathBuf>,
    pub codex_home: Option<PathBuf>,
    pub dsh_home: Option<PathBuf>,
    pub workbuddy_config_dir: Option<PathBuf>,
}

impl ScanOptions {
    pub fn from_env() -> Self {
        let non_empty_path = |key: &str| {
            std::env::var(key)
                .ok()
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        };
        Self {
            home: resolve_home_dir(),
            ledger_path: resolve_ledger_path(),
            claude_config_dir: non_empty_path("CLAUDE_CONFIG_DIR"),
            codex_home: non_empty_path("CODEX_HOME"),
            dsh_home: non_empty_path("DSH_HOME"),
            workbuddy_config_dir: non_empty_path("WORKBUDDY_CONFIG_DIR"),
        }
    }

    pub fn for_home(home: PathBuf, ledger_path: PathBuf) -> Self {
        Self {
            home,
            ledger_path,
            claude_config_dir: None,
            codex_home: None,
            dsh_home: None,
            workbuddy_config_dir: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct SourceScanResult {
    pub changed: bool,
    pub product: ProductReport,
}

/// Read a text log file with lossy UTF-8 decoding (matching Node `fs.readFileSync(p, "utf8")`)
/// so a mid-write truncated multibyte character at EOF never discards valid earlier lines.
pub fn read_lossy_utf8(path: &std::path::Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// Split an inclusive input token count into `(fresh_input, cache_read, cache_write)`.
pub fn split_inclusive_input(input: u64, cache_read: u64, cache_write: u64) -> (u64, u64, u64) {
    let read = cache_read.min(input);
    let write = cache_write.min(input.saturating_sub(read));
    let fresh = input.saturating_sub(read).saturating_sub(write);
    (fresh, read, write)
}

/// Convert a JSON value into a non-negative floored `u64`, matching JS `number(value)`.
pub fn json_u64(value: Option<&Value>) -> u64 {
    let Some(v) = value else {
        return 0;
    };
    if let Some(u) = v.as_u64() {
        return u;
    }
    if let Some(i) = v.as_i64() {
        return if i > 0 { i as u64 } else { 0 };
    }
    if let Some(f) = v.as_f64() {
        return if f.is_finite() && f > 0.0 {
            f.floor() as u64
        } else {
            0
        };
    }
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        if let Ok(u) = trimmed.parse::<u64>() {
            return u;
        }
        if let Ok(f) = trimmed.parse::<f64>() {
            if f.is_finite() && f > 0.0 {
                return f.floor() as u64;
            }
        }
    }
    0
}

/// Return the first field whose value is present and not JSON `null`, matching JS `??`.
pub fn first_non_null<'a>(obj: &'a Map<String, Value>, keys: &[&str]) -> Option<&'a Value> {
    keys.iter()
        .find_map(|key| obj.get(*key).filter(|v| !v.is_null()))
}

/// Return a non-empty string reference from a JSON value.
pub fn json_non_empty_str(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// Return a JS-truthy stringified identifier (non-empty string or non-zero number).
pub fn json_truthy_id(value: Option<&Value>) -> Option<String> {
    let v = value?;
    if let Some(s) = v.as_str() {
        return (!s.is_empty()).then(|| s.to_string());
    }
    if let Some(u) = v.as_u64() {
        return (u != 0).then(|| u.to_string());
    }
    if let Some(i) = v.as_i64() {
        return (i != 0).then(|| i.to_string());
    }
    if let Some(f) = v.as_f64() {
        return (f.is_finite() && f != 0.0).then(|| f.to_string());
    }
    None
}

pub fn publish_product(
    id: &str,
    name: &str,
    status: ProductStatus,
    source_present: bool,
    error_message: Option<String>,
    days: DayModels,
) -> ProductReport {
    let published_days: BTreeMap<String, Vec<ModelUsage>> = days
        .into_iter()
        .map(|(day, models)| {
            let list = models
                .into_iter()
                .map(|(model_id, counts)| ModelUsage {
                    id: model_id,
                    counts,
                })
                .collect();
            (day, list)
        })
        .collect();

    ProductReport {
        id: id.to_string(),
        name: name.to_string(),
        status,
        source_present,
        error_message,
        days: published_days,
    }
}

pub fn earliest_day_across(products: &[ProductReport], fallback_day: &str) -> String {
    let mut earliest: Option<&str> = None;
    for product in products {
        for day in product.days.keys() {
            if earliest.is_none_or(|cur| day.as_str() < cur) {
                earliest = Some(day.as_str());
            }
        }
    }
    earliest.unwrap_or(fallback_day).to_string()
}

/// Run the full 6-source incremental usage scan with explicit `ScanOptions` and `Locale`.
pub fn run_scan_with_locale(options: &ScanOptions, locale: Locale) -> UsageReport {
    let (range_end, range_end_ms) = today_range_end();
    let mut ledger = load_ledger(&options.ledger_path);

    let mut claude_ledger = take_file_source_ledger(&ledger, "claude");
    let mut codex_ledger = take_file_source_ledger(&ledger, "codex");
    let mut antigravity_ledger = take_file_source_ledger(&ledger, "antigravity");
    let mut zcode_ledger = take_sqlite_source_ledger(&ledger, "zcode");
    let mut dsh_ledger = take_file_source_ledger(&ledger, "dsh");
    let mut workbuddy_ledger = take_file_source_ledger(&ledger, "workbuddy");

    let (((claude_res, codex_res), ag_res), ((zcode_res, dsh_res), wb_res)) = rayon::join(
        || {
            rayon::join(
                || {
                    rayon::join(
                        || claude::scan_claude(&mut claude_ledger, options, &range_end),
                        || codex::scan_codex(&mut codex_ledger, options, &range_end),
                    )
                },
                || antigravity::scan_antigravity(&mut antigravity_ledger, options, &range_end),
            )
        },
        || {
            rayon::join(
                || {
                    rayon::join(
                        || {
                            zcode::scan_zcode_with_locale(
                                &mut zcode_ledger,
                                options,
                                range_end_ms,
                                locale,
                            )
                        },
                        || dsh::scan_dsh(&mut dsh_ledger, options, &range_end),
                    )
                },
                || workbuddy::scan_workbuddy(&mut workbuddy_ledger, options, &range_end),
            )
        },
    );

    store_file_source_ledger(&mut ledger, "claude", &claude_ledger);
    store_file_source_ledger(&mut ledger, "codex", &codex_ledger);
    store_file_source_ledger(&mut ledger, "antigravity", &antigravity_ledger);
    store_sqlite_source_ledger(&mut ledger, "zcode", &zcode_ledger);
    store_file_source_ledger(&mut ledger, "dsh", &dsh_ledger);
    store_file_source_ledger(&mut ledger, "workbuddy", &workbuddy_ledger);

    let results = [claude_res, codex_res, ag_res, zcode_res, dsh_res, wb_res];
    let changed = results.iter().any(|r| r.changed);
    if changed {
        // Keep scan working even if data dir is read-only.
        let _ = save_ledger_atomic(&options.ledger_path, &mut ledger);
    }

    let products: Vec<ProductReport> = results.into_iter().map(|r| r.product).collect();
    let range_start = earliest_day_across(&products, &range_end);
    let pricing = load_model_pricing();

    UsageReport {
        range_start,
        range_end,
        products,
        pricing,
    }
}

/// Run the full 6-source incremental usage scan with explicit `ScanOptions` (defaults to Chinese).
pub fn run_scan_with(options: &ScanOptions) -> UsageReport {
    run_scan_with_locale(options, Locale::Zh)
}

/// Run the full 6-source usage scan using default environment paths and an explicit `Locale`.
pub fn run_scan_locale(locale: Locale) -> UsageReport {
    run_scan_with_locale(&ScanOptions::from_env(), locale)
}

/// Run the full 6-source usage scan using default environment paths (defaults to Chinese).
pub fn run_scan() -> UsageReport {
    run_scan_with(&ScanOptions::from_env())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_inclusive_input_and_earliest_day_behave_accurately() {
        assert_eq!(split_inclusive_input(27_879, 27_776, 0), (103, 27_776, 0));
        assert_eq!(split_inclusive_input(100, 120, 50), (0, 100, 0));
        assert_eq!(split_inclusive_input(100, 70, 50), (0, 70, 30));

        let p1 = ProductReport {
            id: "a".to_string(),
            name: "A".to_string(),
            status: ProductStatus::Ready,
            source_present: true,
            error_message: None,
            days: BTreeMap::from([("2026-11-10".to_string(), Vec::new())]),
        };
        let p2 = ProductReport {
            id: "b".to_string(),
            name: "B".to_string(),
            status: ProductStatus::Ready,
            source_present: true,
            error_message: None,
            days: BTreeMap::from([
                ("2026-05-13".to_string(), Vec::new()),
                ("2026-10-22".to_string(), Vec::new()),
            ]),
        };
        assert_eq!(earliest_day_across(&[p1, p2], "2026-12-09"), "2026-05-13");
        assert_eq!(earliest_day_across(&[], "2026-12-09"), "2026-12-09");
    }

    #[test]
    fn corrupt_zcode_db_error_is_localized_in_english() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let home = tmp.path().join("home");
        let ledger = tmp.path().join("data").join("usage-ledger.json");
        let zcode_dir = home.join(".zcode").join("cli").join("db");
        std::fs::create_dir_all(&zcode_dir).expect("mkdir");
        std::fs::write(zcode_dir.join("db.sqlite"), b"not a valid sqlite database").expect("write");

        let report_en = run_scan_with_locale(&ScanOptions::for_home(home, ledger), Locale::En);
        let zcode = report_en
            .products
            .iter()
            .find(|p| p.id == "zcode")
            .expect("zcode product");
        assert_eq!(zcode.status, ProductStatus::Error);
        assert_eq!(
            zcode.error_message.as_deref(),
            Some("Failed to read local Zcode database")
        );
    }
}
