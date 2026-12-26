use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::core::time_util::now_iso_utc;
use crate::core::types::{DayModels, TokenCounts};

pub const SCHEMA_VERSION: u32 = 1;

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ledger {
    pub schema_version: u32,
    #[serde(default)]
    pub updated_at: Option<String>,
    pub sources: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedFileEntry {
    pub mtime_ms: i64,
    pub size: u64,
    pub days: DayModels,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSourceLedger {
    #[serde(default)]
    pub parser_version: u32,
    #[serde(default)]
    pub files: BTreeMap<String, CachedFileEntry>,
    #[serde(default)]
    pub archived_days: DayModels,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_names: Option<BTreeMap<String, String>>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqliteMeta {
    pub mtime_ms: i64,
    pub size: u64,
    pub wal_mtime_ms: i64,
    pub wal_size: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqliteSourceLedger {
    #[serde(default)]
    pub parser_version: u32,
    #[serde(default)]
    pub db_meta: Option<SqliteMeta>,
    #[serde(default)]
    pub live_days: DayModels,
    #[serde(default)]
    pub archived_days: DayModels,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileMeta {
    pub full_path: PathBuf,
    pub mtime_ms: i64,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct SyncFileOutcome {
    pub days: DayModels,
    pub changed: bool,
    pub has_archived: bool,
}

#[derive(Debug, Clone)]
pub struct SyncSqliteOutcome {
    pub days: DayModels,
    pub changed: bool,
    pub source_present: bool,
    pub has_archived: bool,
    pub error: Option<String>,
}

pub fn empty_ledger() -> Ledger {
    Ledger {
        schema_version: SCHEMA_VERSION,
        updated_at: None,
        sources: BTreeMap::new(),
    }
}

pub fn add_counts_into(target: &mut TokenCounts, counts: &TokenCounts) {
    target.fresh_input = target.fresh_input.saturating_add(counts.fresh_input);
    target.cache_read = target.cache_read.saturating_add(counts.cache_read);
    target.cache_write = target.cache_write.saturating_add(counts.cache_write);
    target.output = target.output.saturating_add(counts.output);
    target.requests = target.requests.saturating_add(counts.requests);

    let Some(source_hours) = counts.hours.as_ref() else {
        return;
    };
    let target_hours = target.hours.get_or_insert_with(BTreeMap::new);
    for (hour, hour_counts) in source_hours {
        let entry = target_hours
            .entry(hour.clone())
            .or_insert_with(TokenCounts::empty);
        entry.fresh_input = entry.fresh_input.saturating_add(hour_counts.fresh_input);
        entry.cache_read = entry.cache_read.saturating_add(hour_counts.cache_read);
        entry.cache_write = entry.cache_write.saturating_add(hour_counts.cache_write);
        entry.output = entry.output.saturating_add(hour_counts.output);
        entry.requests = entry.requests.saturating_add(hour_counts.requests);
    }
}

pub fn add_day_model(
    days: &mut DayModels,
    day: &str,
    model: &str,
    counts: TokenCounts,
    hour: Option<u8>,
) {
    if day.is_empty() || counts.total_tokens() == 0 {
        return;
    }

    let bucket = TokenCounts::new(
        counts.fresh_input,
        counts.cache_read,
        counts.cache_write,
        counts.output,
        if counts.requests == 0 {
            1
        } else {
            counts.requests
        },
    );
    let models = days.entry(day.to_string()).or_default();
    let current = models
        .entry(model.to_string())
        .or_insert_with(TokenCounts::empty);
    add_counts_into(current, &bucket);

    if let Some(h) = hour.filter(|h| *h <= 23) {
        let hours = current.hours.get_or_insert_with(BTreeMap::new);
        let hour_entry = hours
            .entry(h.to_string())
            .or_insert_with(TokenCounts::empty);
        add_counts_into(hour_entry, &bucket);
    }
}

pub fn merge_day_models(target: &mut DayModels, addition: &DayModels) {
    for (day, models) in addition {
        let target_models = target.entry(day.clone()).or_default();
        for (model, counts) in models {
            let current = target_models
                .entry(model.clone())
                .or_insert_with(TokenCounts::empty);
            add_counts_into(current, counts);
        }
    }
}

pub fn has_day_data(days: &DayModels) -> bool {
    !days.is_empty()
}

/// Resolve the TokenBoxes persistent data directory (matching JS `resolveLedgerPath` / `resolveQuotaCachePath`).
pub fn resolve_data_dir_with(
    env_get: impl Fn(&str) -> Option<String>,
    platform: &str,
    homedir: &Path,
) -> PathBuf {
    if let Some(custom) = env_get("TOKENBOXES_DATA_DIR").filter(|s| !s.is_empty()) {
        return PathBuf::from(custom);
    }
    if platform == "windows" || platform == "win32" {
        let base = env_get("LOCALAPPDATA")
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| homedir.join("AppData").join("Local"));
        return base.join("TokenBoxes");
    }
    if platform == "macos" || platform == "darwin" {
        return homedir
            .join("Library")
            .join("Application Support")
            .join("TokenBoxes");
    }
    let base = env_get("XDG_DATA_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| homedir.join(".local").join("share"));
    base.join("tokenboxes")
}

pub fn resolve_home_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            if !profile.is_empty() {
                return PathBuf::from(profile);
            }
        }
        if let (Ok(drive), Ok(path)) = (std::env::var("HOMEDRIVE"), std::env::var("HOMEPATH")) {
            if !drive.is_empty() || !path.is_empty() {
                return PathBuf::from(format!("{drive}{path}"));
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            if !home.is_empty() {
                return PathBuf::from(home);
            }
        }
        PathBuf::from(".")
    }
    #[cfg(not(windows))]
    {
        if let Ok(home) = std::env::var("HOME") {
            if !home.is_empty() {
                return PathBuf::from(home);
            }
        }
        PathBuf::from(".")
    }
}

pub fn resolve_ledger_path() -> PathBuf {
    let home = resolve_home_dir();
    resolve_ledger_path_with(|key| std::env::var(key).ok(), std::env::consts::OS, &home)
}

pub fn resolve_ledger_path_with(
    env_get: impl Fn(&str) -> Option<String>,
    platform: &str,
    homedir: &Path,
) -> PathBuf {
    resolve_data_dir_with(env_get, platform, homedir).join("usage-ledger.json")
}

fn value_to_u64_tolerant(val: Option<&serde_json::Value>) -> u64 {
    let Some(v) = val else {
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
    0
}

fn value_to_i64_tolerant(val: Option<&serde_json::Value>) -> Option<i64> {
    let v = val?;
    if let Some(i) = v.as_i64() {
        return Some(i);
    }
    if let Some(u) = v.as_u64() {
        return i64::try_from(u).ok();
    }
    if let Some(f) = v.as_f64() {
        if f.is_finite() {
            return Some(f.trunc() as i64);
        }
    }
    None
}

fn parse_token_counts_tolerant(value: &serde_json::Value) -> Option<TokenCounts> {
    let obj = value.as_object()?;
    let hours = obj
        .get("hours")
        .and_then(serde_json::Value::as_object)
        .map(|raw_hours| {
            let mut parsed = BTreeMap::new();
            for (hour_key, hour_val) in raw_hours {
                if let Some(h_obj) = hour_val.as_object() {
                    parsed.insert(
                        hour_key.clone(),
                        TokenCounts::new(
                            value_to_u64_tolerant(h_obj.get("freshInput")),
                            value_to_u64_tolerant(h_obj.get("cacheRead")),
                            value_to_u64_tolerant(h_obj.get("cacheWrite")),
                            value_to_u64_tolerant(h_obj.get("output")),
                            value_to_u64_tolerant(h_obj.get("requests")),
                        ),
                    );
                }
            }
            parsed
        })
        .filter(|m| !m.is_empty());

    Some(TokenCounts {
        fresh_input: value_to_u64_tolerant(obj.get("freshInput")),
        cache_read: value_to_u64_tolerant(obj.get("cacheRead")),
        cache_write: value_to_u64_tolerant(obj.get("cacheWrite")),
        output: value_to_u64_tolerant(obj.get("output")),
        requests: value_to_u64_tolerant(obj.get("requests")),
        hours,
    })
}

fn parse_day_models_tolerant(value: Option<&serde_json::Value>) -> DayModels {
    let mut days = DayModels::new();
    let Some(days_obj) = value.and_then(serde_json::Value::as_object) else {
        return days;
    };
    for (day, models_val) in days_obj {
        let Some(models_obj) = models_val.as_object() else {
            continue;
        };
        let mut models = BTreeMap::new();
        for (model_id, counts_val) in models_obj {
            if let Some(counts) = parse_token_counts_tolerant(counts_val) {
                models.insert(model_id.clone(), counts);
            }
        }
        if !models.is_empty() {
            days.insert(day.clone(), models);
        }
    }
    days
}

pub fn load_ledger(file_path: &Path) -> Ledger {
    let Ok(raw) = fs::read_to_string(file_path) else {
        return empty_ledger();
    };
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return empty_ledger();
    };
    let Some(obj) = parsed.as_object() else {
        return empty_ledger();
    };
    let schema_ok = value_to_u64_tolerant(obj.get("schemaVersion")) == u64::from(SCHEMA_VERSION);
    let Some(sources_obj) = obj.get("sources").and_then(serde_json::Value::as_object) else {
        return empty_ledger();
    };
    if !schema_ok {
        return empty_ledger();
    }
    let updated_at = obj
        .get("updatedAt")
        .and_then(serde_json::Value::as_str)
        .map(ToString::to_string);
    let sources = sources_obj
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    Ledger {
        schema_version: SCHEMA_VERSION,
        updated_at,
        sources,
    }
}

/// Atomically write UTF-8 content to `file_path` via a unique temp file in the same directory,
/// with Windows transient-lock retries.
pub fn write_atomic_bytes(file_path: &Path, content: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut temp_os = file_path.as_os_str().to_os_string();
    temp_os.push(format!(".{pid}.{nanos}.{seq}.tmp"));
    let temp_path = PathBuf::from(temp_os);

    if let Err(err) = fs::write(&temp_path, content) {
        let _ = fs::remove_file(&temp_path);
        return Err(err);
    }

    match replace_file_with_retry(&temp_path, file_path) {
        Ok(()) => Ok(()),
        Err(err) => {
            let _ = fs::remove_file(&temp_path);
            Err(err)
        }
    }
}

#[cfg(windows)]
fn replace_file_with_retry(temp_path: &Path, dest_path: &Path) -> std::io::Result<()> {
    let mut last_err = None;
    for attempt in 0..5 {
        // In Rust stdlib on Windows, `fs::rename` replaces existing target files via
        // `SetFileInformationByHandle(FileRenameInfo, ReplaceIfExists=TRUE)` /
        // `MoveFileExW(MOVEFILE_REPLACE_EXISTING)`. Retrying covers brief AV/reader locks.
        match fs::rename(temp_path, dest_path) {
            Ok(()) => return Ok(()),
            Err(err) => {
                if attempt < 4 {
                    std::thread::sleep(std::time::Duration::from_millis(20 * (attempt as u64 + 1)));
                }
                last_err = Some(err);
            }
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("atomic rename failed")))
}

#[cfg(not(windows))]
fn replace_file_with_retry(temp_path: &Path, dest_path: &Path) -> std::io::Result<()> {
    fs::rename(temp_path, dest_path)
}

pub fn save_ledger_atomic(file_path: &Path, ledger: &mut Ledger) -> std::io::Result<()> {
    ledger.updated_at = Some(now_iso_utc());
    let json = serde_json::to_vec(ledger).map_err(std::io::Error::other)?;
    write_atomic_bytes(file_path, &json)
}

pub fn take_file_source_ledger(ledger: &Ledger, source_id: &str) -> FileSourceLedger {
    let Some(obj) = ledger
        .sources
        .get(source_id)
        .and_then(serde_json::Value::as_object)
    else {
        return FileSourceLedger::default();
    };
    let valid_shape = obj.get("files").is_some_and(serde_json::Value::is_object)
        && obj
            .get("archivedDays")
            .is_some_and(serde_json::Value::is_object);
    if !valid_shape {
        return FileSourceLedger::default();
    }

    let parser_version =
        u32::try_from(value_to_u64_tolerant(obj.get("parserVersion"))).unwrap_or(0);
    let archived_days = parse_day_models_tolerant(obj.get("archivedDays"));

    let mut files = BTreeMap::new();
    if let Some(files_obj) = obj.get("files").and_then(serde_json::Value::as_object) {
        for (key, entry_val) in files_obj {
            let Some(entry_obj) = entry_val.as_object() else {
                continue;
            };
            let Some(mtime_ms) = value_to_i64_tolerant(entry_obj.get("mtimeMs")) else {
                continue;
            };
            let Some(size) = entry_obj
                .get("size")
                .and_then(|v| value_to_i64_tolerant(Some(v)))
                .and_then(|v| u64::try_from(v).ok())
            else {
                continue;
            };
            let days = parse_day_models_tolerant(entry_obj.get("days"));
            files.insert(
                key.clone(),
                CachedFileEntry {
                    mtime_ms,
                    size,
                    days,
                },
            );
        }
    }

    let model_names = obj
        .get("modelNames")
        .and_then(serde_json::Value::as_object)
        .map(|raw_map| {
            raw_map
                .iter()
                .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                .collect()
        });

    let mut extra = BTreeMap::new();
    for (k, v) in obj {
        if !matches!(
            k.as_str(),
            "parserVersion" | "files" | "archivedDays" | "modelNames"
        ) {
            extra.insert(k.clone(), v.clone());
        }
    }

    FileSourceLedger {
        parser_version,
        files,
        archived_days,
        model_names,
        extra,
    }
}

pub fn store_file_source_ledger(
    ledger: &mut Ledger,
    source_id: &str,
    source_ledger: &FileSourceLedger,
) {
    if let Ok(value) = serde_json::to_value(source_ledger) {
        ledger.sources.insert(source_id.to_string(), value);
    }
}

pub fn take_sqlite_source_ledger(ledger: &Ledger, source_id: &str) -> SqliteSourceLedger {
    let Some(obj) = ledger
        .sources
        .get(source_id)
        .and_then(serde_json::Value::as_object)
    else {
        return SqliteSourceLedger::default();
    };
    let valid_shape = obj
        .get("liveDays")
        .is_some_and(serde_json::Value::is_object)
        && obj
            .get("archivedDays")
            .is_some_and(serde_json::Value::is_object);
    if !valid_shape {
        return SqliteSourceLedger::default();
    }

    let parser_version =
        u32::try_from(value_to_u64_tolerant(obj.get("parserVersion"))).unwrap_or(0);
    let db_meta = obj
        .get("dbMeta")
        .and_then(serde_json::Value::as_object)
        .and_then(|meta| {
            Some(SqliteMeta {
                mtime_ms: value_to_i64_tolerant(meta.get("mtimeMs"))?,
                size: u64::try_from(value_to_i64_tolerant(meta.get("size"))?).ok()?,
                wal_mtime_ms: value_to_i64_tolerant(meta.get("walMtimeMs")).unwrap_or(0),
                wal_size: value_to_u64_tolerant(meta.get("walSize")),
            })
        });
    let live_days = parse_day_models_tolerant(obj.get("liveDays"));
    let archived_days = parse_day_models_tolerant(obj.get("archivedDays"));

    let mut extra = BTreeMap::new();
    for (k, v) in obj {
        if !matches!(
            k.as_str(),
            "parserVersion" | "dbMeta" | "liveDays" | "archivedDays"
        ) {
            extra.insert(k.clone(), v.clone());
        }
    }

    SqliteSourceLedger {
        parser_version,
        db_meta,
        live_days,
        archived_days,
        extra,
    }
}

pub fn store_sqlite_source_ledger(
    ledger: &mut Ledger,
    source_id: &str,
    source_ledger: &SqliteSourceLedger,
) {
    if let Ok(value) = serde_json::to_value(source_ledger) {
        ledger.sources.insert(source_id.to_string(), value);
    }
}

/// Incrementally sync a file-based source.
/// Reuses cached per-file daily totals when `(mtime_ms, size, parser_version)` match,
/// archives disappeared files into `archived_days`, and parses changed files in parallel.
pub fn sync_file_source<F>(
    source_ledger: &mut FileSourceLedger,
    parser_version: u32,
    current_files: &BTreeMap<String, FileMeta>,
    parse_file: F,
) -> SyncFileOutcome
where
    F: Fn(&Path, &str, &FileMeta) -> Option<DayModels> + Sync,
{
    let mut changed = false;

    if source_ledger.parser_version != parser_version {
        source_ledger.files.clear();
        source_ledger.parser_version = parser_version;
        changed = true;
    }

    let removed_keys: Vec<String> = source_ledger
        .files
        .keys()
        .filter(|key| !current_files.contains_key(*key))
        .cloned()
        .collect();

    for key in removed_keys {
        if let Some(entry) = source_ledger.files.remove(&key) {
            merge_day_models(&mut source_ledger.archived_days, &entry.days);
            changed = true;
        }
    }

    let to_parse: Vec<(&String, &FileMeta)> = current_files
        .iter()
        .filter(|(key, meta)| match source_ledger.files.get(*key) {
            Some(cached) => cached.mtime_ms != meta.mtime_ms || cached.size != meta.size,
            None => true,
        })
        .collect();

    let parsed_entries: Vec<(String, i64, u64, Option<DayModels>)> = if to_parse.len() > 1 {
        to_parse
            .par_iter()
            .map(|(key, meta)| {
                let days = parse_file(&meta.full_path, key, meta);
                ((*key).clone(), meta.mtime_ms, meta.size, days)
            })
            .collect()
    } else {
        to_parse
            .iter()
            .map(|(key, meta)| {
                let days = parse_file(&meta.full_path, key, meta);
                ((*key).clone(), meta.mtime_ms, meta.size, days)
            })
            .collect()
    };

    for (key, mtime_ms, size, parsed_days) in parsed_entries {
        if let Some(days) = parsed_days {
            source_ledger.files.insert(
                key,
                CachedFileEntry {
                    mtime_ms,
                    size,
                    days,
                },
            );
            changed = true;
        }
    }

    let mut days = DayModels::new();
    merge_day_models(&mut days, &source_ledger.archived_days);
    for entry in source_ledger.files.values() {
        merge_day_models(&mut days, &entry.days);
    }

    SyncFileOutcome {
        days,
        changed,
        has_archived: has_day_data(&source_ledger.archived_days),
    }
}

pub fn stat_signature(file_path: &Path) -> Option<(i64, u64)> {
    let meta = fs::metadata(file_path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let mtime = meta.modified().ok()?;
    let mtime_ms = match mtime.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_millis() as i64,
        Err(err) => -(err.duration().as_millis() as i64),
    };
    Some((mtime_ms, meta.len()))
}

pub fn wal_path_for(db_file: &Path) -> PathBuf {
    let mut os = db_file.as_os_str().to_os_string();
    os.push("-wal");
    PathBuf::from(os)
}

pub fn sqlite_file_meta(db_file: &Path) -> Option<SqliteMeta> {
    let (mtime_ms, size) = stat_signature(db_file)?;
    let (wal_mtime_ms, wal_size) = stat_signature(&wal_path_for(db_file)).unwrap_or((0, 0));
    Some(SqliteMeta {
        mtime_ms,
        size,
        wal_mtime_ms,
        wal_size,
    })
}

/// Incrementally sync a single-SQLite-database source (e.g. Zcode).
pub fn sync_sqlite_source<F>(
    source_ledger: &mut SqliteSourceLedger,
    parser_version: u32,
    db_file: &Path,
    read_all_days: F,
) -> SyncSqliteOutcome
where
    F: FnOnce(&Path) -> Result<DayModels, String>,
{
    let mut changed = false;
    let current_meta = sqlite_file_meta(db_file);

    let Some(current_meta) = current_meta else {
        if has_day_data(&source_ledger.live_days) {
            merge_day_models(&mut source_ledger.archived_days, &source_ledger.live_days);
            source_ledger.live_days.clear();
            source_ledger.db_meta = None;
            changed = true;
        }
        let mut days = DayModels::new();
        merge_day_models(&mut days, &source_ledger.archived_days);
        return SyncSqliteOutcome {
            days,
            changed,
            source_present: false,
            has_archived: has_day_data(&source_ledger.archived_days),
            error: None,
        };
    };

    let mut error = None;
    let cache_valid = source_ledger.parser_version == parser_version
        && source_ledger.db_meta.as_ref() == Some(&current_meta);

    if !cache_valid {
        match read_all_days(db_file) {
            Ok(fresh_days) => {
                if source_ledger.parser_version == parser_version {
                    let fresh_keys: HashSet<&String> = fresh_days.keys().collect();
                    let disappeared: DayModels = source_ledger
                        .live_days
                        .iter()
                        .filter(|(day, _)| !fresh_keys.contains(day))
                        .map(|(day, models)| (day.clone(), models.clone()))
                        .collect();
                    merge_day_models(&mut source_ledger.archived_days, &disappeared);
                }
                source_ledger.live_days = fresh_days;
                source_ledger.db_meta = Some(current_meta);
                source_ledger.parser_version = parser_version;
                changed = true;
            }
            Err(err) => {
                error = Some(err);
            }
        }
    }

    let mut days = DayModels::new();
    merge_day_models(&mut days, &source_ledger.archived_days);
    merge_day_models(&mut days, &source_ledger.live_days);

    SyncSqliteOutcome {
        days,
        changed,
        source_present: true,
        has_archived: has_day_data(&source_ledger.archived_days),
        error,
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicUsize;

    use super::*;

    #[test]
    fn add_day_model_keeps_daily_totals_and_merges_same_local_hour() {
        let mut days = DayModels::new();
        add_day_model(
            &mut days,
            "2026-12-09",
            "glm-5.3",
            TokenCounts::new(10, 5, 0, 2, 0),
            Some(9),
        );
        add_day_model(
            &mut days,
            "2026-12-09",
            "glm-5.3",
            TokenCounts::new(4, 1, 0, 3, 0),
            Some(9),
        );
        add_day_model(
            &mut days,
            "2026-12-09",
            "glm-5.3",
            TokenCounts::new(7, 0, 0, 1, 0),
            Some(15),
        );

        let counts = &days["2026-12-09"]["glm-5.3"];
        assert_eq!(counts.fresh_input, 21);
        assert_eq!(counts.output, 6);
        assert_eq!(counts.requests, 3);
        let hours = counts.hours.as_ref().expect("hours present");
        assert_eq!(hours["9"].fresh_input, 14);
        assert_eq!(hours["15"].fresh_input, 7);
        assert!(!hours.contains_key("0"));
    }

    #[test]
    fn sync_file_source_caches_unchanged_and_archives_deleted_without_double_counting() {
        let mut source_ledger = FileSourceLedger::default();
        let parse_calls = AtomicUsize::new(0);

        let mut current1 = BTreeMap::new();
        current1.insert(
            "0:a.jsonl".to_string(),
            FileMeta {
                full_path: PathBuf::from("/a.jsonl"),
                mtime_ms: 1000,
                size: 500,
            },
        );
        current1.insert(
            "0:b.jsonl".to_string(),
            FileMeta {
                full_path: PathBuf::from("/b.jsonl"),
                mtime_ms: 2000,
                size: 800,
            },
        );

        let parse_file = |full_path: &Path, _key: &str, _meta: &FileMeta| -> Option<DayModels> {
            parse_calls.fetch_add(1, Ordering::SeqCst);
            let mut days = DayModels::new();
            if full_path == Path::new("/a.jsonl") {
                add_day_model(
                    &mut days,
                    "2026-10-01",
                    "claude-sonnet",
                    TokenCounts::new(100, 200, 0, 50, 1),
                    None,
                );
            } else {
                add_day_model(
                    &mut days,
                    "2026-12-09",
                    "claude-sonnet",
                    TokenCounts::new(300, 400, 0, 150, 1),
                    None,
                );
            }
            Some(days)
        };

        let first = sync_file_source(&mut source_ledger, 1, &current1, parse_file);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 2);
        assert!(first.changed);
        assert_eq!(first.days["2026-10-01"]["claude-sonnet"].fresh_input, 100);
        assert_eq!(first.days["2026-12-09"]["claude-sonnet"].fresh_input, 300);

        let second = sync_file_source(&mut source_ledger, 1, &current1, parse_file);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 2);
        assert!(!second.changed);

        let mut current2 = BTreeMap::new();
        current2.insert(
            "0:b.jsonl".to_string(),
            FileMeta {
                full_path: PathBuf::from("/b.jsonl"),
                mtime_ms: 2000,
                size: 800,
            },
        );
        let third = sync_file_source(&mut source_ledger, 1, &current2, parse_file);
        assert_eq!(parse_calls.load(Ordering::SeqCst), 2);
        assert!(third.changed);
        assert!(third.has_archived);
        assert_eq!(third.days["2026-10-01"]["claude-sonnet"].fresh_input, 100);
        assert_eq!(third.days["2026-12-09"]["claude-sonnet"].fresh_input, 300);

        let fourth = sync_file_source(&mut source_ledger, 1, &current2, parse_file);
        assert!(!fourth.changed);
        assert_eq!(fourth.days["2026-10-01"]["claude-sonnet"].fresh_input, 100);
        assert_eq!(fourth.days["2026-12-09"]["claude-sonnet"].fresh_input, 300);
    }

    #[test]
    fn sync_sqlite_source_caches_unchanged_and_archives_deleted_db() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_file = dir.path().join("db.sqlite");
        fs::write(&db_file, b"stub-db").expect("write stub db");

        let mut source_ledger = SqliteSourceLedger::default();
        let mut query_count = 0usize;

        let first = sync_sqlite_source(&mut source_ledger, 1, &db_file, |_| {
            query_count += 1;
            let mut days = DayModels::new();
            add_day_model(
                &mut days,
                "2026-10-16",
                "glm-4.6",
                TokenCounts::new(50, 950, 0, 40, 1),
                None,
            );
            Ok(days)
        });
        assert_eq!(query_count, 1);
        assert!(first.source_present);
        assert_eq!(first.days["2026-10-16"]["glm-4.6"].cache_read, 950);

        let second = sync_sqlite_source(&mut source_ledger, 1, &db_file, |_| {
            query_count += 1;
            Ok(DayModels::new())
        });
        assert_eq!(query_count, 1);
        assert!(!second.changed);

        fs::remove_file(&db_file).expect("remove db");
        let third = sync_sqlite_source(&mut source_ledger, 1, &db_file, |_| {
            query_count += 1;
            Ok(DayModels::new())
        });
        assert!(!third.source_present);
        assert!(third.has_archived);
        assert_eq!(third.days["2026-10-16"]["glm-4.6"].cache_read, 950);
    }

    #[test]
    fn ledger_atomic_save_load_and_corrupt_recovery() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file_path = dir.path().join("nested").join("usage-ledger.json");

        let mut ledger = empty_ledger();
        let mut claude = take_file_source_ledger(&ledger, "claude");
        add_day_model(
            &mut claude.archived_days,
            "2026-05-01",
            "claude-haiku",
            TokenCounts::new(10, 20, 5, 15, 1),
            None,
        );
        store_file_source_ledger(&mut ledger, "claude", &claude);
        save_ledger_atomic(&file_path, &mut ledger).expect("save atomic");

        let loaded = load_ledger(&file_path);
        let loaded_claude = take_file_source_ledger(&loaded, "claude");
        assert_eq!(
            loaded_claude.archived_days["2026-05-01"]["claude-haiku"].output,
            15
        );

        fs::write(&file_path, "{broken json").expect("corrupt write");
        let recovered = load_ledger(&file_path);
        assert!(recovered.sources.is_empty());
    }

    #[test]
    fn resolve_ledger_path_respects_platform_and_override() {
        let home = PathBuf::from("/home/alice");
        let override_path = resolve_ledger_path_with(
            |k| (k == "TOKENBOXES_DATA_DIR").then(|| "/custom/data".to_string()),
            "windows",
            &home,
        );
        assert_eq!(
            override_path,
            PathBuf::from("/custom/data/usage-ledger.json")
        );

        let win_path = resolve_ledger_path_with(
            |k| (k == "LOCALAPPDATA").then(|| "C:\\Users\\Alice\\AppData\\Local".to_string()),
            "windows",
            &home,
        );
        assert_eq!(
            win_path,
            PathBuf::from("C:\\Users\\Alice\\AppData\\Local")
                .join("TokenBoxes")
                .join("usage-ledger.json")
        );
    }

    #[test]
    fn ledger_tolerant_parsing_preserves_archived_days_despite_partial_quirks() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file_path = dir.path().join("usage-ledger.json");
        let raw = serde_json::json!({
            "schemaVersion": 1,
            "updatedAt": null,
            "sources": {
                "claude": {
                    "parserVersion": null,
                    "files": {
                        "0:bad.jsonl": { "mtimeMs": "not-a-number", "size": 10, "days": {} },
                        "0:ok.jsonl": {
                            "mtimeMs": 1234.0,
                            "size": 50.0,
                            "days": {
                                "2026-05-02": {
                                    "claude-sonnet": {
                                        "freshInput": 40.0,
                                        "cacheRead": null,
                                        "cacheWrite": 0,
                                        "output": 10,
                                        "requests": 1
                                    }
                                }
                            }
                        }
                    },
                    "archivedDays": {
                        "2026-04-01": {
                            "claude-opus": {
                                "freshInput": 100.0,
                                "cacheRead": 200,
                                "cacheWrite": 0,
                                "output": 50,
                                "requests": 2
                            }
                        }
                    },
                    "customExtra": "preserved"
                }
            }
        });
        fs::write(&file_path, serde_json::to_vec(&raw).expect("json")).expect("write");

        let loaded = load_ledger(&file_path);
        let claude = take_file_source_ledger(&loaded, "claude");
        assert_eq!(claude.parser_version, 0);
        assert_eq!(
            claude.archived_days["2026-04-01"]["claude-opus"].fresh_input,
            100
        );
        assert_eq!(claude.files.len(), 1);
        assert_eq!(
            claude.files["0:ok.jsonl"].days["2026-05-02"]["claude-sonnet"].fresh_input,
            40
        );
        assert_eq!(
            claude.extra.get("customExtra"),
            Some(&serde_json::Value::String("preserved".to_string()))
        );
    }
}
